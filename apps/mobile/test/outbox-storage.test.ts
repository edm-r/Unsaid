/// <reference types="node" />
import type { Bootstrap } from '@unsaid/contracts';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OutboxStorageError, SqliteOutboxStorage, type OutboxDatabase } from '../src/features/outbox/storage';

const accountId = '11111111-1111-4111-8111-111111111111';
const otherAccount = '22222222-2222-4222-8222-222222222222';
const coupleId = '33333333-3333-4333-8333-333333333333';
const otherCouple = '44444444-4444-4444-8444-444444444444';
const operationId = (n: number) => `55555555-5555-4555-8555-${String(n).padStart(12, '0')}`;
const createdAt = '2026-11-02T14:00:00.000Z';
const input = (n = 1) => ({ operationId: operationId(n), accountId, coupleId, content: 'Une note de test', createdAt });
const bootstrap: Bootstrap = { self: { id: accountId, email: 'test@example.com' }, gate: 'READY', serverNow: createdAt,
  version: 1, invitation: null, couple: { id: coupleId, status: 'ACTIVE', partner: { id: otherAccount },
    givenNickname: { value: 'Soleil', version: 1 }, receivedNickname: { value: 'Doudou' } } };

function fixture(path = ':memory:') {
  const database = new DatabaseSync(path);
  let failSql: string | undefined;
  const throwIfFailed = (sql: string) => { if (sql === failSql) { failSql = undefined; throw new Error('SQLITE_FULL: private details'); } };
  const adapter: OutboxDatabase = {
    execAsync: async (sql) => { throwIfFailed(sql); database.exec(sql); },
    runAsync: async (sql, ...args) => database.prepare(sql).run(...args),
    getFirstAsync: async <T,>(sql: string, ...args: (string | number | null)[]) => { throwIfFailed(sql); return (database.prepare(sql).get(...args) as T | undefined) ?? null; },
    getAllAsync: async <T,>(sql: string, ...args: (string | number | null)[]) => database.prepare(sql).all(...args) as T[],
    closeAsync: async () => undefined,
  };
  const storage = new SqliteOutboxStorage(async () => adapter, () => createdAt);
  return { database, adapter, storage, fail: (sql: string) => { failSql = sql; } };
}

describe('durable outbox SQL (real SQLite, native cipher tested separately)', () => {
  let f: ReturnType<typeof fixture>;
  beforeEach(() => { f = fixture(); });
  afterEach(() => { f.database.close(); });

  it('serializes concurrent deposits, stable order and same-key retries without duplicate', async () => {
    const entries = await Promise.all([f.storage.enqueue(input(1)), f.storage.enqueue(input(2)), f.storage.enqueue(input(1))]);
    expect(entries.map((entry) => entry.localOrder)).toEqual([1, 2, 1]);
    expect(await f.storage.list(accountId, coupleId)).toHaveLength(2);
    await expect(f.storage.enqueue({ ...input(1), content: 'Autre' })).rejects.toMatchObject({ code: 'STORAGE_CONFLICT' });
    await expect(f.storage.enqueue({ ...input(1), coupleId: otherCouple })).rejects.toMatchObject({ code: 'STORAGE_CONFLICT' });
    await expect(f.storage.enqueue({ ...input(1), accountId: otherAccount })).rejects.toMatchObject({ code: 'STORAGE_CONFLICT' });
  });

  it('reports a safe disk-full failure when COMMIT fails and rolls back entry/order', async () => {
    await f.storage.initialize(); f.fail('COMMIT');
    await expect(f.storage.enqueue(input())).rejects.toEqual(new OutboxStorageError('STORAGE_FULL'));
    expect(await f.storage.list(accountId)).toEqual([]);
    expect((await f.storage.enqueue(input())).localOrder).toBe(1);
  });

  it('recovers a process stopped while sending using the same operation and attempts', async () => {
    await f.storage.enqueue(input()); await f.storage.markSending(operationId(1));
    const restarted = new SqliteOutboxStorage(async () => f.adapter);
    await restarted.recoverSending();
    expect(await restarted.list(accountId)).toEqual([expect.objectContaining({ operationId: operationId(1), state: 'PENDING', attempts: 1, lastError: 'PROCESS_INTERRUPTED' })]);
    await restarted.markSending(operationId(1)); await restarted.markSending(operationId(1));
    expect((await restarted.list(accountId))[0].attempts).toBe(2);
  });

  it('survives a real file close/reopen with the same operation and automatically recovers SENDING', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'unsaid-outbox-test-'));
    const path = join(directory, 'synthetic.db');
    let disk: ReturnType<typeof fixture> | undefined;
    try {
      disk = fixture(path); await disk.storage.enqueue(input()); await disk.storage.markSending(operationId(1));
      disk.database.close(); disk = undefined;
      disk = fixture(path);
      expect(await disk.storage.list(accountId)).toEqual([expect.objectContaining({ operationId: operationId(1), content: input().content, state: 'PENDING', attempts: 1, localOrder: 1 })]);
      expect((await disk.storage.enqueue(input(2))).localOrder).toBe(2);
    } finally { disk?.database.close(); rmSync(directory, { recursive: true, force: true }); }
  });

  it('acknowledges before/after HTTP identically and purges private text without resurrection', async () => {
    await f.storage.enqueue(input()); await f.storage.acknowledge(operationId(1));
    await f.storage.acknowledge(operationId(1)); await f.storage.markPending(operationId(1), 'NETWORK_UNAVAILABLE');
    await f.storage.markSending(operationId(1));
    expect((await f.storage.list(accountId))[0]).toMatchObject({ state: 'ACKNOWLEDGED', content: null, attempts: 0 });
    await expect(f.storage.enqueue(input())).rejects.toMatchObject({ code: 'STORAGE_FINALIZED' });
  });

  it('truncates actual WAL frames after acknowledgement, failure and scoped purges without deleting another scope', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'unsaid-outbox-wal-test-'));
    const path = join(directory, 'synthetic.db');
    const disk = fixture(path);
    try {
      await disk.storage.enqueue(input(1)); await disk.storage.enqueue(input(2));
      await disk.storage.enqueue({ ...input(3), coupleId: otherCouple });
      await disk.storage.enqueue({ ...input(4), accountId: otherAccount });
      expect(statSync(`${path}-wal`).size).toBeGreaterThan(0);
      await disk.storage.acknowledge(operationId(1)); expect(statSync(`${path}-wal`).size).toBe(0);
      await disk.storage.markFailed(operationId(2), 'VALIDATION_ERROR'); expect(statSync(`${path}-wal`).size).toBe(0);
      await disk.storage.purgeCouple(accountId, coupleId); expect(statSync(`${path}-wal`).size).toBe(0);
      expect((await disk.storage.list(accountId)).map((entry) => entry.operationId)).toEqual([operationId(3)]);
      await disk.storage.purgeAccount(accountId); expect(statSync(`${path}-wal`).size).toBe(0);
      expect(await disk.storage.list(otherAccount)).toHaveLength(1);
    } finally { disk.database.close(); rmSync(directory, { recursive: true, force: true }); }
  });

  it.each(['acknowledge', 'markFailed', 'purgeAccount'] as const)('does not pretend %s rolled back when its post-commit checkpoint fails', async (operation) => {
    await f.storage.enqueue(input());
    const exec = jest.spyOn(f.adapter, 'execAsync');
    f.fail('PRAGMA wal_checkpoint(TRUNCATE)');
    const result = operation === 'acknowledge' ? f.storage.acknowledge(operationId(1))
      : operation === 'markFailed' ? f.storage.markFailed(operationId(1), 'VALIDATION_ERROR') : f.storage.purgeAccount(accountId);
    await expect(result).rejects.toMatchObject({ code: 'STORAGE_CLEANUP_UNAVAILABLE' });
    expect(exec).not.toHaveBeenCalledWith('ROLLBACK');
    const entries = await f.storage.list(accountId);
    if (operation === 'purgeAccount') expect(entries).toEqual([]);
    else expect(entries[0]).toMatchObject({ content: null, state: operation === 'acknowledge' ? 'ACKNOWLEDGED' : 'FAILED' });
    // A retry may finish cleanup, but cannot restore deleted content.
    await f.storage.purgeAccount(accountId); expect(await f.storage.list(accountId)).toEqual([]);
  });

  it('stores only allowlisted error codes and deletes rejected payloads', async () => {
    await f.storage.enqueue(input()); await f.storage.markPending(operationId(1), 'secret note + token');
    expect((await f.storage.list(accountId))[0].lastError).toBe('REQUEST_FAILED');
    await f.storage.markFailed(operationId(1), 'VALIDATION_ERROR');
    expect((await f.storage.list(accountId))[0]).toMatchObject({ content: null, state: 'FAILED', lastError: 'VALIDATION_ERROR' });
  });

  it('purges only the selected immutable link and prevents late updates from recreating it', async () => {
    await f.storage.saveBootstrap(bootstrap);
    await f.storage.enqueue(input(1)); await f.storage.enqueue({ ...input(2), coupleId: otherCouple });
    await f.storage.enqueue({ ...input(3), accountId: otherAccount });
    await f.storage.purgeCouple(accountId, coupleId);
    await f.storage.acknowledge(operationId(1)); await f.storage.markPending(operationId(1), 'NETWORK_UNAVAILABLE');
    expect(await f.storage.loadBootstrap(accountId)).toBeNull();
    expect((await f.storage.list(accountId)).map((entry) => entry.operationId)).toEqual([operationId(2)]);
    await f.storage.purgeAccount(accountId);
    expect(await f.storage.list(accountId)).toEqual([]);
    expect(await f.storage.list(otherAccount)).toHaveLength(1);
  });

  it('rolls back a purge as a unit and retains unaccepted deposits', async () => {
    await f.storage.saveBootstrap(bootstrap); await f.storage.enqueue(input()); f.fail('COMMIT');
    await expect(f.storage.purgeAccount(accountId)).rejects.toMatchObject({ code: 'STORAGE_FULL' });
    expect(await f.storage.list(accountId)).toHaveLength(1);
    expect(await f.storage.loadBootstrap(accountId)).toEqual(bootstrap);
  });

  it('blocks stale READY after a disk-full purge across storage restart until fresh server validation', async () => {
    const denied = new Set<string>();
    const protection = { invalidate: async (id: string) => { denied.add(id); }, isInvalidated: async (id: string) => denied.has(id), validate: async (id: string) => { denied.delete(id); } };
    const protectedStorage = new SqliteOutboxStorage(async () => f.adapter, () => createdAt, protection);
    await protectedStorage.saveBootstrap(bootstrap); await protectedStorage.enqueue(input()); f.fail('COMMIT');
    await expect(protectedStorage.purgeCouple(accountId, coupleId)).rejects.toMatchObject({ code: 'STORAGE_FULL' });
    const restarted = new SqliteOutboxStorage(async () => f.adapter, () => createdAt, protection);
    expect(await restarted.loadBootstrap(accountId)).toBeNull();
    expect(await restarted.list(accountId)).toHaveLength(1);
    await restarted.saveBootstrap({ ...bootstrap, version: 2 });
    expect((await restarted.loadBootstrap(accountId))?.version).toBe(2);
  });

  it('persists cache invalidation before trying to open an unavailable database', async () => {
    const invalidate = jest.fn(async () => undefined);
    const open = jest.fn(async (): Promise<OutboxDatabase> => { throw new Error('disk unavailable'); });
    const protectedStorage = new SqliteOutboxStorage(open, () => createdAt, { invalidate, isInvalidated: async () => true, validate: async () => undefined });
    await expect(protectedStorage.clearBootstrap(accountId)).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
    expect(invalidate).toHaveBeenCalledWith(accountId);
    expect(invalidate.mock.invocationCallOrder[0]).toBeLessThan(open.mock.invocationCallOrder[0]);
  });

  it('caches only finalized READY identity, strips secrets and ignores older bootstrap versions', async () => {
    await expect(f.storage.saveBootstrap({ ...bootstrap, gate: 'INVITATION' })).rejects.toMatchObject({ code: 'STORAGE_INVALID_INPUT' });
    await f.storage.saveBootstrap({ ...bootstrap, accessToken: 'must-not-persist', version: 2 } as Bootstrap);
    await f.storage.saveBootstrap(bootstrap);
    expect(await f.storage.loadBootstrap(accountId)).toEqual({ ...bootstrap, version: 2 });
    expect(await f.storage.loadBootstrap(otherAccount)).toBeNull();
    await f.storage.clearBootstrap(accountId); expect(await f.storage.loadBootstrap(accountId)).toBeNull();
  });

  it('refuses a schema newer than this application without overwriting it', async () => {
    f.database.exec('PRAGMA user_version=2');
    await expect(f.storage.enqueue(input())).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
    expect(f.database.prepare('PRAGMA user_version').get()).toMatchObject({ user_version: 2 });
  });
});
