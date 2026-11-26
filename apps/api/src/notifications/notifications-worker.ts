import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { expoPushTokenSchema } from '@unsaid/contracts';
import { AuthConfig } from '../auth/auth-config.js';
import { DatabaseService } from '../database/database.service.js';
import { lock, now, transaction, type Transaction } from '../database/transactions.js';
import { operationalLog } from '../common/operational-log.js';
import { activityAccessible } from './activity-access.js';
import { NotificationsConfig } from './notifications-config.js';
import { ExpoPushTransport, type PushTransport } from './expo-push-transport.js';

const LEASE_MS = 30_000;
const PUSH_MAX_AGE_MS = 3600_000;
const RECEIPT_MAX_AGE_MS = 23 * 3600_000;
const safeCode = (code: string) => /^[A-Za-z_]{1,64}$/.test(code) ? code : 'INVALID_RESPONSE';

@Injectable()
export class NotificationsWorker {
  private timer?: ReturnType<typeof setInterval>;
  private active?: Promise<void>;
  private stopping = false;
  private lastScan = 0;
  readonly transport: PushTransport;
  constructor(private readonly database: DatabaseService, private readonly auth: AuthConfig, private readonly config: NotificationsConfig) {
    this.transport = new ExpoPushTransport({ accessToken: config.values.accessToken });
  }
  async start() { await this.run(); this.timer = setInterval(() => { void this.run(); }, 1000); }
  healthy() { return !this.stopping && Date.now() - this.lastScan < 60_000; }
  run() {
    if (this.stopping) return Promise.resolve();
    return this.active ??= this.scan().catch(() => operationalLog('notifications_worker_error')).finally(() => { this.active = undefined; });
  }
  private async scan() {
    // A process may have handed this request to Expo before losing its ACK.
    // Releasing an expired lease into PENDING would silently duplicate the push.
    const expired = await this.database.client.pushDelivery.findMany({ where: { state: 'SUBMITTING', leaseUntil: { lte: new Date() } },
      orderBy: { id: 'asc' }, take: 100, select: { id: true } });
    for (const candidate of expired) {
      if (this.stopping) return;
      await transaction(this.database.client, async tx => {
        const item = await tx.pushDelivery.findUnique({ where: { id: candidate.id }, select: { deviceId: true } });
        if (!item) return;
        await lock(tx, `push-device:${item.deviceId}`);
        await tx.pushDelivery.updateMany({ where: { id: candidate.id, state: 'SUBMITTING', leaseUntil: { lte: await now(tx) } },
          data: { state: 'UNKNOWN', errorCode: 'SUBMISSION_ACK_UNKNOWN', leaseId: null, leaseUntil: null } });
      });
    }
    if (this.config.values.enabled) {
      const deliveries = await this.database.client.pushDelivery.findMany({ where: { state: { in: ['PENDING', 'EXPO_ACCEPTED'] }, availableAt: { lte: new Date() },
        OR: [{ leaseUntil: null }, { leaseUntil: { lte: new Date() } }] }, orderBy: [{ availableAt: 'asc' }, { id: 'asc' }], take: 4, select: { id: true, state: true } });
      for (const row of deliveries) {
        if (this.stopping) return;
        if (row.state === 'PENDING') await this.deliver(row.id);
        else await this.checkReceipt(row.id);
      }
    }
    this.lastScan = Date.now();
  }
  private async admitted(tx: Transaction, id: string) {
    const snapshot = await tx.pushDelivery.findUnique({ where: { id }, include: { device: true, activity: true } });
    if (!snapshot) return null;
    await tx.$queryRaw`SELECT id FROM "Session" WHERE id = ${snapshot.device.sessionId}::uuid FOR SHARE`;
    const time = await now(tx);
    const accessible = await activityAccessible(tx, snapshot.activity, time);
    // Domain locks precede the device gate. Business writers hold Couple then
    // User; taking this gate before Couple would invert a preference update.
    await lock(tx, `push-device:${snapshot.deviceId}`);
    await tx.$queryRaw`SELECT id FROM "PushDelivery" WHERE id = ${id}::uuid FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM "PushDevice" WHERE id = ${snapshot.deviceId}::uuid FOR SHARE`;
    const item = await tx.pushDelivery.findUnique({ where: { id }, include: { device: { include: { session: true, user: true } }, activity: true } });
    if (!item || !['PENDING', 'EXPO_ACCEPTED'].includes(item.state) || item.availableAt > time || item.leaseUntil && item.leaseUntil > time) return null;
    const device = item.device;
    if (!accessible || device.revokedAt || device.version !== item.deviceVersion || device.userId !== item.activity.recipientUserId
      || device.session.userId !== device.userId || device.session.revokedAt || device.session.expiresAt <= time
      || !device.user.pushEnabled || device.user.pushVersion !== item.preferenceVersion || device.permission !== 'GRANTED' || !device.tokenEnvelope) {
      await tx.pushDelivery.update({ where: { id }, data: { state: 'CANCELLED', leaseId: null, leaseUntil: null } }); return null;
    }
    return { item, time };
  }
  async deliver(id: string, transport: PushTransport = this.transport) {
    const claim = await transaction(this.database.client, async tx => {
      const accepted = await this.admitted(tx, id); if (!accepted || accepted.item.state !== 'PENDING') return null;
      const { item, time } = accepted;
      if (time.getTime() - item.createdAt.getTime() > PUSH_MAX_AGE_MS || item.attempts >= 5) {
        await tx.pushDelivery.update({ where: { id }, data: { state: 'FAILED', errorCode: 'SUBMISSION_EXPIRED' } }); return null;
      }
      let token: string;
      try { token = expoPushTokenSchema.parse(this.auth.crypto.decrypt<{ token: string }>('expo-push-device', item.device.id, item.device.tokenEnvelope!).token); }
      catch { await tx.pushDelivery.update({ where: { id }, data: { state: 'FAILED', errorCode: 'TOKEN_UNAVAILABLE' } }); return null; }
      if (this.auth.crypto.digest('expo-push-token', token) !== item.device.tokenDigest) {
        await tx.pushDelivery.update({ where: { id }, data: { state: 'FAILED', errorCode: 'TOKEN_UNAVAILABLE' } }); return null;
      }
      const leaseId = randomUUID();
      await tx.pushDelivery.update({ where: { id }, data: { state: 'SUBMITTING', leaseId, leaseUntil: new Date(time.getTime() + LEASE_MS), attempts: { increment: 1 } } });
      return { leaseId, token, activityId: item.activityId, attempts: item.attempts + 1, deviceId: item.deviceId, deviceVersion: item.deviceVersion };
    });
    if (!claim) return;
    let result: Awaited<ReturnType<PushTransport['send']>>;
    try { result = await transport.send(claim.token, claim.activityId); } catch { result = { status: 'UNKNOWN' }; }
    await transaction(this.database.client, async tx => {
      await lock(tx, `push-device:${claim.deviceId}`);
      const time = await now(tx);
      const current = await tx.pushDelivery.findUnique({ where: { id } });
      if (!current || current.state !== 'SUBMITTING' || current.leaseId !== claim.leaseId) return;
      const data = result.status === 'ACCEPTED' ? { state: 'EXPO_ACCEPTED' as const, ticketId: result.ticketId, availableAt: new Date(time.getTime() + 15 * 60_000) }
        : result.status === 'UNKNOWN' ? { state: 'UNKNOWN' as const, errorCode: 'SUBMISSION_ACK_UNKNOWN' }
        : { state: result.retryable && claim.attempts < 5 ? 'PENDING' as const : 'FAILED' as const, errorCode: safeCode(result.code),
          availableAt: new Date(time.getTime() + Math.min(60_000, 1000 * 2 ** claim.attempts)) };
      await tx.pushDelivery.update({ where: { id }, data: { ...data, leaseId: null, leaseUntil: null } });
      if (result.status === 'REJECTED' && result.code === 'DeviceNotRegistered') await this.invalidateDevice(tx, claim.deviceId, claim.deviceVersion, time);
    });
  }
  async checkReceipt(id: string, transport: PushTransport = this.transport) {
    const claim = await transaction(this.database.client, async tx => {
      const accepted = await this.admitted(tx, id); if (!accepted || accepted.item.state !== 'EXPO_ACCEPTED') return null;
      const { item, time } = accepted;
      if (!item.ticketId || time.getTime() - item.createdAt.getTime() >= RECEIPT_MAX_AGE_MS) {
        await tx.pushDelivery.update({ where: { id }, data: { state: 'UNKNOWN', errorCode: 'RECEIPT_UNAVAILABLE', leaseId: null, leaseUntil: null } }); return null;
      }
      const leaseId = randomUUID();
      await tx.pushDelivery.update({ where: { id }, data: { leaseId, leaseUntil: new Date(time.getTime() + LEASE_MS), receiptAttempts: { increment: 1 } } });
      return { leaseId, ticketId: item.ticketId, deviceId: item.deviceId, deviceVersion: item.deviceVersion };
    });
    if (!claim) return;
    let result: Awaited<ReturnType<PushTransport['receipt']>>;
    try { result = await transport.receipt(claim.ticketId); } catch { result = { status: 'PENDING' }; }
    await transaction(this.database.client, async tx => {
      await lock(tx, `push-device:${claim.deviceId}`);
      const time = await now(tx);
      const updated = await tx.pushDelivery.updateMany({ where: { id, state: 'EXPO_ACCEPTED', leaseId: claim.leaseId }, data: {
        state: result.status === 'ACCEPTED' ? 'PROVIDER_ACCEPTED' : result.status === 'REJECTED' ? 'FAILED' : 'EXPO_ACCEPTED',
        ...(result.status === 'REJECTED' ? { errorCode: safeCode(result.code) } : {}),
        availableAt: new Date(time.getTime() + 60_000), leaseId: null, leaseUntil: null } });
      if (updated.count && result.status === 'REJECTED' && result.code === 'DeviceNotRegistered') await this.invalidateDevice(tx, claim.deviceId, claim.deviceVersion, time);
    });
  }
  private async invalidateDevice(tx: Transaction, id: string, version: number, time: Date) {
    // Caller owns the per-device gate before any delivery row. Other bindings
    // are excluded by deviceVersion even if this is a late provider result.
    await tx.pushDelivery.updateMany({ where: { deviceId: id, deviceVersion: version, state: { in: ['PENDING', 'EXPO_ACCEPTED'] } }, data: { state: 'CANCELLED', leaseId: null, leaseUntil: null } });
    await tx.pushDevice.updateMany({ where: { id, version }, data: { revokedAt: time, tokenEnvelope: null, tokenDigest: null, version: { increment: 1 } } });
  }
  async close() { this.stopping = true; if (this.timer) clearInterval(this.timer); await this.active; }
}
