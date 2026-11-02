import type { DatabaseService } from '../src/database/database.service.js';
import type { Transaction } from '../src/database/transactions.js';
import type { RuntimeConfig } from '../src/config/runtime-config.js';
import { NoteOutboxRunner, type NoteOutboxIO } from '../src/notes/note-outbox-runner.js';

// Jest exposes its ESM runtime on import.meta without an extra package dependency.
const jest = (import.meta as ImportMeta & { jest: typeof globalThis.jest }).jest;

const id = (n = 1) => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`;
const time = new Date('2026-11-02T20:00:00Z');
const runtime = { queuePrefix: 'unsaid-test-notes' } as RuntimeConfig;
function fixture() {
  const model = {
    findMany: jest.fn<Promise<unknown[]>, unknown[]>().mockResolvedValue([]),
    aggregate: jest.fn<Promise<{ _min: { dueAt: Date | null } }>, []>().mockResolvedValue({ _min: { dueAt: null } }),
    findUnique: jest.fn<Promise<{ attempts: number } | null>, unknown[]>().mockResolvedValue({ attempts: 0 }),
    updateMany: jest.fn<Promise<{ count: number }>, unknown[]>().mockResolvedValue({ count: 1 }),
  };
  const tx = { $queryRaw: jest.fn<Promise<{ now: Date }[]>, []>().mockResolvedValue([{ now: time }]), noteOutbox: model };
  const database = { client: { ...tx, $transaction: async (work: (tx: Transaction) => Promise<unknown>) => work(tx as unknown as Transaction) } } as unknown as DatabaseService;
  const service = { process: jest.fn<Promise<{ coupleId: string; version: number } | null>, []>().mockResolvedValue({ coupleId: id(2), version: 7 }),
    markCompleted: jest.fn<Promise<void>, []>().mockResolvedValue(undefined) };
  const io = { ready: jest.fn<ReturnType<NoteOutboxIO['ready']>, Parameters<NoteOutboxIO['ready']>>().mockResolvedValue(undefined),
    enqueue: jest.fn<ReturnType<NoteOutboxIO['enqueue']>, Parameters<NoteOutboxIO['enqueue']>>().mockResolvedValue(undefined), publish: jest.fn<ReturnType<NoteOutboxIO['publish']>, Parameters<NoteOutboxIO['publish']>>().mockResolvedValue(undefined),
    running: jest.fn<ReturnType<NoteOutboxIO['running']>, Parameters<NoteOutboxIO['running']>>().mockReturnValue(true), close: jest.fn<ReturnType<NoteOutboxIO['close']>, Parameters<NoteOutboxIO['close']>>().mockResolvedValue(undefined) };
  const runner = new NoteOutboxRunner(database, service, runtime, io);
  return { runner, model, io, service, tx };
}

beforeEach(() => { jest.spyOn(process.stdout, 'write').mockReturnValue(true); });
afterEach(() => { jest.restoreAllMocks(); });

it('schedules using DB time and only the event identity, honoring a later retry deadline', async () => {
  const f = fixture();
  f.model.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: id(), dueAt: new Date(time.getTime() + 60_000), availableAt: new Date(time.getTime() + 90_000) }]);
  await f.runner.reconcile();
  expect(f.io.enqueue).toHaveBeenCalledTimes(1);
  expect(f.io.enqueue.mock.calls[0]![0]).toBe(id());
  expect(f.io.enqueue.mock.calls[0]![1]).toBeGreaterThan(89_000);
  expect(f.io.enqueue.mock.calls[0]![1]).toBeLessThanOrEqual(90_000);
  expect(f.runner.isRunning()).toBe(true);
  await f.runner.close();
});

it('bounds each scan to 100 and advances future pages only after Redis accepts them', async () => {
  const f = fixture();
  const page = Array.from({ length: 100 }, (_, n) => ({ id: id(n + 1), dueAt: new Date(time.getTime() + 60_000), availableAt: time }));
  f.model.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce(page);
  f.io.enqueue.mockRejectedValueOnce(Error('Private connection error must not escape'));
  await f.runner.reconcile();
  expect(f.runner.isRunning()).toBe(false);
  f.model.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce(page);
  await f.runner.reconcile();
  expect(f.io.enqueue).toHaveBeenCalledTimes(101);
  await f.runner.reconcile();
  expect(f.model.findMany.mock.calls[5]![0]).toMatchObject({ take: 100, where: { AND: expect.arrayContaining([{ id: { gt: id(100) } }]) } });
  expect(process.stdout.write).not.toHaveBeenCalledWith(expect.stringContaining('Private connection'));
  await f.runner.close();
});

it('finishes the DB event only after publishing the small invalidation message', async () => {
  const f = fixture(); const order: string[] = [];
  f.service.process.mockImplementation(async () => { order.push('process'); return { coupleId: id(2), version: 7, accidentalPrivateField: 'must not be published' }; });
  f.io.publish.mockImplementation(async () => { order.push('publish'); });
  f.service.markCompleted.mockImplementation(async () => { order.push('complete'); });
  await f.runner.deliver(id());
  expect(order).toEqual(['process', 'publish', 'complete']);
  expect(f.io.publish).toHaveBeenCalledWith('unsaid-test-notes:notes-changed', { coupleId: id(2), version: 7 });
  expect(f.model.updateMany.mock.calls[0]![0]).toMatchObject({ where: { id: id(), completedAt: null, dueAt: { lte: time }, availableAt: { lte: time } },
    data: { attempts: { increment: 1 }, leaseUntil: new Date(time.getTime() + 30_000) } });
  await f.runner.close();
});

it('persists retry timing after failed publication without completing or losing the event', async () => {
  const f = fixture();
  f.io.publish.mockRejectedValueOnce(Error('secret transport details'));
  await expect(f.runner.deliver(id())).rejects.toThrow('NOTE_OUTBOX_PROCESSING_FAILED');
  expect(f.service.markCompleted).not.toHaveBeenCalled();
  expect(f.model.updateMany.mock.calls[1]![0]).toMatchObject({ where: { id: id(), completedAt: null, leaseId: expect.any(String) },
    data: { leaseId: null, leaseUntil: null, availableAt: new Date(time.getTime() + 1000) } });
  await f.runner.deliver(id());
  expect(f.service.process).toHaveBeenCalledTimes(2);
  expect(f.service.markCompleted).toHaveBeenCalledTimes(1);
  await f.runner.close();
});

it('does not process a job that cannot claim its current due, retry and lease predicates', async () => {
  const f = fixture(); f.model.updateMany.mockResolvedValueOnce({ count: 0 });
  await f.runner.deliver(id());
  expect(f.service.process).not.toHaveBeenCalled();
  expect(f.io.publish).not.toHaveBeenCalled();
  await f.runner.close();
});

it('suppresses an obsolete event and releases its lease without publishing or inventing a completion', async () => {
  const f = fixture(); f.service.process.mockResolvedValueOnce(null);
  await f.runner.deliver(id());
  expect(f.io.publish).not.toHaveBeenCalled();
  expect(f.service.markCompleted).not.toHaveBeenCalled();
  expect(f.model.updateMany.mock.calls[1]![0]).toMatchObject({ data: { leaseId: null, leaseUntil: null } });
  await f.runner.close();
});

it('marks excessive pending delay unhealthy and stops scanning after closure', async () => {
  const f = fixture(); f.model.aggregate.mockResolvedValue({ _min: { dueAt: new Date(time.getTime() - 31_000) } });
  await f.runner.reconcile();
  expect(f.runner.health()).toMatchObject({ running: false, oldestPendingDelayMs: 31_000 });
  expect(process.stdout.write).toHaveBeenCalledWith(expect.stringContaining('note_outbox_delayed'));
  const scans = f.model.aggregate.mock.calls.length;
  await f.runner.close(); await f.runner.reconcile(); await f.runner.deliver(id());
  expect(f.model.aggregate).toHaveBeenCalledTimes(scans);
  expect(f.service.process).not.toHaveBeenCalled();
  expect(f.io.close).toHaveBeenCalledTimes(1);
});
