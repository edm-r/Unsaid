/// <reference types="node" />
import { DatabaseSync } from 'node:sqlite';
import type { AuthorNoteResponse, Bootstrap, RefreshResponse } from '@unsaid/contracts';
import { ApiFailure, type RequestOptions, type Transport } from '../src/api/client';
import { SessionStore } from '../src/auth/session-store';
import { OutboxCoordinator, type OutboxScope } from '../src/features/outbox/coordinator';
import { OutboxStorageError, SqliteOutboxStorage, type DurableVoice, type OutboxDatabase } from '../src/features/outbox/storage';

const accountId = '11111111-1111-4111-8111-111111111111';
const otherAccount = '22222222-2222-4222-8222-222222222222';
const coupleId = '33333333-3333-4333-8333-333333333333';
const otherCouple = '44444444-4444-4444-8444-444444444444';
const operationId = (n = 1) => `55555555-5555-4555-8555-${String(n).padStart(12, '0')}`;
const noteId = '66666666-6666-4666-8666-666666666666';
const start = Date.parse('2026-11-02T14:00:00.000Z');
const iso = () => new Date(Date.now()).toISOString();
const bootstrap = (account = accountId, couple = coupleId): Bootstrap => ({ self: { id: account, email: 'test@example.com' }, gate: 'READY', serverNow: iso(),
  version: 1, invitation: null, couple: { id: couple, status: 'ACTIVE', partner: { id: otherAccount },
    givenNickname: { value: 'Soleil', version: 1 }, receivedNickname: { value: 'Doudou' } } });
const tokens = (): RefreshResponse => ({ accessToken: 'A'.repeat(43), refreshToken: 'R'.repeat(43),
  serverNow: iso(), accessExpiresAt: new Date(Date.now() + 3_600_000).toISOString(), refreshExpiresAt: new Date(Date.now() + 86_400_000).toISOString() });
function result(key = operationId(), content = 'Private queued note', couple = coupleId): AuthorNoteResponse {
  return { coupleId: couple, version: 1, serverNow: iso(), note: { id: noteId, operationId: key, ownership: 'AUTHOR', visibility: 'PRIVATE',
    version: 1, excerpt: content, content, shareRequest: null, createdAt: iso(), updatedAt: iso(), revealAt: null, discussionId: null } };
}
function deferred<T>() {
  let resolve!: (value: T) => void; let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const fixtures: { database: DatabaseSync; coordinator: OutboxCoordinator }[] = [];
async function setup(listDurable?: () => Promise<DurableVoice[]>) {
  const database = new DatabaseSync(':memory:');
  const adapter: OutboxDatabase = {
    execAsync: async (sql) => { database.exec(sql); },
    runAsync: async (sql, ...args) => database.prepare(sql).run(...args),
    getFirstAsync: async <T,>(sql: string, ...args: (string | number | null)[]) => (database.prepare(sql).get(...args) as T | undefined) ?? null,
    getAllAsync: async <T,>(sql: string, ...args: (string | number | null)[]) => database.prepare(sql).all(...args) as T[],
    closeAsync: async () => undefined,
  };
  let storage = new SqliteOutboxStorage(async () => adapter, iso);
  let currentBootstrap: Bootstrap | undefined = bootstrap();
  let bootstrapGeneration = 0; let next = 0; let secret: string | null = null;
  const post = jest.fn<Promise<unknown>, [string, RequestOptions]>();
  post.mockImplementation(async (_path, options) => result(options.key, (options.body as { content: string }).content));
  const readBootstrap = jest.fn(async () => currentBootstrap);
  const transport = jest.fn(async (path: string, options: RequestOptions = {}) => path === '/me/bootstrap' ? readBootstrap() : post(path, options));
  const session = new SessionStore(transport as Transport, { get: async () => secret, set: async (value) => { secret = value; }, remove: async () => { secret = null; } }, () => operationId(++next), Date.now);
  await session.accept(tokens(), 0, accountId);
  const confirmed = jest.fn(async (_value: AuthorNoteResponse, _scope: OutboxScope, _isCurrent: () => boolean) => undefined);
  const clearNotes = jest.fn();
  const coordinator = new OutboxCoordinator({ session, storage: async () => storage,
    getBootstrap: (generation) => generation === bootstrapGeneration ? currentBootstrap : undefined,
    setBootstrap: (value, generation) => { currentBootstrap = value; bootstrapGeneration = generation; },
    clearBootstrap: (generation) => { if (bootstrapGeneration === generation) currentBootstrap = undefined; },
    confirmed, clearNotes, uuid: () => operationId(++next), now: Date.now,
    ...(listDurable ? { voice: { listDurable, readRange: async () => { throw new Error('unused native range'); }, remove: async () => undefined, purgeScope: async () => undefined } } : {}) });
  await coordinator.scopeChanged();
  const fixture = { database, adapter, coordinator, session, confirmed, clearNotes, post, readBootstrap, transport,
    storage: () => storage,
    replaceStorage: () => { storage = new SqliteOutboxStorage(async () => adapter, iso); },
    setBootstrap: (value: Bootstrap) => { currentBootstrap = value; bootstrapGeneration = session.snapshot().generation; },
  };
  fixtures.push(fixture);
  return fixture;
}
async function tick(ms = 0) { await jest.advanceTimersByTimeAsync(ms); }
beforeEach(() => { jest.useFakeTimers(); jest.setSystemTime(start); });
afterEach(() => {
  for (const fixture of fixtures.splice(0)) {
    fixture.coordinator.setEnvironment(false, false); fixture.database.close();
  }
  jest.clearAllTimers(); jest.useRealTimers();
});

test('keeps an offline deposit durable without sending, and never presents a failed local write as queued', async () => {
  const f = await setup();
  await f.coordinator.enqueueNote('Private queued note', operationId());
  expect(f.coordinator.snapshot()).toMatchObject({ failure: null, pendingNotes: [{ operationId: operationId(), state: 'PENDING' }] });
  expect(f.transport).not.toHaveBeenCalled();
  jest.spyOn(f.storage(), 'enqueue').mockRejectedValueOnce(new OutboxStorageError('STORAGE_FULL'));
  await expect(f.coordinator.enqueueNote('Not saved', operationId(2))).rejects.toMatchObject({ code: 'LOCAL_STORAGE_UNAVAILABLE' });
  expect(await f.storage().list(accountId, coupleId)).toHaveLength(1);
  expect(f.coordinator.snapshot().pendingNotes).toHaveLength(1);
});

test('a committed deposit remains successful when subsequent SQLite reads fail', async () => {
  const f = await setup();
  await f.coordinator.enqueueNote('First durable note', operationId());
  const list = jest.spyOn(f.storage(), 'list').mockRejectedValue(new OutboxStorageError('STORAGE_UNAVAILABLE'));
  await expect(f.coordinator.enqueueNote('Second durable note', operationId(2))).resolves.toBeUndefined();
  expect(list).not.toHaveBeenCalled();
  expect(f.database.prepare('SELECT operationId, content, state FROM outbox ORDER BY localOrder').all()).toEqual([
    { operationId: operationId(), content: 'First durable note', state: 'PENDING' },
    { operationId: operationId(2), content: 'Second durable note', state: 'PENDING' },
  ]);
  expect(f.coordinator.snapshot()).toMatchObject({ ready: true, pendingNotes: [
    { operationId: operationId(), content: 'First durable note' }, { operationId: operationId(2), content: 'Second durable note' },
  ] });
  // Retrying the accepted local operation neither duplicates its row nor its card.
  await expect(f.coordinator.enqueueNote('Second durable note', operationId(2))).resolves.toBeUndefined();
  expect(f.coordinator.snapshot().pendingNotes).toHaveLength(2);
  expect(f.database.prepare('SELECT COUNT(*) AS count FROM outbox').get()).toEqual({ count: 2 });
  list.mockRestore();
  f.coordinator.setEnvironment(true, true); await tick();
  expect(f.post.mock.calls.map(([, options]) => options.key)).toEqual([operationId(), operationId(2)]);
});

test('polling identical bootstrap only persists once, while a new version writes again', async () => {
  const f = await setup();
  const save = jest.spyOn(f.storage(), 'saveBootstrap');
  const list = jest.spyOn(f.storage(), 'list');
  const generation = f.session.snapshot().generation;
  await f.coordinator.acceptBootstrap(bootstrap(), generation);
  expect(save).toHaveBeenCalledTimes(1);
  const reads = list.mock.calls.length;
  await f.coordinator.acceptBootstrap({ ...bootstrap(), serverNow: new Date(start + 2_000).toISOString() }, generation);
  await f.coordinator.acceptBootstrap({ ...bootstrap(), serverNow: new Date(start + 4_000).toISOString() }, generation);
  expect(save).toHaveBeenCalledTimes(1);
  expect(list).toHaveBeenCalledTimes(reads);
  await f.coordinator.acceptBootstrap({ ...bootstrap(), version: 2 }, generation);
  expect(save).toHaveBeenCalledTimes(2);
  expect((await f.storage().loadBootstrap(accountId))?.version).toBe(2);
});

test('failed persistence is retried and purging cannot leave the identical bootstrap marked persisted', async () => {
  const f = await setup();
  const save = jest.spyOn(f.storage(), 'saveBootstrap').mockRejectedValueOnce(new OutboxStorageError('STORAGE_FULL'));
  const generation = f.session.snapshot().generation;
  await f.coordinator.acceptBootstrap(bootstrap(), generation);
  expect(await f.storage().loadBootstrap(accountId)).toBeNull();
  await f.coordinator.acceptBootstrap(bootstrap(), generation);
  expect(save).toHaveBeenCalledTimes(2);
  expect(await f.storage().loadBootstrap(accountId)).not.toBeNull();
  await f.coordinator.purgeAccount(accountId);
  expect(await f.storage().loadBootstrap(accountId)).toBeNull();
  f.coordinator.resume();
  await f.coordinator.acceptBootstrap(bootstrap(), generation);
  expect(save).toHaveBeenCalledTimes(3);
  expect(await f.storage().loadBootstrap(accountId)).not.toBeNull();
});

test('a new session revalidates encrypted bootstrap even for the same account and business version', async () => {
  const f = await setup();
  const save = jest.spyOn(f.storage(), 'saveBootstrap');
  await f.coordinator.acceptBootstrap(bootstrap(), f.session.snapshot().generation);
  await f.session.forget();
  await f.storage().clearBootstrap(accountId);
  await f.session.accept(tokens(), f.session.snapshot().generation, accountId);
  await f.coordinator.acceptBootstrap(bootstrap(), f.session.snapshot().generation);
  expect(save).toHaveBeenCalledTimes(2);
  expect(await f.storage().loadBootstrap(accountId)).not.toBeNull();
});

test.each(['COUPLE_ACCESS_REVOKED', 'COUPLE_NOT_READY'] as const)('normal bootstrap polling %s clears private state even with no queued note', async (code) => {
  const f = await setup();
  const generation = f.session.snapshot().generation;
  await f.coordinator.acceptBootstrap(bootstrap(), generation);
  const scope = f.coordinator.scope(); const revision = f.coordinator.revision();
  expect(await f.storage().list(accountId)).toEqual([]);
  await f.coordinator.handleBootstrapFailure(new ApiFailure(code, 403), generation, scope, revision);
  expect(f.coordinator.scope()).toBeNull();
  expect(f.coordinator.snapshot()).toMatchObject({ ready: false, pendingNotes: [] });
  expect(f.clearNotes).toHaveBeenCalledTimes(1);
  expect(await f.storage().loadBootstrap(accountId)).toBeNull();
  await expect(f.coordinator.enqueueNote('Must not enqueue', operationId())).rejects.toMatchObject({ code: 'STALE_SESSION' });
});

test('a late polling refusal cannot clear a newer couple in the same authenticated generation', async () => {
  const f = await setup(); const generation = f.session.snapshot().generation;
  await f.coordinator.acceptBootstrap(bootstrap(), generation);
  const oldScope = f.coordinator.scope(); const oldRevision = f.coordinator.revision();
  await f.coordinator.acceptBootstrap({ ...bootstrap(accountId, otherCouple), version: 2 }, generation);
  await f.coordinator.enqueueNote('New couple private note', operationId(2));
  f.clearNotes.mockClear();
  await f.coordinator.handleBootstrapFailure(new ApiFailure('COUPLE_ACCESS_REVOKED', 403), generation, oldScope, oldRevision);
  expect(f.clearNotes).not.toHaveBeenCalled();
  expect(f.coordinator.scope()).toMatchObject({ accountId, coupleId: otherCouple, generation });
  expect((await f.storage().loadBootstrap(accountId))?.couple?.id).toBe(otherCouple);
  expect(await f.storage().list(accountId, otherCouple)).toMatchObject([{ operationId: operationId(2), content: 'New couple private note' }]);
});

test('retries a lost acknowledgement with the exact same UUID and payload after backoff', async () => {
  const f = await setup();
  f.post.mockRejectedValueOnce(new ApiFailure('NETWORK_UNAVAILABLE'));
  await f.coordinator.enqueueNote('Private queued note', operationId());
  f.coordinator.setEnvironment(true, true); await tick();
  expect(f.post).toHaveBeenCalledTimes(1);
  expect(f.coordinator.snapshot().failure).toBeNull();
  await tick(4_999); expect(f.post).toHaveBeenCalledTimes(1);
  await tick(1); expect(f.post).toHaveBeenCalledTimes(2);
  expect(f.post.mock.calls.map(([, options]) => ({ key: options.key, body: options.body }))).toEqual([
    { key: operationId(), body: { content: 'Private queued note' } }, { key: operationId(), body: { content: 'Private queued note' } },
  ]);
  expect((await f.storage().list(accountId))[0]).toMatchObject({ operationId: operationId(), state: 'ACKNOWLEDGED', content: null });
  expect(f.coordinator.snapshot().pendingNotes).toEqual([]);
});

test('a server card arriving before a lost HTTP ack finalizes the queued operation without resurrection', async () => {
  const f = await setup(); const response = deferred<unknown>();
  f.post.mockReturnValueOnce(response.promise);
  await f.coordinator.enqueueNote('Private queued note', operationId());
  f.coordinator.setEnvironment(true, true); await tick();
  expect(f.post).toHaveBeenCalledTimes(1);
  await f.coordinator.reconcileCards([result().note], f.coordinator.scope()!);
  expect(f.coordinator.snapshot().pendingNotes).toEqual([]);
  response.reject(new ApiFailure('NETWORK_UNAVAILABLE')); await tick(); await tick(60_000);
  expect(f.post).toHaveBeenCalledTimes(1);
  expect((await f.storage().list(accountId))[0]).toMatchObject({ state: 'ACKNOWLEDGED', content: null });
});

test('a process restarted during SENDING reuses its persisted operation identity', async () => {
  const f = await setup();
  await f.coordinator.enqueueNote('Private queued note', operationId());
  await f.storage().markSending(operationId());
  f.replaceStorage(); await f.coordinator.scopeChanged();
  expect((await f.storage().list(accountId))[0]).toMatchObject({ state: 'PENDING', attempts: 1 });
  f.coordinator.setEnvironment(true, true); await tick();
  expect(f.post).toHaveBeenCalledWith(`/couples/${coupleId}/notes`, expect.objectContaining({ key: operationId(), body: { content: 'Private queued note' } }));
  expect((await f.storage().list(accountId))[0]).toMatchObject({ state: 'ACKNOWLEDGED', attempts: 2 });
});

test('account purge and a later login prevent a delayed HTTP success from restoring old data', async () => {
  const f = await setup(); const response = deferred<unknown>();
  f.post.mockReturnValueOnce(response.promise);
  await f.coordinator.enqueueNote('Private queued note', operationId());
  f.coordinator.setEnvironment(true, true); await tick();
  await f.coordinator.purgeAccount(accountId); await f.session.forget();
  await f.session.accept(tokens(), f.session.snapshot().generation, otherAccount);
  f.setBootstrap(bootstrap(otherAccount, otherCouple)); f.coordinator.resume(); await f.coordinator.scopeChanged();
  response.resolve(result()); await tick(); await tick(60_000);
  expect(f.confirmed).not.toHaveBeenCalled();
  expect(await f.storage().list(accountId)).toEqual([]);
  expect(await f.storage().list(otherAccount)).toEqual([]);
  expect(f.coordinator.scope()?.accountId).toBe(otherAccount);
  expect(f.coordinator.snapshot().pendingNotes).toEqual([]);
});

test('a known ended couple purges queued data and ignores a later accepted response from the old scope', async () => {
  const f = await setup(); const response = deferred<unknown>();
  f.post.mockReturnValueOnce(response.promise);
  await f.coordinator.enqueueNote('Private queued note', operationId());
  f.coordinator.setEnvironment(true, true); await tick();
  await f.coordinator.acceptBootstrap({ ...bootstrap(), version: 2, gate: 'INVITATION', couple: null }, f.session.snapshot().generation);
  response.resolve(result()); await tick();
  expect(f.confirmed).not.toHaveBeenCalled();
  expect(await f.storage().list(accountId)).toEqual([]);
  expect(f.coordinator.scope()).toBeNull();
  expect(f.coordinator.snapshot().pendingNotes).toEqual([]);
});

test('temporary failures stay silent and progress from five-second backoff to a sixty-second ceiling', async () => {
  const f = await setup(); const attempts: number[] = [];
  f.post.mockImplementation(async () => { attempts.push(Date.now() - start); throw new ApiFailure('SERVICE_UNAVAILABLE', 503); });
  await f.coordinator.enqueueNote('Private queued note', operationId());
  f.coordinator.setEnvironment(true, true); await tick();
  for (const delay of [5_000, 10_000, 20_000, 40_000, 60_000, 60_000]) await tick(delay);
  expect(attempts).toEqual([0, 5_000, 15_000, 35_000, 75_000, 135_000, 195_000]);
  expect(f.coordinator.snapshot().failure).toBeNull();
  expect(f.coordinator.snapshot().pendingNotes).toHaveLength(1);
  f.coordinator.setEnvironment(true, false); await tick(120_000);
  expect(attempts).toHaveLength(7);
});

test.each(['post', 'bootstrap', 'skewed-clock'] as const)('rate limiting on %s respects the server retry time before resending', async (where) => {
  const f = await setup();
  const serverNow = where === 'skewed-clock' ? start - 86_400_000 : start;
  const failure = new ApiFailure('RATE_LIMITED', 429, new Date(serverNow + 60_000).toISOString(), new Date(serverNow).toISOString());
  if (where === 'bootstrap') f.readBootstrap.mockRejectedValueOnce(failure);
  else f.post.mockRejectedValueOnce(failure);
  await f.coordinator.enqueueNote('Private queued note', operationId());
  f.coordinator.setEnvironment(true, true); await tick();
  await tick(59_999);
  expect(f.readBootstrap).toHaveBeenCalledTimes(1);
  expect(f.post).toHaveBeenCalledTimes(where === 'bootstrap' ? 0 : 1);
  await tick(1); expect(f.post).toHaveBeenCalledTimes(where === 'bootstrap' ? 1 : 2);
  expect(f.coordinator.snapshot().failure).toBeNull();
});

test('a generic permanent HTTP refusal becomes FAILED without endless retries or retained plaintext', async () => {
  const f = await setup();
  f.post.mockRejectedValue(new ApiFailure('REQUEST_FAILED', 403));
  await f.coordinator.enqueueNote('Private queued note', operationId());
  f.coordinator.setEnvironment(true, true); await tick(); await tick(300_000);
  expect(f.post).toHaveBeenCalledTimes(1);
  expect((await f.storage().list(accountId))[0]).toMatchObject({ state: 'FAILED', content: null, lastError: 'REQUEST_FAILED' });
  expect(f.coordinator.snapshot().pendingNotes).toEqual([]);
  expect(f.coordinator.snapshot().failure).toBeTruthy();
});

test('a generic bootstrap refusal suspends without deleting the queued payload, then fresh access resumes it', async () => {
  const f = await setup();
  f.readBootstrap.mockRejectedValue(new ApiFailure('REQUEST_FAILED', 403));
  await f.coordinator.enqueueNote('Private queued note', operationId());
  f.coordinator.setEnvironment(true, true); await tick(); await tick(300_000);
  expect(f.readBootstrap).toHaveBeenCalledTimes(1); expect(f.post).not.toHaveBeenCalled();
  expect((await f.storage().list(accountId))[0]).toMatchObject({ state: 'PENDING', content: 'Private queued note' });
  expect(f.coordinator.snapshot().failure).toBe('Les envois sont suspendus. L’accès à votre espace doit être vérifié.');
  f.readBootstrap.mockResolvedValue(bootstrap());
  await f.coordinator.acceptBootstrap(bootstrap(), f.session.snapshot().generation); await tick();
  expect(f.post).toHaveBeenCalledTimes(1);
  expect(f.coordinator.snapshot().failure).toBeNull();
});

test('an explicit bootstrap couple revocation purges its queue rather than waiting for authentication', async () => {
  const f = await setup();
  f.readBootstrap.mockRejectedValue(new ApiFailure('COUPLE_ACCESS_REVOKED', 403));
  await f.coordinator.enqueueNote('Private queued note', operationId());
  f.coordinator.setEnvironment(true, true); await tick(); await tick(300_000);
  expect(f.readBootstrap).toHaveBeenCalledTimes(1); expect(f.post).not.toHaveBeenCalled();
  expect(await f.storage().list(accountId)).toEqual([]);
  expect(f.coordinator.scope()).toBeNull();
  expect(f.coordinator.snapshot().pendingNotes).toEqual([]);
});

test('logout during the native enqueue transaction waits for purge and never publishes the late committed row', async () => {
  const f = await setup(); const commit = deferred<void>(); const started = deferred<void>();
  const original = f.adapter.execAsync;
  let hold = true;
  jest.spyOn(f.adapter, 'execAsync').mockImplementation(async (sql) => {
    if (sql === 'COMMIT' && hold) { hold = false; started.resolve(); await commit.promise; }
    await original(sql);
  });
  const writing = f.coordinator.enqueueNote('Private queued note', operationId());
  const rejected = expect(writing).rejects.toMatchObject({ code: 'STALE_SESSION' });
  await started.promise;
  const purge = f.coordinator.purgeAccount(accountId);
  expect(f.coordinator.snapshot().pendingNotes).toEqual([]);
  commit.resolve(); await Promise.all([rejected, purge]);
  expect(await f.storage().list(accountId)).toEqual([]);
  expect(f.coordinator.snapshot().pendingNotes).toEqual([]);
  expect(f.transport).not.toHaveBeenCalled();
});

test('the confirmation callback can reject a late cache write after logout while it awaits query cancellation', async () => {
  const f = await setup(); const cancellation = deferred<void>(); const started = deferred<void>();
  const cacheWrites: AuthorNoteResponse[] = [];
  f.confirmed.mockImplementation(async (value, _scope, isCurrent) => {
    started.resolve(); await cancellation.promise;
    if (isCurrent()) cacheWrites.push(value);
    return undefined;
  });
  await f.coordinator.enqueueNote('Private queued note', operationId());
  f.coordinator.setEnvironment(true, true); await tick(); await started.promise;
  const purge = f.coordinator.purgeAccount(accountId);
  cancellation.resolve(); await purge; await tick();
  expect(cacheWrites).toEqual([]);
  expect(await f.storage().list(accountId)).toEqual([]);
  expect(f.coordinator.snapshot().pendingNotes).toEqual([]);
});

test.each(['post', 'bootstrap'] as const)('a delayed %s couple purge cannot publish an old failure into the next account', async (where) => {
  const f = await setup(); const started = deferred<void>(); const release = deferred<void>();
  const failure = new ApiFailure('COUPLE_ACCESS_REVOKED', 403);
  if (where === 'post') f.post.mockRejectedValueOnce(failure);
  else f.readBootstrap.mockRejectedValueOnce(failure);
  const original = f.storage().purgeCouple.bind(f.storage());
  jest.spyOn(f.storage(), 'purgeCouple').mockImplementation(async (account, couple) => {
    started.resolve(); await release.promise; await original(account, couple);
  });
  await f.coordinator.enqueueNote('Private queued note', operationId());
  f.coordinator.setEnvironment(true, true); await tick(); await started.promise;
  await f.session.forget(); await f.session.accept(tokens(), f.session.snapshot().generation, otherAccount);
  f.setBootstrap(bootstrap(otherAccount, otherCouple));
  const changed = f.coordinator.scopeChanged();
  release.resolve(); await changed; await tick();
  expect(f.coordinator.scope()?.accountId).toBe(otherAccount);
  expect(f.coordinator.snapshot().failure).toBeNull();
  expect(f.coordinator.snapshot().pendingNotes).toEqual([]);
  expect(await f.storage().list(accountId)).toEqual([]);
});

test('an unrecoverable refresh waits for a new session generation instead of polling each second', async () => {
  const f = await setup();
  f.readBootstrap.mockRejectedValue(new ApiFailure('REFRESH_ALREADY_ROTATED', 409));
  await f.coordinator.enqueueNote('Private queued note', operationId());
  f.coordinator.setEnvironment(true, true); await tick(); await tick(300_000);
  expect(f.readBootstrap).toHaveBeenCalledTimes(1); expect(f.post).not.toHaveBeenCalled();
  expect((await f.storage().list(accountId))[0].content).toBe('Private queued note');
  await f.session.forget(); await f.session.accept(tokens(), f.session.snapshot().generation, accountId);
  f.setBootstrap(bootstrap()); f.readBootstrap.mockResolvedValue(bootstrap());
  await f.coordinator.scopeChanged(); await tick(1_000);
  expect(f.post).toHaveBeenCalledTimes(1);
});

test('a direct POST access refusal blocks the cached READY couple and purges only that scope', async () => {
  const f = await setup();
  f.post.mockRejectedValueOnce(new ApiFailure('COUPLE_ACCESS_REVOKED', 403));
  await f.coordinator.enqueueNote('Private queued note', operationId());
  f.coordinator.setEnvironment(true, true); await tick();
  expect(await f.storage().list(accountId)).toEqual([]);
  expect(f.coordinator.scope()).toBeNull();
  await expect(f.coordinator.enqueueNote('Cannot queue into the former couple', operationId(2))).rejects.toMatchObject({ code: 'STALE_SESSION' });
  await tick(120_000); expect(f.post).toHaveBeenCalledTimes(1);
});

test('pending notes also wait for native recovery despite a fresh READY response, then resume without another send', async () => {
  const native = jest.fn<Promise<DurableVoice[]>, []>(async () => []);
  const f = await setup(native);
  await f.coordinator.enqueueNote('Private queued note', operationId());
  native.mockRejectedValue(new Error('synthetic unavailable encrypted files'));
  await f.coordinator.scopeChanged();
  f.coordinator.setEnvironment(true, true); await tick(60_000);
  await f.coordinator.acceptBootstrap(bootstrap(), f.session.snapshot().generation); await tick(60_000);
  expect(f.coordinator.snapshot().ready).toBe(false);
  expect(f.post).not.toHaveBeenCalled(); expect(f.readBootstrap).not.toHaveBeenCalled();
  native.mockResolvedValue([]); await f.coordinator.scopeChanged(); await tick();
  expect(f.coordinator.snapshot()).toMatchObject({ ready: true, failure: null, pendingNotes: [] });
  expect(f.post).toHaveBeenCalledTimes(1); expect(f.confirmed).toHaveBeenCalledTimes(1);
  expect((await f.storage().list(accountId))[0].state).toBe('ACKNOWLEDGED');
});

test('an in-flight note ACK is retained while a new recovery failure blocks the next note until recovery succeeds', async () => {
  const native = jest.fn<Promise<DurableVoice[]>, []>(async () => []);
  const f = await setup(native);
  const first = deferred<unknown>();
  f.post.mockReturnValueOnce(first.promise);
  await f.coordinator.enqueueNote('First before recovery failed', operationId());
  await f.coordinator.enqueueNote('Second waits for recovery', operationId(2));
  f.coordinator.setEnvironment(true, true); await tick();
  expect(f.post).toHaveBeenCalledTimes(1);
  expect(f.post.mock.calls[0][1].key).toBe(operationId());

  native.mockRejectedValue(new Error('synthetic native key unavailable during POST'));
  await f.coordinator.scopeChanged();
  expect(f.coordinator.snapshot().ready).toBe(false);
  first.resolve(result(operationId(), 'First before recovery failed'));
  await tick(60_000);
  expect(f.confirmed).toHaveBeenCalledTimes(1);
  expect(f.confirmed.mock.calls[0][0].note.operationId).toBe(operationId());
  expect(f.post).toHaveBeenCalledTimes(1);
  expect((await f.storage().list(accountId)).map(row => ({ operationId: row.operationId, state: row.state }))).toEqual([
    { operationId: operationId(), state: 'ACKNOWLEDGED' },
    { operationId: operationId(2), state: 'PENDING' },
  ]);
  await f.coordinator.acceptBootstrap(bootstrap(), f.session.snapshot().generation); await tick(60_000);
  expect(f.coordinator.snapshot().ready).toBe(false);
  expect(f.post).toHaveBeenCalledTimes(1);

  native.mockResolvedValue([]); await f.coordinator.scopeChanged(); await tick();
  expect(f.post.mock.calls.map(([, options]) => options.key)).toEqual([operationId(), operationId(2)]);
  expect(f.confirmed).toHaveBeenCalledTimes(2);
  expect(f.coordinator.snapshot()).toMatchObject({ ready: true, failure: null, pendingNotes: [] });
  expect((await f.storage().list(accountId)).map(row => row.state)).toEqual(['ACKNOWLEDGED', 'ACKNOWLEDGED']);
});
