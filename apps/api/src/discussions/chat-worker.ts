import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import { now, transaction } from '../database/transactions.js';
import { ConfigService } from '../config/config.service.js';
import { RedisService } from '../queue/redis.service.js';
import { MediaStorageService } from '../media/media-storage.service.js';
import { readyCouple } from '../notes/note-access.js';
import { effectiveVisibility } from '../notes/note-projection.js';
import { operationalLog } from '../common/operational-log.js';

@Injectable()
export class ChatWorker {
  private stopping = false;
  private timers: NodeJS.Timeout[] = [];
  private publishing?: Promise<void>;
  private cleaning?: Promise<void>;
  private lastPublishedScan = 0;
  private cleanupCursor: string | undefined;
  private inventoryCursor: string | undefined;
  private nextInventoryAt = 0;
  constructor(private readonly database: DatabaseService, private readonly redis: RedisService,
    private readonly config: ConfigService, private readonly storage: MediaStorageService) {}
  async start() {
    await this.publish();
    this.timers = [setInterval(() => { void this.publish(); }, 1000), setInterval(() => { void this.clean(); }, 5000)];
  }
  healthy() { return !this.stopping && Date.now() - this.lastPublishedScan < 60_000; }
  publish() {
    if (this.stopping) return Promise.resolve();
    return this.publishing ??= this.publishPending().catch(() => operationalLog('chat_worker_error'))
      .finally(() => { this.publishing = undefined; });
  }
  private async publishPending() {
    const pending = await this.database.client.discussionOutbox.findMany({ where: { completedAt: null, availableAt: { lte: new Date() } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 100, select: { id: true, coupleId: true, discussionId: true } });
    for (const event of pending) {
      if (this.stopping) return;
      try {
        const change = await transaction(this.database.client, async (tx) => {
          await tx.$queryRaw`SELECT id FROM "Couple" WHERE id = ${event.coupleId}::uuid FOR SHARE`;
          await tx.$queryRaw`SELECT id FROM "Discussion" WHERE id = ${event.discussionId}::uuid FOR SHARE`;
          const couple = await tx.couple.findUnique({ where: { id: event.coupleId }, include: { memberships: true, nicknames: true } });
          const discussion = await tx.discussion.findUnique({ where: { id: event.discussionId }, include: { note: true } });
          const time = await now(tx);
          if (!readyCouple(couple) || !discussion || discussion.state !== 'OPEN' || discussion.openedAt > time
            || effectiveVisibility(discussion.note, time) !== 'SHARED') {
            await tx.discussionOutbox.updateMany({ where: { id: event.id }, data: { completedAt: time } });
            return null;
          }
          return { coupleId: event.coupleId, discussionId: event.discussionId, lastSequence: discussion.lastSequence.toString() };
        });
        if (change) {
          await this.redis.client.publish(`${this.config.values.queuePrefix}:messages-changed`, JSON.stringify(change));
          await this.database.client.discussionOutbox.updateMany({ where: { id: event.id, completedAt: null }, data: { completedAt: new Date() } });
        }
      } catch {
        await this.database.client.discussionOutbox.updateMany({ where: { id: event.id, completedAt: null }, data: {
          attempts: { increment: 1 }, availableAt: new Date(Date.now() + 5000) } });
      }
    }
    this.lastPublishedScan = Date.now();
  }
  clean() {
    if (this.stopping) return Promise.resolve();
    return this.cleaning ??= this.cleanup().catch(() => operationalLog('chat_worker_error')).finally(() => { this.cleaning = undefined; });
  }
  private async cleanup() {
    const deadline = Date.now() + 20_000;
    const candidates = await this.database.client.voiceUpload.findMany({ where: {
      OR: [{ state: { in: ['UPLOADING', 'FINALIZING'] } }, { state: 'ABORTED', fragments: { some: {} } }],
      ...(this.cleanupCursor ? { id: { gt: this.cleanupCursor } } : {}) },
    orderBy: { id: 'asc' }, take: 100, select: { id: true, coupleId: true, discussionId: true } });
    for (const candidate of candidates) {
      if (this.stopping || Date.now() >= deadline) return;
      await transaction(this.database.client, async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Couple" WHERE id = ${candidate.coupleId}::uuid FOR SHARE`;
        await tx.$queryRaw`SELECT id FROM "Discussion" WHERE id = ${candidate.discussionId}::uuid FOR SHARE`;
        await tx.$queryRaw`SELECT id FROM "VoiceUpload" WHERE id = ${candidate.id}::uuid FOR UPDATE`;
        const upload = await tx.voiceUpload.findUnique({ where: { id: candidate.id } });
        if (!upload || upload.state === 'ACCEPTED') return;
        const couple = await tx.couple.findUnique({ where: { id: candidate.coupleId }, include: { memberships: true, nicknames: true } });
        const discussion = await tx.discussion.findUnique({ where: { id: candidate.discussionId } });
        const time = await now(tx);
        if (!readyCouple(couple) || !discussion || discussion.state !== 'OPEN' || upload.expiresAt <= time || upload.state === 'ABORTED') {
          await tx.voiceUpload.update({ where: { id: upload.id }, data: { state: 'ABORTED', leaseId: null, leaseUntil: null } });
          await tx.mediaFragment.deleteMany({ where: { uploadId: upload.id } });
          await tx.mediaPurge.upsert({ where: { objectKey: upload.assembledKey }, create: { objectKey: upload.assembledKey }, update: {} });
        }
      });
    }
    this.cleanupCursor = candidates.length === 100 ? candidates.at(-1)!.id : undefined;
    const objects = await this.database.client.mediaPurge.findMany({ where: { availableAt: { lte: new Date() } }, orderBy: { availableAt: 'asc' }, take: 25 });
    for (const object of objects) {
      if (this.stopping || Date.now() >= deadline) return;
      if (await this.database.client.mediaAsset.findUnique({ where: { objectKey: object.objectKey }, select: { id: true } })) continue;
      try {
        await this.storage.remove(object.objectKey);
        if (Date.now() - object.createdAt.getTime() >= 86400_000) {
          await this.database.client.mediaPurge.deleteMany({ where: { objectKey: object.objectKey } });
        } else await this.database.client.mediaPurge.updateMany({ where: { objectKey: object.objectKey },
          data: { attempts: { increment: 1 }, availableAt: new Date(Date.now() + 3600_000) } });
      } catch {
        operationalLog('media_purge_retry');
        await this.database.client.mediaPurge.updateMany({ where: { objectKey: object.objectKey }, data: { attempts: { increment: 1 },
          availableAt: new Date(Date.now() + Math.min(3600_000, 1000 * 2 ** Math.min(object.attempts, 12))) } });
      }
    }
    if (Date.now() >= this.nextInventoryAt && this.storage.settings.enabled) {
      this.nextInventoryAt = Date.now() + 60_000;
      await this.sweep();
    }
  }
  async sweep() {
    const page = await this.storage.inventory(this.inventoryCursor);
    const old = page.objects.filter((object) => Date.now() - object.modifiedAt.getTime() >= 600_000);
    if (old.length) await transaction(this.database.client, async (tx) => {
      const keys = old.map((object) => object.key);
      const [assets, fragments, finalizing] = await Promise.all([
        tx.mediaAsset.findMany({ where: { objectKey: { in: keys } }, select: { objectKey: true } }),
        tx.mediaFragment.findMany({ where: { objectKey: { in: keys } }, select: { objectKey: true } }),
        tx.voiceUpload.findMany({ where: { assembledKey: { in: keys }, state: 'FINALIZING', leaseUntil: { gt: new Date() } }, select: { assembledKey: true } }),
      ]);
      const referenced = new Set([...assets.map((asset) => asset.objectKey), ...fragments.map((fragment) => fragment.objectKey),
        ...finalizing.map((upload) => upload.assembledKey)]);
      for (const key of keys) if (!referenced.has(key)) await tx.mediaPurge.upsert({ where: { objectKey: key },
        create: { objectKey: key }, update: {} });
    });
    this.inventoryCursor = page.next;
  }
  async close() {
    this.stopping = true;
    for (const timer of this.timers) clearInterval(timer);
    await Promise.all([this.publishing, this.cleaning]);
  }
}
