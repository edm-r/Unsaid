import { randomUUID } from 'node:crypto';
import { Queue, UnrecoverableError, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import type { RuntimeConfig } from '../config/runtime-config.js';
import type { DatabaseService } from '../database/database.service.js';
import { now, transaction } from '../database/transactions.js';
import { operationalLog } from '../common/operational-log.js';
import type { NoteOutboxService } from './note-outbox.service.js';

export const NOTE_OUTBOX_QUEUE = 'notes-outbox';
export const noteChangesChannel = (prefix: string) => `${prefix}:notes-changed`;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BATCH = 100;
const LEASE_MS = 30_000;
const HEALTH_MAX_DELAY_MS = 30_000;
type Change = { coupleId: string; version: number };

/** Only Redis I/O is replaceable in unit tests; no alternate product processor. */
export interface NoteOutboxIO {
  ready(): Promise<void>;
  enqueue(eventId: string, delay: number): Promise<void>;
  publish(channel: string, change: Change): Promise<void>;
  running(): boolean;
  close(): Promise<void>;
}

class BullMqNoteOutboxIO implements NoteOutboxIO {
  private readonly producer: Redis;
  private readonly consumer: Redis;
  private readonly queue: Queue<{ eventId: string }>;
  private readonly worker: Worker<{ eventId: string }>;
  constructor(runtime: RuntimeConfig, deliver: (eventId: string) => Promise<void>) {
    this.producer = new Redis(runtime.redisUrl, { maxRetriesPerRequest: 1, enableOfflineQueue: false,
      commandTimeout: 3000, connectTimeout: 3000, disconnectTimeout: 0 });
    // BullMQ's blocking worker must reconnect indefinitely. Publishing/scanning
    // uses the separate bounded producer, so a Redis outage cannot hang cleanup.
    this.consumer = new Redis(runtime.redisUrl, { maxRetriesPerRequest: null, connectTimeout: 3000, disconnectTimeout: 0 });
    this.queue = new Queue(NOTE_OUTBOX_QUEUE, { connection: this.producer, prefix: runtime.queuePrefix });
    this.worker = new Worker(NOTE_OUTBOX_QUEUE, async (job) => {
      if (job.name !== 'process' || !job.data || Object.keys(job.data).length !== 1 || typeof job.data.eventId !== 'string' || !uuid.test(job.data.eventId)) {
        throw new UnrecoverableError('INVALID_NOTE_EVENT');
      }
      try { await deliver(job.data.eventId); }
      catch { throw new Error('NOTE_OUTBOX_PROCESSING_FAILED'); }
    }, { connection: this.consumer, prefix: runtime.queuePrefix, concurrency: 2 });
    for (const source of [this.producer, this.consumer]) source.on('error', () => operationalLog('note_outbox_error'));
    this.queue.on('error', () => operationalLog('note_outbox_error'));
    this.worker.on('error', () => operationalLog('note_outbox_error'));
    this.worker.on('failed', () => operationalLog('note_outbox_error'));
  }
  async ready() { await Promise.all([this.queue.waitUntilReady(), this.worker.waitUntilReady()]); }
  async enqueue(eventId: string, delay: number) {
    await this.queue.add('process', { eventId }, { jobId: eventId, delay, attempts: 1, removeOnComplete: true, removeOnFail: true });
  }
  async publish(channel: string, change: Change) { await this.producer.publish(channel, JSON.stringify(change)); }
  running() { return this.worker.isRunning() && this.producer.status === 'ready' && this.consumer.status === 'ready'; }
  async close() {
    try { await this.worker.close(); await this.queue.close(); }
    finally { this.producer.disconnect(); this.consumer.disconnect(); }
  }
}

/** PostgreSQL owns scheduled intent, retries and leases; Redis is reconstructible. */
export class NoteOutboxRunner {
  private readonly io: NoteOutboxIO;
  private readonly channel: string;
  private timer?: NodeJS.Timeout;
  private reconciling?: Promise<void>;
  private stopping = false;
  private futureCursor: string | null = null;
  private lastScanAt: number | null = null;
  private oldestPendingDelayMs = 0;
  constructor(private readonly database: DatabaseService, private readonly service: Pick<NoteOutboxService, 'process' | 'markCompleted'>,
    runtime: RuntimeConfig, io?: NoteOutboxIO) {
    this.channel = noteChangesChannel(runtime.queuePrefix);
    this.io = io ?? new BullMqNoteOutboxIO(runtime, (id) => this.deliver(id));
  }
  async start() {
    await this.io.ready();
    await this.reconcile();
    if (!this.stopping) this.timer = setInterval(() => { void this.reconcile(); }, 1000);
  }
  health() {
    const age = this.lastScanAt === null ? null : Math.max(0, Date.now() - this.lastScanAt);
    return { running: !this.stopping && this.io.running() && age !== null && age <= HEALTH_MAX_DELAY_MS && this.oldestPendingDelayMs <= HEALTH_MAX_DELAY_MS,
      reconciliationAgeMs: age, oldestPendingDelayMs: this.oldestPendingDelayMs };
  }
  isRunning() { return this.health().running; }
  async reconcile() {
    if (this.stopping) return;
    if (this.reconciling) return this.reconciling;
    this.reconciling = this.scan().catch(() => operationalLog('note_outbox_error')).finally(() => { this.reconciling = undefined; });
    return this.reconciling;
  }
  private async scan() {
    const scan = await transaction(this.database.client, async (tx) => {
      const time = await now(tx);
      const observedAt = performance.now();
      const eligible = { completedAt: null, OR: [{ leaseUntil: null }, { leaseUntil: { lte: time } }] };
      const select = { id: true, dueAt: true, availableAt: true } as const;
      // Due work cannot sit behind a page of distant scheduled events. Future
      // pages rotate to ensure a Redis flush eventually reconstructs every job.
      const due = await tx.noteOutbox.findMany({ where: { ...eligible, dueAt: { lte: time }, availableAt: { lte: time } },
        select, orderBy: [{ dueAt: 'asc' }, { id: 'asc' }], take: BATCH });
      const room = BATCH - due.length;
      const future = room ? await tx.noteOutbox.findMany({ where: { ...eligible,
        AND: [{ OR: [{ dueAt: { gt: time } }, { availableAt: { gt: time } }] }, ...(this.futureCursor ? [{ id: { gt: this.futureCursor } }] : [])] },
        select, orderBy: { id: 'asc' }, take: room }) : [];
      const pending = await tx.noteOutbox.aggregate({ where: { completedAt: null, dueAt: { lte: time } }, _min: { dueAt: true } });
      return { time, observedAt, due, future, room, oldest: pending._min.dueAt };
    });
    for (const item of [...scan.due, ...scan.future]) {
      if (this.stopping) return;
      const remaining = Math.max(item.dueAt.getTime(), item.availableAt.getTime()) - scan.time.getTime() - (performance.now() - scan.observedAt);
      await this.io.enqueue(item.id, Math.max(0, remaining));
    }
    // Advance the cursor only after successful Redis acknowledgements.
    if (scan.room) this.futureCursor = scan.future.length === scan.room ? scan.future.at(-1)!.id : null;
    const lag = scan.oldest ? Math.max(0, scan.time.getTime() - scan.oldest.getTime()) : 0;
    if (lag > 1000 && this.oldestPendingDelayMs <= 1000) operationalLog('note_outbox_delayed');
    this.oldestPendingDelayMs = lag;
    this.lastScanAt = Date.now();
  }
  async deliver(eventId: string) {
    if (this.stopping || !uuid.test(eventId)) return;
    const claim = await transaction(this.database.client, async (tx) => {
      const time = await now(tx);
      const item = await tx.noteOutbox.findUnique({ where: { id: eventId }, select: { attempts: true } });
      if (!item) return null;
      const leaseId = randomUUID();
      const updated = await tx.noteOutbox.updateMany({ where: { id: eventId, completedAt: null, dueAt: { lte: time }, availableAt: { lte: time },
        OR: [{ leaseUntil: null }, { leaseUntil: { lte: time } }] }, data: { leaseId, leaseUntil: new Date(time.getTime() + LEASE_MS), attempts: { increment: 1 } } });
      return updated.count ? { leaseId, attempts: item.attempts + 1 } : null;
    });
    if (!claim) return;
    try {
      const change = await this.service.process(eventId);
      if (change) {
        if (!uuid.test(change.coupleId) || !Number.isSafeInteger(change.version) || change.version < 0) throw new Error('INVALID_NOTE_CHANGE');
        await this.io.publish(this.channel, { coupleId: change.coupleId, version: change.version });
        // If this write fails, retry may publish again, never reveal again.
        await this.service.markCompleted(eventId);
      } else {
        await this.database.client.noteOutbox.updateMany({ where: { id: eventId, leaseId: claim.leaseId, completedAt: null }, data: { leaseId: null, leaseUntil: null } });
      }
    } catch {
      await transaction(this.database.client, async (tx) => {
        const time = await now(tx);
        await tx.noteOutbox.updateMany({ where: { id: eventId, leaseId: claim.leaseId, completedAt: null }, data: {
          leaseId: null, leaseUntil: null, availableAt: new Date(time.getTime() + Math.min(30_000, 1000 * 2 ** Math.min(claim.attempts - 1, 5))),
        } });
      });
      throw new Error('NOTE_OUTBOX_PROCESSING_FAILED');
    }
  }
  async close() {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    await this.reconciling;
    await this.io.close();
  }
}
