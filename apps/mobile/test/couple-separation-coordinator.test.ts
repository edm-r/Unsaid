/// <reference types="node" />
import { DatabaseSync } from 'node:sqlite';
import type { Bootstrap, CoupleSeparationResponse, RefreshResponse } from '@unsaid/contracts';
import { ApiFailure, type RequestOptions, type Transport } from '../src/api/client';
import { PendingCoupleSeparations } from '../src/auth/pending-couple-separations';
import { SessionStore } from '../src/auth/session-store';
import { OutboxCoordinator } from '../src/features/outbox/coordinator';
import { SqliteOutboxStorage, type OutboxDatabase } from '../src/features/outbox/storage';

const account = '11111111-1111-4111-8111-111111111111';
const partner = '22222222-2222-4222-8222-222222222222';
const couple = '33333333-3333-4333-8333-333333333333';
const newCouple = '44444444-4444-4444-8444-444444444444';
const operation = (n: number) => `55555555-5555-4555-8555-${String(n).padStart(12, '0')}`;
const now = '2026-11-25T23:00:00.000Z';
const linked = (id = couple, version = 1): Bootstrap => ({ self: { id: account, email: 'test@example.com' }, gate: 'READY', serverNow: now,
  version, invitation: null, couple: { id, status: 'ACTIVE', partner: { id: partner }, givenNickname: { value: 'Soleil', version: 1 }, receivedNickname: { value: 'Lune' } } });
const ended = (): Bootstrap => ({ self: linked().self, gate: 'INVITATION', serverNow: now, version: 2, couple: null,
  invitation: { code: 'NEW123' }, separation: { coupleId: couple, endedAt: now } });
const response = (state: 'LINKED' | 'ENDED', bootstrap = state === 'ENDED' ? ended() : linked()): CoupleSeparationResponse => ({ coupleId: couple, serverNow: now,
  separation: state === 'ENDED' ? { state, consentVersion: 1, endedAt: now } : { state, consentVersion: 1 }, bootstrap });
const tokens = (): RefreshResponse => ({ accessToken: 'A'.repeat(43), refreshToken: 'R'.repeat(43), serverNow: now,
  accessExpiresAt: new Date(Date.now() + 3_600_000).toISOString(), refreshExpiresAt: new Date(Date.now() + 86_400_000).toISOString() });
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(yes => { resolve = yes; }); return { promise, resolve }; }
const resources: { database: DatabaseSync; coordinators: OutboxCoordinator[] }[] = [];
async function fixture() {
  const database = new DatabaseSync(':memory:');
  const adapter: OutboxDatabase = {
    execAsync: async sql => { database.exec(sql); }, runAsync: async (sql, ...args) => database.prepare(sql).run(...args),
    getFirstAsync: async <T,>(sql: string, ...args: (string | number | null)[]) => (database.prepare(sql).get(...args) as T | undefined) ?? null,
    getAllAsync: async <T,>(sql: string, ...args: (string | number | null)[]) => database.prepare(sql).all(...args) as T[], closeAsync: async () => undefined,
  };
  const storage = new SqliteOutboxStorage(async () => adapter, () => now);
  let metadata: string | null = null; let vault: string | null = null; let sequence = 10;
  const metadataStorage = { get: jest.fn(async () => metadata), set: jest.fn(async (value: string) => { metadata = value; }), remove: jest.fn(async () => { metadata = null; }) };
  const journal = new PendingCoupleSeparations(metadataStorage, () => operation(++sequence));
  const request = jest.fn(async (_path: string, _options: RequestOptions = {}): Promise<unknown> => response('ENDED'));
  const session = new SessionStore(request as Transport, { get: async () => vault, set: async value => { vault = value; }, remove: async () => { vault = null; } }, () => operation(++sequence), Date.now);
  await session.accept(tokens(), 0, account);
  let bootstrap: Bootstrap | undefined = linked();
  const getStorage = jest.fn(async () => storage);
  const purgeVoice = jest.fn(async () => undefined);
  const clearNotes = jest.fn(); const coordinators: OutboxCoordinator[] = [];
  const create = () => {
    const coordinator = new OutboxCoordinator({ session, separations: journal, storage: getStorage, uuid: () => operation(++sequence),
      getBootstrap: generation => generation === session.snapshot().generation ? bootstrap : undefined,
      setBootstrap: value => { bootstrap = value; }, clearBootstrap: () => { bootstrap = undefined; }, clearNotes,
      confirmed: async () => undefined,
      voice: { readRange: async () => { throw new Error('not used'); }, remove: async () => undefined, purgeScope: purgeVoice },
    });
    coordinators.push(coordinator); coordinator.setEnvironment(true, false); return coordinator;
  };
  const coordinator = create();
  await coordinator.acceptBootstrap(linked(), 0); await coordinator.scopeChanged();
  await storage.enqueue({ accountId: account, coupleId: couple, operationId: operation(1), content: 'old private pending note', createdAt: now });
  resources.push({ database, coordinators });
  return { database, storage, journal, metadataStorage, request, session, coordinator, create, getStorage, purgeVoice, clearNotes,
    bootstrap: () => bootstrap, setBootstrap: (value: Bootstrap) => { bootstrap = value; }, metadata: () => metadata, vault: () => vault };
}
afterEach(() => { for (const f of resources.splice(0)) { for (const c of f.coordinators) c.setEnvironment(false, false); f.database.close(); } });

it('persists explicit consent before one POST, blocks the old scope immediately and purges only after END without logout', async () => {
  const f = await fixture(); const accepted = deferred<unknown>();
  f.request.mockImplementation(async (_path, options = {}) => {
    expect(options.method).toBe('POST'); expect(options.body).toEqual({ consentVersion: 1, confirmSeparation: true });
    expect((await f.journal.list())[0]).toMatchObject({ kind: 'CONFIRMATION', operationId: options.key });
    return accepted.promise;
  });
  const first = f.coordinator.confirmCoupleSeparation(couple, 0); const same = f.coordinator.confirmCoupleSeparation(couple, 0);
  expect(first).toBe(same); expect(f.coordinator.scope()).toBeNull();
  expect(await f.storage.list(account)).toHaveLength(1);
  accepted.resolve(response('ENDED'));
  await expect(first).resolves.toMatchObject({ separation: { state: 'ENDED' } });
  expect(f.request).toHaveBeenCalledTimes(1); expect(await f.storage.list(account)).toEqual([]);
  expect(f.purgeVoice).toHaveBeenCalledWith({ accountId: account, coupleId: couple });
  expect(await f.journal.list()).toEqual([]); expect(f.session.snapshot()).toMatchObject({ status: 'signedIn', accountId: account }); expect(f.vault()).not.toBeNull();
});

it('refuses an offline consent before writing its journal or touching local pending data', async () => {
  const f = await fixture(); f.coordinator.setEnvironment(false, false);
  await expect(f.coordinator.confirmCoupleSeparation(couple, 0)).rejects.toMatchObject({ code: 'NETWORK_UNAVAILABLE' });
  expect(f.request).not.toHaveBeenCalled(); expect(await f.journal.list()).toEqual([]); expect(await f.storage.list(account)).toHaveLength(1);
});

it('reconciles a lost POST acknowledgement with GET and never posts the consent twice', async () => {
  const f = await fixture(); f.request.mockRejectedValueOnce(new ApiFailure('NETWORK_UNAVAILABLE')).mockResolvedValueOnce(response('ENDED'));
  await expect(f.coordinator.confirmCoupleSeparation(couple, 0)).resolves.toMatchObject({ separation: { state: 'ENDED' } });
  expect(f.request.mock.calls.map(call => call[1]?.method ?? 'GET')).toEqual(['POST', 'GET']);
  expect(await f.storage.list(account)).toEqual([]);
});

it('survives unknown ACK across restart, reconciles with GET only and reuses its UUID on explicit retry', async () => {
  const f = await fixture(); f.request.mockRejectedValue(new ApiFailure('NETWORK_UNAVAILABLE'));
  await expect(f.coordinator.confirmCoupleSeparation(couple, 0)).rejects.toMatchObject({ code: 'NETWORK_UNAVAILABLE' });
  const intent = (await f.journal.list())[0]; const restarted = f.create(); await restarted.restoreCoupleSeparations();
  expect(restarted.allowsCachedCouple(account, couple)).toBe(false); expect(restarted.scope()).toBeNull();
  await expect(restarted.reconcileCoupleSeparations(0)).rejects.toMatchObject({ code: 'NETWORK_UNAVAILABLE' });
  expect(f.request.mock.calls.filter(call => call[1]?.method === 'POST')).toHaveLength(1);
  f.request.mockResolvedValue(response('ENDED'));
  await restarted.confirmCoupleSeparation(couple, 0);
  expect(f.request.mock.calls.filter(call => call[1]?.method === 'POST').map(call => call[1]?.key)).toEqual([intent.kind === 'CONFIRMATION' ? intent.operationId : '', intent.kind === 'CONFIRMATION' ? intent.operationId : '']);
});

it('does not delete pending items when a fresh LINKED read resolves a rejected consent', async () => {
  const f = await fixture(); f.request.mockRejectedValueOnce(new ApiFailure('SERVICE_UNAVAILABLE')).mockResolvedValueOnce(response('LINKED'));
  await expect(f.coordinator.confirmCoupleSeparation(couple, 0)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
  expect(f.coordinator.separationPending(couple)).toBe(false); expect(f.coordinator.scope()?.coupleId).toBe(couple);
  expect(await f.storage.list(account)).toHaveLength(1); expect(f.purgeVoice).not.toHaveBeenCalled();
});

it('retains a durable purge if SQLite deletion fails and completes it on a subsequent authorized read', async () => {
  const f = await fixture(); const purge = jest.spyOn(f.storage, 'purgeCouple').mockRejectedValue(new Error('SQL disk failure'));
  await expect(f.coordinator.confirmCoupleSeparation(couple, 0)).rejects.toMatchObject({ code: 'LOCAL_CLEANUP_UNAVAILABLE' });
  expect(f.bootstrap()?.gate).toBe('INVITATION'); expect(await f.journal.list()).toEqual([{ kind: 'PURGE', accountId: account, coupleId: couple }]);
  const restarted = f.create(); await restarted.restoreCoupleSeparations();
  expect(restarted.allowsCachedCouple(account, couple)).toBe(false); expect(f.session.snapshot().status).toBe('signedIn');
  purge.mockRestore(); await restarted.readCoupleSeparation(couple, 0);
  expect(await f.storage.list(account)).toEqual([]); expect(await f.journal.list()).toEqual([]); expect(restarted.separationPending(couple)).toBe(false);
});

it('retries native voice cleanup even after SQL rows have already disappeared', async () => {
  const f = await fixture(); f.purgeVoice.mockRejectedValue(new Error('native file cleanup failed'));
  await expect(f.coordinator.confirmCoupleSeparation(couple, 0)).rejects.toMatchObject({ code: 'LOCAL_CLEANUP_UNAVAILABLE' });
  expect(await f.storage.list(account)).toEqual([]); expect((await f.journal.list())[0].kind).toBe('PURGE');
  const before = f.purgeVoice.mock.calls.length; f.purgeVoice.mockResolvedValue(undefined);
  await f.coordinator.readCoupleSeparation(couple, 0);
  expect(f.purgeVoice.mock.calls.length).toBeGreaterThan(before); expect(await f.journal.list()).toEqual([]);
});

it('records canonical END before even opening unavailable SQLite and never restores that old READY cache', async () => {
  const f = await fixture(); f.getStorage.mockRejectedValue(new Error('SQL unavailable'));
  await f.coordinator.acceptBootstrap(ended(), 0);
  expect(await f.journal.list()).toEqual([{ kind: 'PURGE', accountId: account, coupleId: couple }]);
  const restarted = f.create(); await restarted.restoreCoupleSeparations(); expect(restarted.allowsCachedCouple(account, couple)).toBe(false);
  expect(f.bootstrap()?.gate).toBe('INVITATION');
});

it('still invalidates and purges the old encrypted bootstrap if the independent END journal write fails', async () => {
  const f = await fixture(); expect((await f.storage.loadBootstrap(account))?.couple?.id).toBe(couple);
  f.metadataStorage.set.mockRejectedValueOnce(new Error('SecureStore write failed'));
  await f.coordinator.acceptBootstrap(ended(), 0);
  expect(f.bootstrap()?.gate).toBe('INVITATION'); expect(await f.storage.loadBootstrap(account)).toBeNull();
  expect(await f.storage.list(account)).toEqual([]);
  const restarted = f.create(); await restarted.restoreCoupleSeparations();
  expect(await f.storage.loadBootstrap(account)).toBeNull(); expect(f.purgeVoice).toHaveBeenCalledWith({ accountId: account, coupleId: couple });
});

it('never submits consent when its technical recovery record cannot be written', async () => {
  const f = await fixture(); f.metadataStorage.set.mockRejectedValueOnce(new Error('native storage full'));
  await expect(f.coordinator.confirmCoupleSeparation(couple, 0)).rejects.toMatchObject({ code: 'LOCAL_CLEANUP_UNAVAILABLE' });
  expect(f.request).not.toHaveBeenCalled(); expect(await f.storage.list(account)).toHaveLength(1);
  f.request.mockResolvedValue(response('LINKED')); await f.coordinator.readCoupleSeparation(couple, 0);
  expect(f.coordinator.separationPending(couple)).toBe(false);
});

it('completes the original confirmation after a failed END journal conversion only when actual cleanup succeeded', async () => {
  const f = await fixture();
  f.request.mockImplementation(async () => { f.metadataStorage.set.mockRejectedValueOnce(new Error('conversion failed')); return response('ENDED'); });
  await expect(f.coordinator.confirmCoupleSeparation(couple, 0)).resolves.toMatchObject({ separation: { state: 'ENDED' } });
  expect(await f.storage.list(account)).toEqual([]); expect(await f.journal.list()).toEqual([]);
  expect(await f.storage.loadBootstrap(account)).toBeNull();
});

it('an old unknown command cannot starve current C2 bootstrap polling or transfer its old queued item', async () => {
  const f = await fixture(); await f.journal.begin(account, couple);
  f.setBootstrap(linked(newCouple, 3)); await f.storage.saveBootstrap(linked(newCouple, 3));
  const restarted = f.create(); await restarted.restoreCoupleSeparations();
  await expect(restarted.reconcileCoupleSeparations(0)).resolves.toBeUndefined(); expect(f.request).not.toHaveBeenCalled();
  await restarted.acceptBootstrap(linked(newCouple, 3), 0);
  expect(restarted.scope()?.coupleId).toBe(newCouple); expect(await f.journal.list()).toEqual([]);
  expect(await f.storage.list(account, couple)).toEqual([]); expect((await f.storage.loadBootstrap(account))?.couple?.id).toBe(newCouple);
});

it('rejects inconsistent readiness before any irreversible local cleanup', async () => {
  const f = await fixture(); const invalid = linked(newCouple, 3);
  invalid.couple = { ...invalid.couple!, status: 'PENDING_NICKNAMES', givenNickname: null, receivedNickname: null };
  f.request.mockResolvedValue(response('ENDED', invalid));
  await expect(f.coordinator.confirmCoupleSeparation(couple, 0)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  expect(await f.storage.list(account)).toHaveLength(1); expect(f.purgeVoice).not.toHaveBeenCalled();
});

it('purges only the old relationship on a direct READY A→B transition and never transfers its queued operations', async () => {
  const f = await fixture();
  await f.storage.enqueue({ accountId: account, coupleId: newCouple, operationId: operation(2), content: 'new cycle pending', createdAt: now });
  await f.coordinator.acceptBootstrap(linked(newCouple, 3), 0);
  expect((await f.storage.list(account)).map(row => [row.coupleId, row.operationId])).toEqual([[newCouple, operation(2)]]);
  expect(f.coordinator.scope()?.coupleId).toBe(newCouple); expect(f.coordinator.allowsCachedCouple(account, couple)).toBe(false);
  expect(await f.journal.list()).toEqual([]); expect(f.purgeVoice).not.toHaveBeenCalledWith({ accountId: account, coupleId: newCouple });
});

it('ignores an old response after the session generation changes', async () => {
  const f = await fixture(); const deferredResponse = deferred<unknown>(); f.request.mockImplementation(() => deferredResponse.promise);
  const pending = f.coordinator.confirmCoupleSeparation(couple, 0);
  while (!f.request.mock.calls.length) await Promise.resolve();
  await f.session.forget(); await f.session.accept(tokens(), 1, partner);
  deferredResponse.resolve(response('ENDED'));
  await expect(pending).rejects.toMatchObject({ code: 'STALE_SESSION' });
  expect(await f.storage.list(account)).toHaveLength(1); expect(f.bootstrap()?.couple?.id).toBe(couple);
});

it('rejects malformed or foreign-couple deletion responses without purging local content', async () => {
  const f = await fixture(); f.request.mockResolvedValue({ ...response('ENDED'), coupleId: newCouple });
  await expect(f.coordinator.confirmCoupleSeparation(couple, 0)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  expect(await f.storage.list(account)).toHaveLength(1); expect(f.purgeVoice).not.toHaveBeenCalled();
});

it('does not interpret a still-linked PENDING_NICKNAMES bootstrap as a separation', async () => {
  const f = await fixture(); const pending: Bootstrap = { ...linked(), gate: 'NICKNAME_REQUIRED', couple: { ...linked().couple!, status: 'PENDING_NICKNAMES', givenNickname: null, receivedNickname: null } };
  f.setBootstrap(pending); await f.coordinator.acceptBootstrap(pending, 0);
  expect(await f.journal.list()).toEqual([]); expect(f.coordinator.allowsCachedCouple(account, couple)).toBe(true); expect(await f.storage.list(account)).toHaveLength(1);
});
