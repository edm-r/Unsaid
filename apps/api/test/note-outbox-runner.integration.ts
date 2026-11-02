import 'reflect-metadata';
import { randomBytes, randomUUID } from 'node:crypto';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { Client } from 'pg';
import { runtimeConfig, type RuntimeConfig } from '../src/config/runtime-config.js';
import { DatabaseService } from '../src/database/database.service.js';
import { now, transaction } from '../src/database/transactions.js';
import { NoteOutboxRunner, NOTE_OUTBOX_QUEUE, noteChangesChannel } from '../src/notes/note-outbox-runner.js';
import { NoteOutboxService } from '../src/notes/note-outbox.service.js';
import { configureRuntimeRole } from '../src/operations/configure-runtime-role.js';

const config = runtimeConfig();
if (process.env.ALLOW_SERVER_INTEGRATION_TESTS !== '1' || process.env.NODE_ENV !== 'test'
  || !/^\/unsaid_test_[a-z0-9_]+$/.test(new URL(config.databaseUrl).pathname) || !config.queuePrefix.startsWith('unsaid-test-')) {
  throw Error('Note outbox integration requires isolated server test services');
}
async function until(check: () => Promise<boolean>) {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw Error('Isolated note outbox checkpoint not reached');
}

describe('durable note outbox through actual PostgreSQL, BullMQ and Redis publication', () => {
  let admin: DatabaseService;
  let db: DatabaseService;
  let runtime: RuntimeConfig;
  let runner: NoteOutboxRunner | undefined;
  let queue: Queue;
  let producer: Redis;
  let subscriber: Redis;
  let messages: unknown[];
  const users: string[] = [];
  const couples: string[] = [];

  beforeAll(async () => {
    const setup = new Client({ connectionString: config.databaseUrl, connectionTimeoutMillis: 3000 });
    setup.on('error', () => undefined);
    const password = randomBytes(32).toString('base64');
    try { await setup.connect(); await configureRuntimeRole(setup, new URL(config.databaseUrl).pathname.slice(1), password); }
    finally { await setup.end(); }
    const appUrl = new URL(config.databaseUrl); appUrl.username = 'unsaid_app'; appUrl.password = password;
    admin = new DatabaseService({ values: config });
    db = new DatabaseService({ values: { ...config, databaseUrl: appUrl.toString() } });
    expect(await db.client.$queryRaw`SELECT current_user AS role`).toEqual([{ role: 'unsaid_app' }]);
  });
  beforeEach(async () => {
    runtime = { ...config, queuePrefix: `unsaid-test-${randomUUID()}` };
    producer = new Redis(runtime.redisUrl, { maxRetriesPerRequest: 1, disconnectTimeout: 0 });
    subscriber = new Redis(runtime.redisUrl, { maxRetriesPerRequest: 1, disconnectTimeout: 0 });
    producer.on('error', () => undefined); subscriber.on('error', () => undefined);
    queue = new Queue(NOTE_OUTBOX_QUEUE, { connection: producer, prefix: runtime.queuePrefix });
    queue.on('error', () => undefined);
    messages = [];
    subscriber.on('message', (_channel, message) => { messages.push(JSON.parse(message)); });
    await subscriber.subscribe(noteChangesChannel(runtime.queuePrefix));
  });
  afterEach(async () => {
    await runner?.close(); runner = undefined;
    await queue.obliterate({ force: true }); await queue.close();
    subscriber.disconnect(); producer.disconnect();
    await admin.client.couple.deleteMany({ where: { id: { in: couples.splice(0) } } });
    await admin.client.user.deleteMany({ where: { id: { in: users.splice(0) } } });
  });
  afterAll(async () => { await db?.onApplicationShutdown(); await admin?.onApplicationShutdown(); });

  async function scheduled(delayMs: number) {
    return transaction(admin.client, async (tx) => {
      const a = await tx.user.create({ data: { email: `${randomUUID()}@example.test` } });
      const b = await tx.user.create({ data: { email: `${randomUUID()}@example.test` } });
      users.push(a.id, b.id);
      const couple = await tx.couple.create({ data: { status: 'ACTIVE', memberships: { create: [{ userId: a.id }, { userId: b.id }] },
        nicknames: { create: [{ authorUserId: a.id, targetUserId: b.id, value: 'Soleil' }, { authorUserId: b.id, targetUserId: a.id, value: 'Lune' }] } } });
      couples.push(couple.id);
      const time = await now(tx); const due = new Date(time.getTime() + delayMs);
      const record = await tx.note.create({ data: { coupleId: couple.id, authorUserId: a.id, content: 'PRIVATE_RUNNER_SENTINEL', visibility: 'SCHEDULED',
        revealAt: due, scheduledLocalDateTime: due.toISOString().slice(0, 16), scheduledTimeZone: 'UTC', scheduledOffsetMinutes: 0,
        sharingKey: randomUUID(), sharingRequestDigest: '0'.repeat(64) } });
      const discussion = await tx.discussion.create({ data: { noteId: record.id, coupleId: couple.id, openedAt: due } });
      const note = { ...record, discussion };
      const event = await tx.noteOutbox.create({ data: { noteId: note.id, coupleId: couple.id, discussionId: note.discussion!.id, kind: 'REVEAL', dueAt: due } });
      return { couple, note, event };
    });
  }
  const completed = (eventId: string) => db.client.noteOutbox.findUnique({ where: { id: eventId }, select: { completedAt: true } }).then((value) => !!value?.completedAt);

  it('reconciles committed DB intent on startup, preserves an ID-only delayed job and reveals once', async () => {
    const data = await scheduled(1500);
    expect(await queue.getJob(data.event.id)).toBeUndefined();
    runner = new NoteOutboxRunner(db, new NoteOutboxService(db), runtime);
    await runner.start();
    const job = await queue.getJob(data.event.id);
    expect(job?.data).toEqual({ eventId: data.event.id });
    expect(await job?.getState()).toBe('delayed');
    expect((await db.client.note.findUniqueOrThrow({ where: { id: data.note.id } })).visibility).toBe('SCHEDULED');
    await until(() => completed(data.event.id));
    await until(async () => messages.some((value) => (value as { coupleId?: string }).coupleId === data.couple.id));
    expect((await db.client.note.findUniqueOrThrow({ where: { id: data.note.id } })).visibility).toBe('SHARED');
    expect((await db.client.couple.findUniqueOrThrow({ where: { id: data.couple.id } })).notesVersion).toBe(1);
    expect(messages.filter((value) => (value as { coupleId?: string }).coupleId === data.couple.id)).toEqual([{ coupleId: data.couple.id, version: 1 }]);
    await runner.deliver(data.event.id);
    expect(await db.client.discussion.count({ where: { noteId: data.note.id } })).toBe(1);
    expect((await db.client.couple.findUniqueOrThrow({ where: { id: data.couple.id } })).notesVersion).toBe(1);
  });

  it('recreates a lost Redis job from its unchanged DB intent after a worker restart', async () => {
    const data = await scheduled(1800);
    runner = new NoteOutboxRunner(db, new NoteOutboxService(db), runtime);
    await runner.start(); await runner.close(); runner = undefined;
    const lost = await queue.getJob(data.event.id); expect(lost).toBeDefined(); await lost!.remove();
    expect(await queue.getJob(data.event.id)).toBeUndefined();
    runner = new NoteOutboxRunner(db, new NoteOutboxService(db), runtime);
    await runner.start();
    await until(() => completed(data.event.id));
    await until(async () => messages.some((value) => (value as { coupleId?: string }).coupleId === data.couple.id));
    expect((await db.client.couple.findUniqueOrThrow({ where: { id: data.couple.id } })).notesVersion).toBe(1);
    expect(messages.filter((value) => (value as { coupleId?: string }).coupleId === data.couple.id)).toEqual([{ coupleId: data.couple.id, version: 1 }]);
  });

  it('retries a lost completion after Redis publication without repeating the DB reveal', async () => {
    const data = await scheduled(100); const actual = new NoteOutboxService(db); let failed = false;
    runner = new NoteOutboxRunner(db, { process: (id) => actual.process(id), markCompleted: async (id) => {
      if (id === data.event.id && !failed) { failed = true; throw Error('Simulated completion acknowledgement loss'); }
      await actual.markCompleted(id);
    } }, runtime);
    await runner.start();
    await until(() => completed(data.event.id));
    await until(async () => messages.filter((value) => (value as { coupleId?: string }).coupleId === data.couple.id).length === 2);
    expect(failed).toBe(true);
    expect((await db.client.couple.findUniqueOrThrow({ where: { id: data.couple.id } })).notesVersion).toBe(1);
    expect((await db.client.noteOutbox.findUniqueOrThrow({ where: { id: data.event.id } })).attempts).toBe(2);
    expect(messages.filter((value) => (value as { coupleId?: string }).coupleId === data.couple.id)).toEqual([
      { coupleId: data.couple.id, version: 1 }, { coupleId: data.couple.id, version: 1 },
    ]);
  });
});
