import { Injectable } from '@nestjs/common';
import type { NotificationPreferences, PushDeviceResponse, RegisterPushDeviceInput, UpdateNotificationPreferencesInput } from '@unsaid/contracts';
import type { AuthenticatedRequest } from '../auth/auth.guard.js';
import { AuthConfig } from '../auth/auth-config.js';
import { requireCoupleSession } from '../couples/couple-session.js';
import { DatabaseService } from '../database/database.service.js';
import { lock, transaction } from '../database/transactions.js';
import { DomainError } from '../common/domain-error.js';
import { NotificationsConfig } from './notifications-config.js';

type Actor = AuthenticatedRequest['auth'];
@Injectable()
export class PushDevicesService {
  constructor(private readonly database: DatabaseService, private readonly auth: AuthConfig, private readonly config: NotificationsConfig) {}
  preferences(actor: Actor): Promise<NotificationPreferences> {
    return transaction(this.database.client, async tx => {
      const time = await requireCoupleSession(tx, actor);
      const user = await tx.user.findUniqueOrThrow({ where: { id: actor.userId } });
      return { pushEnabled: user.pushEnabled, version: user.pushVersion, deliveryAvailable: this.config.values.enabled, serverNow: time.toISOString() };
    });
  }
  updatePreferences(actor: Actor, input: UpdateNotificationPreferencesInput): Promise<NotificationPreferences> {
    return transaction(this.database.client, async tx => {
      const time = await requireCoupleSession(tx, actor);
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${actor.userId}::uuid FOR UPDATE`;
      const user = await tx.user.findUniqueOrThrow({ where: { id: actor.userId } });
      // Repeated identical intent is idempotent even after a lost response.
      if (user.pushEnabled !== input.pushEnabled) {
        if (user.pushVersion !== input.expectedVersion) throw new DomainError('PREFERENCE_VERSION_CONFLICT', 409);
        await tx.user.update({ where: { id: user.id }, data: { pushEnabled: input.pushEnabled, pushVersion: { increment: 1 } } });
        const devices = await tx.pushDevice.findMany({ where: { userId: user.id }, select: { id: true }, orderBy: { id: 'asc' } });
        for (const device of devices) await lock(tx, `push-device:${device.id}`);
        await tx.pushDelivery.updateMany({ where: { activity: { recipientUserId: user.id }, state: { in: ['PENDING', 'SUBMITTING', 'EXPO_ACCEPTED'] } },
          data: { state: 'CANCELLED', leaseId: null, leaseUntil: null } });
      }
      return { pushEnabled: input.pushEnabled, version: user.pushVersion + Number(user.pushEnabled !== input.pushEnabled),
        deliveryAvailable: this.config.values.enabled, serverNow: time.toISOString() };
    });
  }
  register(actor: Actor, installationId: string, input: RegisterPushDeviceInput): Promise<PushDeviceResponse> {
    return transaction(this.database.client, async tx => {
      const time = await requireCoupleSession(tx, actor);
      const digest = input.token ? this.auth.crypto.digest('expo-push-token', input.token) : null;
      if (digest) await lock(tx, `push-token:${digest}`);
      const existing = await tx.pushDevice.findUnique({ where: { id: installationId } });
      // Knowing a random installation UUID alone cannot revoke/rebind another account.
      if (existing && !existing.revokedAt && existing.userId !== actor.userId && (!digest || existing.tokenDigest !== digest)) throw new DomainError('PUSH_DEVICE_UNAVAILABLE', 404);
      const sameToken = digest ? await tx.pushDevice.findUnique({ where: { tokenDigest: digest } }) : null;
      // Token transfer may touch two installations. Every device gate precedes
      // delivery rows, and gates use one canonical order across transfers.
      for (const id of [...new Set([installationId, ...(sameToken ? [sameToken.id] : [])])].sort()) await lock(tx, `push-device:${id}`);
      if (sameToken && sameToken.id !== installationId) {
        await tx.pushDelivery.updateMany({ where: { deviceId: sameToken.id, state: { in: ['PENDING', 'SUBMITTING', 'EXPO_ACCEPTED'] } }, data: { state: 'CANCELLED', leaseId: null, leaseUntil: null } });
        await tx.pushDevice.update({ where: { id: sameToken.id }, data: { revokedAt: time, tokenEnvelope: null, tokenDigest: null, version: { increment: 1 } } });
      }
      const unchanged = existing && !existing.revokedAt && existing.userId === actor.userId && existing.sessionId === actor.sessionId
        && existing.platform === input.platform && existing.permission === input.permission && existing.tokenDigest === digest;
      if (unchanged) return { installationId, registered: digest !== null, permission: input.permission, version: existing.version, serverNow: time.toISOString() };
      if (existing) await tx.pushDelivery.updateMany({ where: { deviceId: installationId, state: { in: ['PENDING', 'SUBMITTING', 'EXPO_ACCEPTED'] } }, data: { state: 'CANCELLED', leaseId: null, leaseUntil: null } });
      const envelope = input.token ? this.auth.crypto.encrypt('expo-push-device', installationId, { token: input.token }) : null;
      const device = await tx.pushDevice.upsert({ where: { id: installationId }, create: { id: installationId, userId: actor.userId, sessionId: actor.sessionId,
        platform: input.platform, permission: input.permission, tokenDigest: digest, tokenEnvelope: envelope },
      update: { userId: actor.userId, sessionId: actor.sessionId, platform: input.platform, permission: input.permission,
        tokenDigest: digest, tokenEnvelope: envelope, revokedAt: null, version: { increment: 1 } } });
      return { installationId, registered: digest !== null, permission: device.permission, version: device.version, serverNow: time.toISOString() };
    });
  }
  remove(actor: Actor, installationId: string): Promise<PushDeviceResponse> {
    return transaction(this.database.client, async tx => {
      const time = await requireCoupleSession(tx, actor); await lock(tx, `push-device:${installationId}`);
      const device = await tx.pushDevice.findFirst({ where: { id: installationId, userId: actor.userId, sessionId: actor.sessionId } });
      if (!device) throw new DomainError('PUSH_DEVICE_UNAVAILABLE', 404);
      if (!device.revokedAt) {
        // Same order as claim/rotation/logout: delivery rows before device row.
        await tx.pushDelivery.updateMany({ where: { deviceId: device.id, state: { in: ['PENDING', 'SUBMITTING', 'EXPO_ACCEPTED'] } }, data: { state: 'CANCELLED', leaseId: null, leaseUntil: null } });
        await tx.pushDevice.update({ where: { id: device.id }, data: { revokedAt: time, tokenDigest: null, tokenEnvelope: null, version: { increment: 1 } } });
      }
      return { installationId, registered: false, permission: device.permission, version: device.version + Number(!device.revokedAt), serverNow: time.toISOString() };
    });
  }
}
