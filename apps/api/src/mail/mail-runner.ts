import { randomUUID } from 'node:crypto';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import type { AuthConfig } from '../auth/auth-config.js';
import type { RuntimeConfig } from '../config/runtime-config.js';
import type { DatabaseService } from '../database/database.service.js';
import { now, transaction } from '../database/transactions.js';
import { operationalLog } from '../common/operational-log.js';
import type { OtpMailTransport } from './gmail-transport.js';

export const MAIL_QUEUE = 'auth-mail';
type Claim = { id: string; leaseId: string; challengeId: string; email: string; code: string; expiresAt: Date };

export class MailRunner {
  private readonly connection: Redis;
  private readonly queue: Queue<{ outboxId: string }>;
  private readonly worker: Worker<{ outboxId: string }>;
  private interval?: NodeJS.Timeout;
  private reconciling?: Promise<void>;
  private stopping = false;
  private nextCleanupAt = 0;

  constructor(private readonly database: DatabaseService, private readonly config: AuthConfig,
    runtime: RuntimeConfig, private readonly transport: OtpMailTransport) {
    this.connection = new Redis(runtime.redisUrl, { maxRetriesPerRequest: null, connectTimeout: 3000, disconnectTimeout: 0 });
    this.connection.on('error', () => operationalLog('mail_worker_error'));
    this.queue = new Queue(MAIL_QUEUE, { connection: this.connection, prefix: runtime.queuePrefix });
    this.queue.on('error', () => operationalLog('mail_worker_error'));
    this.worker = new Worker(MAIL_QUEUE, async (job) => {
      if (job.name !== 'deliver' || typeof job.data.outboxId !== 'string') return;
      try { await this.deliver(job.data.outboxId); }
      catch { throw new Error('MAIL_PROCESSING_FAILED'); }
    }, { connection: this.connection, prefix: runtime.queuePrefix, concurrency: 2 });
    this.worker.on('error', () => operationalLog('mail_worker_error'));
    this.worker.on('failed', () => operationalLog('mail_worker_error'));
  }

  async start(): Promise<void> {
    await this.worker.waitUntilReady();
    await this.reconcile();
    this.interval = setInterval(() => { void this.reconcile(); }, 1000);
  }

  isRunning(): boolean { return !this.stopping && this.worker.isRunning() && this.connection.status === 'ready'; }

  async reconcile(): Promise<void> {
    if (this.stopping) return;
    if (this.reconciling) return this.reconciling;
    this.reconciling = this.publishPending().catch(() => operationalLog('mail_worker_error')).finally(() => { this.reconciling = undefined; });
    return this.reconciling;
  }

  private async publishPending(): Promise<void> {
    const time = new Date();
    const items = await this.database.client.mailOutbox.findMany({
      where: { completedAt: null, availableAt: { lte: time }, OR: [{ leaseUntil: null }, { leaseUntil: { lte: time } }] },
      select: { id: true }, take: 100, orderBy: { createdAt: 'asc' },
    });
    for (const item of items) {
      await this.queue.add('deliver', { outboxId: item.id }, { jobId: item.id, removeOnComplete: true, removeOnFail: true, attempts: 1 });
    }
    if (Date.now() >= this.nextCleanupAt) {
      await this.cleanupExpired();
      this.nextCleanupAt = Date.now() + 60_000;
    }
  }

  async cleanupExpired(): Promise<void> {
    const time = new Date();
    await transaction(this.database.client, async (tx) => {
      const challenges = await tx.otpChallenge.findMany({ where: { expiresAt: { lte: time }, deliveryEnvelope: { not: null } }, select: { id: true }, take: 100 });
      await tx.otpChallenge.updateMany({ where: { id: { in: challenges.map((item) => item.id) } }, data: { delivery: 'CLOSED', deliveryEnvelope: null } });
      const requests = await tx.idempotencyRecord.findMany({ where: { expiresAt: { lte: time }, responseEnvelope: { not: '' } }, select: { scope: true, key: true }, take: 100 });
      for (const request of requests) await tx.idempotencyRecord.update({ where: { scope_key: request }, data: { responseEnvelope: '' } });
      const refreshes = await tx.refreshToken.findMany({ where: { replayExpiresAt: { lte: time }, replayEnvelope: { not: null } }, select: { digest: true }, take: 100 });
      await tx.refreshToken.updateMany({ where: { digest: { in: refreshes.map((item) => item.digest) } }, data: { replayEnvelope: null } });
      const obsolete = await tx.otpChallenge.findMany({ where: { expiresAt: { lt: new Date(time.getTime() - 86400_000) } }, select: { id: true }, take: 100 });
      const ids = obsolete.map((item) => item.id);
      await tx.emailAuthState.updateMany({ where: { currentChallengeId: { in: ids } }, data: { currentChallengeId: null } });
      await tx.otpChallenge.deleteMany({ where: { id: { in: ids } } });
      const sessions = await tx.session.findMany({ where: { expiresAt: { lt: time } }, select: { id: true }, take: 100 });
      await tx.session.deleteMany({ where: { id: { in: sessions.map((item) => item.id) } } });
      const oldRequests = await tx.idempotencyRecord.findMany({ where: { expiresAt: { lt: new Date(time.getTime() - 7 * 86400_000) } }, select: { scope: true, key: true }, take: 100 });
      for (const request of oldRequests) await tx.idempotencyRecord.delete({ where: { scope_key: request } });
    });
  }

  private claim(id: string): Promise<Claim | null> {
    return transaction(this.database.client, async (tx) => {
      await tx.$queryRaw`SELECT id FROM "MailOutbox" WHERE id = ${id}::uuid FOR UPDATE`;
      const item = await tx.mailOutbox.findUnique({ where: { id }, include: { challenge: true } });
      if (!item || item.completedAt) return null;
      const time = await now(tx);
      if (item.availableAt > time || (item.leaseUntil && item.leaseUntil > time)) return null;
      const challenge = item.challenge;
      const state = await tx.emailAuthState.findUnique({ where: { email: challenge.email } });
      if (challenge.consumedAt || challenge.invalidatedAt || challenge.expiresAt <= time || state?.currentChallengeId !== challenge.id || !challenge.deliveryEnvelope) {
        await tx.mailOutbox.update({ where: { id }, data: { completedAt: time, leaseId: null, leaseUntil: null } });
        return null;
      }
      const leaseId = randomUUID();
      let code: string;
      try {
        code = this.config.crypto.decrypt<{ code: string }>('otp-delivery', challenge.id, challenge.deliveryEnvelope).code;
      } catch {
        await tx.otpChallenge.update({ where: { id: challenge.id }, data: { delivery: 'FAILED', deliveryEnvelope: null } });
        await tx.mailOutbox.update({ where: { id }, data: { completedAt: time, leaseId: null, leaseUntil: null } });
        return null;
      }
      await tx.mailOutbox.update({ where: { id }, data: { leaseId, leaseUntil: new Date(time.getTime() + 60_000), attempts: { increment: 1 } } });
      return { id, leaseId, challengeId: challenge.id, email: challenge.email, code, expiresAt: challenge.expiresAt };
    });
  }

  async deliver(id: string): Promise<void> {
    const claim = await this.claim(id);
    if (!claim) return;
    let accepted = false;
    try { await this.transport.send(claim.email, claim.code, Math.max(1, Math.ceil((claim.expiresAt.getTime() - Date.now()) / 60000))); accepted = true; }
    catch { operationalLog('mail_delivery_retry'); }
    await transaction(this.database.client, async (tx) => {
      await tx.$queryRaw`SELECT id FROM "MailOutbox" WHERE id = ${id}::uuid FOR UPDATE`;
      const item = await tx.mailOutbox.findUnique({ where: { id }, include: { challenge: true } });
      if (!item || item.completedAt || item.leaseId !== claim.leaseId) return;
      const time = await now(tx);
      const state = await tx.emailAuthState.findUnique({ where: { email: item.challenge.email } });
      const stale = item.challenge.invalidatedAt || item.challenge.consumedAt || item.challenge.expiresAt <= time || state?.currentChallengeId !== claim.challengeId;
      if (stale) {
        await tx.mailOutbox.update({ where: { id }, data: { completedAt: time, leaseId: null, leaseUntil: null } });
        return;
      }
      if (accepted) {
        await tx.otpChallenge.update({ where: { id: claim.challengeId }, data: { delivery: 'ACCEPTED', mailAcceptedAt: time, deliveryEnvelope: null } });
        await tx.mailOutbox.update({ where: { id }, data: { completedAt: time, leaseId: null, leaseUntil: null } });
      } else if (item.attempts >= 5) {
        await tx.otpChallenge.update({ where: { id: claim.challengeId }, data: { delivery: 'FAILED', deliveryEnvelope: null } });
        await tx.mailOutbox.update({ where: { id }, data: { completedAt: time, leaseId: null, leaseUntil: null } });
      } else {
        await tx.mailOutbox.update({ where: { id }, data: {
          availableAt: new Date(time.getTime() + Math.min(2 ** item.attempts * 1000, 30000)), leaseId: null, leaseUntil: null,
        } });
      }
    });
  }

  async close(): Promise<void> {
    this.stopping = true;
    if (this.interval) clearInterval(this.interval);
    await this.reconciling;
    await this.worker.close();
    await this.queue.close();
    this.connection.disconnect();
    this.transport.close();
  }
}
