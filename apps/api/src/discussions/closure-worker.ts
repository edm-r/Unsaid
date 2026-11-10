import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import { transaction } from '../database/transactions.js';
import { ConfigService } from '../config/config.service.js';
import { RedisService } from '../queue/redis.service.js';
import { operationalLog } from '../common/operational-log.js';
import { readyCouple } from '../notes/note-access.js';
import { DeletionLedgerService } from './deletion-ledger.service.js';
import { ClosureService } from './closure.service.js';
import { projectDeletion } from './deletion-projection.js';

@Injectable()
export class ClosureWorker {
  private stopping = false;
  private timers: NodeJS.Timeout[] = [];
  private publishing?: Promise<void>;
  private cleaning?: Promise<void>;
  private lastScan = 0;
  constructor(private readonly database: DatabaseService, private readonly ledger: DeletionLedgerService,
    private readonly closure: ClosureService, private readonly redis: RedisService, private readonly config: ConfigService) {}
  async start() {
    // Replay committed DELETED intents. Only the API rotates OPEN fencing
    // records, before listen, while its predecessor is stopped.
    await this.closure.reconcileLedger(); await this.publish();
    this.timers = [setInterval(() => { void this.publish(); }, 1000), setInterval(() => { void this.clean(); }, 2000)];
  }
  healthy() { return !this.stopping && Date.now() - this.lastScan < 60_000; }
  publish() {
    if (this.stopping) return Promise.resolve();
    return this.publishing ??= this.publishPending().catch(() => operationalLog('closure_worker_error'))
      .finally(() => { this.publishing = undefined; });
  }
  private async publishPending() {
    const events = await this.database.client.discussionLifecycleOutbox.findMany({
      where: { completedAt: null, availableAt: { lte: new Date() } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 100 });
    for (const event of events) {
      if (this.stopping) return;
      try {
        const payload = await transaction(this.database.client, async tx => {
          await tx.$queryRaw`SELECT id FROM "Couple" WHERE id = ${event.coupleId}::uuid FOR SHARE`;
          const couple = await tx.couple.findUnique({ where: { id: event.coupleId }, include: { memberships: true, nicknames: true } });
          const closure = await tx.discussionClosure.findUnique({ where: { discussionId: event.discussionId } });
          if (!readyCouple(couple) || !closure || closure.coupleId !== event.coupleId) return null;
          return { lifecycle: { coupleId: event.coupleId, discussionId: event.discussionId },
            notes: { coupleId: event.coupleId, version: couple.notesVersion } };
        });
        if (payload) {
          await this.redis.client.publish(`${this.config.values.queuePrefix}:discussions-lifecycle`, JSON.stringify(payload.lifecycle));
          await this.redis.client.publish(`${this.config.values.queuePrefix}:notes-changed`, JSON.stringify(payload.notes));
        }
        await this.database.client.discussionLifecycleOutbox.updateMany({ where: { id: event.id, completedAt: null }, data: { completedAt: new Date() } });
      } catch {
        await this.database.client.discussionLifecycleOutbox.updateMany({ where: { id: event.id, completedAt: null }, data: {
          attempts: { increment: 1 }, availableAt: new Date(Date.now() + 5000) } });
      }
    }
    this.lastScan = Date.now();
  }
  clean() {
    if (this.stopping) return Promise.resolve();
    return this.cleaning ??= this.cleanup().catch(() => operationalLog('closure_worker_error'))
      .finally(() => { this.cleaning = undefined; });
  }
  private async cleanup() {
    const candidates = await this.database.client.discussionClosure.findMany({
      where: { deletedAt: { not: null }, purgedAt: null, availableAt: { lte: new Date() } },
      orderBy: { availableAt: 'asc' }, take: 25 });
    for (const candidate of candidates) {
      if (this.stopping) return;
      try {
        const manifest = await this.ledger.read(this.ledger.key(candidate.discussionId));
        if (!manifest || manifest.noteId !== candidate.noteId || manifest.coupleId !== candidate.coupleId) throw Error('Deletion commitment unavailable');
        await transaction(this.database.client, tx => projectDeletion(tx, manifest, true));
      } catch {
        await this.database.client.discussionClosure.updateMany({ where: { discussionId: candidate.discussionId, purgedAt: null },
          data: { attempts: { increment: 1 }, availableAt: new Date(Date.now() + Math.min(60_000, 1000 * 2 ** Math.min(candidate.attempts, 6))) } });
      }
    }
  }
  async close() { this.stopping = true; for (const timer of this.timers) clearInterval(timer); await Promise.all([this.publishing, this.cleaning]); }
}
