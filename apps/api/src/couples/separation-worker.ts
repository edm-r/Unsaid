import { Injectable } from '@nestjs/common';
import { AuthConfig } from '../auth/auth-config.js';
import { ConfigService } from '../config/config.service.js';
import { DatabaseService } from '../database/database.service.js';
import { transaction } from '../database/transactions.js';
import { operationalLog } from '../common/operational-log.js';
import { RedisService } from '../queue/redis.service.js';
import { SeparationLedgerService } from './separation-ledger.service.js';
import { projectSeparation } from './separation-projection.js';
import { SeparationService } from './separation.service.js';

@Injectable()
export class SeparationWorker {
  private stopping = false;
  private timers: NodeJS.Timeout[] = [];
  private publishing?: Promise<void>;
  private cleaning?: Promise<void>;
  private lastScan = 0;
  constructor(private readonly database: DatabaseService, private readonly auth: AuthConfig,
    private readonly ledger: SeparationLedgerService, private readonly separation: SeparationService,
    private readonly redis: RedisService, private readonly config: ConfigService) {}
  async start() {
    // Never rotates OPEN: the serving API owns incarnation fencing.
    await this.separation.reconcileLedger(); await this.publish();
    this.timers = [setInterval(() => { void this.publish(); }, 1000), setInterval(() => { void this.clean(); }, 2000)];
  }
  healthy() { return !this.stopping && Date.now() - this.lastScan < 60_000; }
  publish() {
    if (this.stopping) return Promise.resolve();
    return this.publishing ??= this.publishPending().catch(() => operationalLog('separation_worker_error'))
      .finally(() => { this.publishing = undefined; });
  }
  private async publishPending() {
    const events = await this.database.client.coupleLifecycleOutbox.findMany({ where: { completedAt: null, availableAt: { lte: new Date() } },
      orderBy: { createdAt: 'asc' }, take: 100 });
    for (const event of events) {
      if (this.stopping) return;
      try {
        const stored = await this.database.client.coupleSeparation.findUnique({ where: { coupleId: event.coupleId } });
        if (!stored || stored.memberAId !== event.memberAId || stored.memberBId !== event.memberBId) throw Error('Separation publication identity mismatch');
        await this.redis.client.publish(`${this.config.values.queuePrefix}:couples-lifecycle`, JSON.stringify({ coupleId: event.coupleId, state: 'ENDED' }));
        await this.database.client.coupleLifecycleOutbox.updateMany({ where: { coupleId: event.coupleId, completedAt: null }, data: { completedAt: new Date() } });
      } catch {
        await this.database.client.coupleLifecycleOutbox.updateMany({ where: { coupleId: event.coupleId, completedAt: null },
          data: { attempts: { increment: 1 }, availableAt: new Date(Date.now() + 5000) } });
      }
    }
    this.lastScan = Date.now();
  }
  clean() {
    if (this.stopping) return Promise.resolve();
    return this.cleaning ??= this.cleanup().catch(() => operationalLog('separation_worker_error'))
      .finally(() => { this.cleaning = undefined; });
  }
  private async cleanup() {
    const candidates = await this.database.client.coupleSeparation.findMany({
      where: { purgedAt: null, availableAt: { lte: new Date() } }, orderBy: { availableAt: 'asc' }, take: 25 });
    for (const candidate of candidates) {
      if (this.stopping) return;
      try {
        const manifest = await this.ledger.read(this.ledger.key(candidate.coupleId));
        if (!manifest) throw Error('Separation commitment unavailable');
        await transaction(this.database.client, tx => projectSeparation(tx, manifest, this.auth, true));
      } catch {
        await this.database.client.coupleSeparation.updateMany({ where: { coupleId: candidate.coupleId, purgedAt: null },
          data: { attempts: { increment: 1 }, availableAt: new Date(Date.now() + Math.min(60_000, 1000 * 2 ** Math.min(candidate.attempts, 6))) } });
      }
    }
  }
  async close() { this.stopping = true; for (const timer of this.timers) clearInterval(timer); await Promise.all([this.publishing, this.cleaning]); }
}
