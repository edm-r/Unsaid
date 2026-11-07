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
    f.database.exec('PRAGMA user_version=3');
    await expect(f.storage.enqueue(input())).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
    expect(f.database.prepare('PRAGMA user_version').get()).toMatchObject({ user_version: 3 });
  });
});

const discussionId = '77777777-7777-4777-8777-777777777777';
const noteId = '88888888-8888-4888-8888-888888888888';
function knownDiscussion(id = discussionId) {
  return { coupleId, version: 2, serverNow: createdAt, discussion: { id, noteId, createdAt, openedAt: createdAt,
    state: 'OPEN' as const, lastSequence: '0', note: { id: noteId, ownership: 'AUTHOR' as const, operationId: operationId(90),
      visibility: 'SHARED' as const, version: 1, createdAt, updatedAt: createdAt, revealAt: createdAt, discussionId: id,
      shareRequest: null, excerpt: 'Shared', content: 'Shared' } } };
}
const voice = (operation = operationId(1)) => ({ operationId: operation, accountId, coupleId, discussionId, token: 'a'.repeat(64),
  mime: 'audio/ogg' as const, codec: 'opus' as const, channels: 1 as const, byteSize: 4, durationMs: 100,
  sha256: 'b'.repeat(64), chunks: [{ index: 0, byteSize: 4, sha256: 'b'.repeat(64) }] });

describe('chat migration and encrypted-file lifecycle SQL (real SQLite, native audio mocked separately)', () => {
  let f: ReturnType<typeof fixture>;
  beforeEach(() => { f = fixture(); });
  afterEach(() => { f.database.close(); });
  it('migrates the existing v1 file transactionally, preserving original note UUID/order and finalized receipts', async () => {
    f.database.exec(`CREATE TABLE outbox(localOrder INTEGER PRIMARY KEY AUTOINCREMENT,operationId TEXT UNIQUE,accountId TEXT,coupleId TEXT,kind TEXT,content TEXT,createdAt TEXT,updatedAt TEXT,lastAttemptAt TEXT,state TEXT,attempts INTEGER,lastError TEXT);
      CREATE TABLE bootstrap(accountId TEXT PRIMARY KEY,coupleId TEXT,version INTEGER,payload TEXT);PRAGMA user_version=1;`);
    f.database.prepare('INSERT INTO outbox VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(41,operationId(1),accountId,coupleId,'CREATE_NOTE','Durable before update',createdAt,createdAt,null,'PENDING',2,null);
    f.database.prepare('INSERT INTO outbox VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(42,operationId(2),accountId,coupleId,'CREATE_NOTE',null,createdAt,createdAt,null,'ACKNOWLEDGED',1,null);
    await f.storage.initialize();
    expect(f.database.prepare('PRAGMA user_version').get()).toMatchObject({ user_version: 2 });
    expect(await f.storage.list(accountId)).toEqual([expect.objectContaining({ operationId: operationId(1), localOrder: 41, content: 'Durable before update', attempts: 2 }),expect.objectContaining({ operationId: operationId(2),localOrder: 42,state: 'ACKNOWLEDGED',content: null })]);
    expect((await f.storage.enqueue(input(3))).localOrder).toBe(43);
    await expect(f.storage.enqueue(input(2))).rejects.toMatchObject({ code: 'STORAGE_FINALIZED' });
  });
  it('requires the exact previously consulted discussion and preserves a voice-before-text local order', async () => {
    await expect(f.storage.enqueueMessage({ ...input(),discussionId,kind: 'SEND_TEXT' })).rejects.toMatchObject({ code: 'STORAGE_FINALIZED' });
    await f.storage.saveDiscussion(accountId,knownDiscussion());
    const audio=await f.storage.enqueueMessage({ ...input(),discussionId,kind: 'SEND_VOICE',voice: voice() });
    const text=await f.storage.enqueueMessage({ ...input(2),discussionId,kind: 'SEND_TEXT' });
    expect(audio.localOrder).toBeLessThan(text.localOrder);
    await expect(f.storage.enqueue(input(2))).rejects.toMatchObject({code:'STORAGE_CONFLICT'});
    expect(audio.content).toBeNull();
    expect(JSON.parse(audio.voiceJson!)).toEqual(voice());
    await expect(f.storage.enqueueMessage({ ...input(),discussionId,kind: 'SEND_TEXT' })).rejects.toMatchObject({ code: 'STORAGE_CONFLICT' });
    await expect(f.storage.enqueueMessage({ ...input(3),discussionId,kind: 'SEND_VOICE',voice: voice(operationId(4)) })).rejects.toMatchObject({ code: 'STORAGE_INVALID_INPUT' });
  });
  it('retains a separate cleanup token atomically with ACK, and never puts accepted audio back in pending', async () => {
    await f.storage.saveDiscussion(accountId,knownDiscussion());
    await f.storage.enqueueMessage({ ...input(),discussionId,kind: 'SEND_VOICE',voice: voice() });
    await f.storage.acknowledge(operationId(1)); await f.storage.markPending(operationId(1),'NETWORK_UNAVAILABLE');
    expect((await f.storage.list(accountId))[0]).toMatchObject({ state: 'ACKNOWLEDGED',content: null,voiceJson: null });
    expect(await f.storage.listVoiceCleanup(accountId)).toEqual([{ operationId: operationId(1),accountId,coupleId,discussionId,token: voice().token }]);
    await f.storage.acknowledge(operationId(1));
    expect(await f.storage.listVoiceCleanup(accountId)).toHaveLength(1);
    await f.storage.finishVoiceCleanup(operationId(1)); expect(await f.storage.listVoiceCleanup(accountId)).toEqual([]);
  });
  it('purges only a denied discussion and prevents a late authorized-looking response from restoring it', async () => {
    const otherId='99999999-9999-4999-8999-999999999999';
    await f.storage.saveDiscussion(accountId,knownDiscussion()); await f.storage.saveDiscussion(accountId,knownDiscussion(otherId));
    await f.storage.enqueueMessage({ ...input(),discussionId,kind: 'SEND_TEXT' });
    await f.storage.enqueueMessage({ ...input(2),discussionId:otherId,kind:'SEND_TEXT' });
    await f.storage.purgeDiscussion(accountId,coupleId,discussionId);
    await f.storage.saveDiscussion(accountId,knownDiscussion());
    expect(await f.storage.loadDiscussion(accountId,coupleId,discussionId)).toBeNull();
    expect((await f.storage.loadDiscussion(accountId,coupleId,otherId))?.discussion.id).toBe(otherId);
    expect((await f.storage.list(accountId)).map(entry=>entry.operationId)).toEqual([operationId(2)]);
  });
  it('keeps per-discussion invalidation outside a failed SQLite purge, even after fresh bootstrap', async () => {
    const denied=new Set<string>();
    const protection={ invalidate:async()=>undefined,isInvalidated:async()=>false,validate:async()=>undefined,
      invalidateDiscussion:async(_account:string,id:string)=>{denied.add(id);},isDiscussionInvalidated:async(_account:string,id:string)=>denied.has(id) };
    const storage=new SqliteOutboxStorage(async()=>f.adapter,()=>createdAt,protection);
    await storage.saveDiscussion(accountId,knownDiscussion());
    await storage.enqueueMessage({...input(),discussionId,kind:'SEND_TEXT'});f.fail('COMMIT');
    await expect(storage.purgeDiscussion(accountId,coupleId,discussionId)).rejects.toMatchObject({code:'STORAGE_FULL'});
    await storage.saveBootstrap(bootstrap);
    expect(await storage.loadDiscussion(accountId,coupleId,discussionId)).toBeNull();
    const restarted=new SqliteOutboxStorage(async()=>f.adapter,()=>createdAt,protection);
    expect(await restarted.list(accountId)).toEqual([]);
    expect(await restarted.list(accountId,coupleId)).toEqual([]);
    // The failed commit really retained the encrypted row; the independent
    // tombstone prevents both UI hydration and replay from exposing it.
    expect(f.database.prepare('SELECT content FROM outbox').get()).toMatchObject({content:input().content});
  });
  it('finds obsolete links even when only a consulted cache remains and its queue is empty', async () => {
    await f.storage.saveDiscussion(accountId,knownDiscussion());
    expect(await f.storage.list(accountId)).toEqual([]);
    expect(await f.storage.listCoupleIds(accountId)).toEqual([coupleId]);
    await f.storage.purgeCouple(accountId,coupleId);
    expect(await f.storage.loadDiscussion(accountId,coupleId,discussionId)).toBeNull();
  });
});
