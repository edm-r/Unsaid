/// <reference types="node" />
import { useQueryClient, type QueryClient, type Query } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { Bootstrap, RefreshResponse } from '@unsaid/contracts';
import * as SecureStore from 'expo-secure-store';
import { DatabaseSync } from 'node:sqlite';
import { AppState } from 'react-native';
import { useEffect } from 'react';
import { ApiFailure, type RequestOptions } from '../src/api/client';
import { AppProvider, useAuth, useBootstrap } from '../src/auth/provider';
import { ACCOUNT_PURGES_KEY } from '../src/auth/pending-account-purges';
import { COUPLE_SEPARATIONS_KEY } from '../src/auth/pending-couple-separations';
import { applyNote, noteCards, notesKey, type NotesData } from '../src/features/notes/data';
import { useOutbox } from '../src/features/outbox/provider';
import { SqliteOutboxStorage, type OutboxDatabase } from '../src/features/outbox/storage';
import { author, bootstrap, coupleId, now, operationId, otherCouple } from './notes-fixtures';
jest.mock('../src/features/discussions/voice-native', () => ({ readVoiceRangeAsync: jest.fn(), removeVoiceAsync: jest.fn(async () => undefined), purgeVoiceScopeAsync: jest.fn(async () => undefined) }));

// Real provider, session, coordinator and SQL. Only the native I/O boundaries
// (Keychain, reachability, HTTP) are controlled. This does not prove SQLCipher.
const mockTransport = jest.fn();
let mockStorage: SqliteOutboxStorage;
let mockReachable = false;
const mockNetworkListeners = new Set<(state: { isConnected: boolean; isInternetReachable: boolean }) => void>();
jest.mock('../src/api/client', () => ({ ...jest.requireActual('../src/api/client'), createTransport: () => (...args: unknown[]) => mockTransport(...args) }));
jest.mock('../src/features/outbox/storage-native', () => ({ getOutboxStorage: async () => mockStorage }));
jest.mock('@react-native-community/netinfo', () => ({
  configure: jest.fn(),
  addEventListener: (listener: (state: { isConnected: boolean; isInternetReachable: boolean }) => void) => {
    mockNetworkListeners.add(listener); listener({ isConnected: mockReachable, isInternetReachable: mockReachable });
    return () => mockNetworkListeners.delete(listener);
  },
  fetch: async () => ({ isConnected: mockReachable, isInternetReachable: mockReachable }),
  refresh: async () => ({ isConnected: mockReachable, isInternetReachable: mockReachable }),
}));
const otherAccount = '22222222-2222-4222-8222-222222222222';
const otherOperation = '55555555-5555-4555-8555-222222222222';
const alternate: Bootstrap = { ...bootstrap, self: { id: otherAccount, email: 'second@example.test' }, couple: { ...bootstrap.couple!, id: otherCouple } };
const values = new Map<string, string>();
let database: DatabaseSync;
let account = bootstrap.self.id;
let refreshRevoked = false;
let client: QueryClient;
let auth: ReturnType<typeof useAuth>;
let view: Awaited<ReturnType<typeof mount>> | undefined;
// Session replacement removes queries while their observers detach. Retain all
// query objects so this test also disposes the orphaned five-minute GC timers.
const observedQueries = new Set<Query>();
const originalAppState = Object.getOwnPropertyDescriptor(AppState, 'currentState');
const tokens = (): RefreshResponse => ({ accessToken: 'A'.repeat(43), refreshToken: 'R'.repeat(43),
  serverNow: new Date().toISOString(), accessExpiresAt: new Date(Date.now() + 300_000).toISOString(), refreshExpiresAt: new Date(Date.now() + 86400_000).toISOString() });
async function network(reachable: boolean) {
  await act(async () => {
    mockReachable = reachable;
    for (const listener of mockNetworkListeners) listener({ isConnected: reachable, isInternetReachable: reachable });
  });
}
async function mount() {
  return renderHook(() => {
    const currentClient = useQueryClient(); const currentAuth = useAuth();
    useEffect(() => { client = currentClient; auth = currentAuth; }, [currentClient, currentAuth]);
    useEffect(() => {
      currentClient.setQueryDefaults(['bootstrap'], { gcTime: 0 });
      for (const query of currentClient.getQueryCache().getAll()) observedQueries.add(query);
      return currentClient.getQueryCache().subscribe(event => { if (event.type === 'added') observedQueries.add(event.query); });
    }, [currentClient]);
    const query = useBootstrap();
    const outbox = useOutbox();
    return { auth: currentAuth, bootstrap: query.data, outbox };
  }, { wrapper: AppProvider });
}
const deposits = () => mockTransport.mock.calls.filter(([path, options]) => path.endsWith('/notes') && options?.method === 'POST');
beforeEach(async () => {
  mockReachable = false; mockNetworkListeners.clear(); account = bootstrap.self.id; refreshRevoked = false;
  Object.defineProperty(AppState, 'currentState', { configurable: true, writable: true, value: 'active' });
  database = new DatabaseSync(':memory:');
  const adapter: OutboxDatabase = {
    execAsync: async (sql) => { database.exec(sql); },
    runAsync: async (sql, ...args) => database.prepare(sql).run(...args),
    getFirstAsync: async <T,>(sql: string, ...args: (string | number | null)[]) => (database.prepare(sql).get(...args) as T | undefined) ?? null,
    getAllAsync: async <T,>(sql: string, ...args: (string | number | null)[]) => database.prepare(sql).all(...args) as T[],
    closeAsync: async () => undefined,
  };
  const previousProcess = new SqliteOutboxStorage(async () => adapter);
  await previousProcess.saveBootstrap(bootstrap);
  await previousProcess.saveBootstrap(alternate);
  await previousProcess.enqueue({ operationId, accountId: bootstrap.self.id, coupleId, content: 'Note durable du premier compte', createdAt: now });
  await previousProcess.markSending(operationId);
  await previousProcess.enqueue({ operationId: otherOperation, accountId: otherAccount, coupleId: otherCouple, content: 'Note du second compte', createdAt: now });
  // A new storage instance opens the persisted schema and recovers SENDING.
  mockStorage = new SqliteOutboxStorage(async () => adapter);
  values.clear(); values.set('unsaid.v3.session', JSON.stringify({ refreshToken: 'R'.repeat(43), accountId: bootstrap.self.id }));
  jest.spyOn(SecureStore, 'getItemAsync').mockImplementation(async (key) => values.get(key) ?? null);
  jest.spyOn(SecureStore, 'setItemAsync').mockImplementation(async (key, value) => { values.set(key, value); });
  jest.spyOn(SecureStore, 'deleteItemAsync').mockImplementation(async (key) => { values.delete(key); });
  mockTransport.mockReset().mockImplementation(async (path: string, options: RequestOptions = {}) => {
    if (!mockReachable) throw new ApiFailure('NETWORK_UNAVAILABLE');
    if (path === '/auth/session/refresh') {
      if (refreshRevoked) throw new ApiFailure('SESSION_REVOKED', 401);
      return tokens();
    }
    if (path === '/me/bootstrap') return account === bootstrap.self.id ? bootstrap : alternate;
    if (path === `/couples/${coupleId}/notes` && options.method === 'POST') {
      const content = (options.body as { content: string }).content;
      return { ...author(content), note: { ...author(content).note, operationId: options.key } };
    }
    if (path === `/couples/${otherCouple}/notes` && options.method === 'POST') {
      const content = (options.body as { content: string }).content;
      return { ...author(content), coupleId: otherCouple, note: { ...author(content).note, operationId: options.key } };
    }
    throw new Error('Unexpected test transport path');
  });
});
afterEach(async () => {
  await network(false);
  await view?.unmount(); view = undefined;
  if (auth) {
    auth.outbox.setEnvironment(false, false);
    await auth.session.forget();
    await auth.outbox.scopeChanged();
  }
  client?.clear(); database.close(); jest.restoreAllMocks();
  for (const query of observedQueries) query.destroy();
  observedQueries.clear();
  if (originalAppState) Object.defineProperty(AppState, 'currentState', originalAppState);
});

test('offline restart restores only the known READY account and its durable note, then auto-drains once API reachability returns', async () => {
  view = await mount();
  await waitFor(() => expect(view!.result.current.outbox.pendingNotes).toHaveLength(1));
  expect(view.result.current.auth.initialReady).toBe(true);
  expect(view.result.current.auth.snapshot).toMatchObject({ status: 'signedIn', accountId: bootstrap.self.id });
  expect(view.result.current.bootstrap?.gate).toBe('READY');
  expect(view.result.current.outbox.pendingNotes[0]).toMatchObject({ operationId, content: 'Note durable du premier compte', state: 'PENDING' });
  expect(view.result.current.outbox.online).toBe(false);
  expect(deposits()).toEqual([]);

  await network(true);
  await waitFor(() => expect(view!.result.current.outbox.pendingNotes).toHaveLength(0));
  expect(deposits()).toHaveLength(1);
  expect(deposits()[0]).toEqual([`/couples/${coupleId}/notes`, expect.objectContaining({ method: 'POST', key: operationId, body: { content: 'Note durable du premier compte' } })]);
  expect((await mockStorage.list(bootstrap.self.id))[0]).toMatchObject({ state: 'ACKNOWLEDGED', content: null, operationId });
  expect((await mockStorage.list(otherAccount))[0]).toMatchObject({ state: 'PENDING', content: 'Note du second compte' });
  expect(noteCards(client.getQueryData<NotesData>(notesKey(auth.snapshot.generation, coupleId)))).toEqual([expect.objectContaining({ ownership: 'AUTHOR', operationId })]);
  const paths = mockTransport.mock.calls.map(([path]) => path);
  expect(paths.indexOf('/me/bootstrap')).toBeLessThan(paths.indexOf(`/couples/${coupleId}/notes`));
});

test('an uncertain separation prevents offline READY before any cache read and reconnect only performs GET reconciliation', async () => {
  values.set(COUPLE_SEPARATIONS_KEY, JSON.stringify([{ kind: 'CONFIRMATION', accountId: bootstrap.self.id, coupleId, operationId }]));
  const original = mockTransport.getMockImplementation()!;
  mockTransport.mockImplementation(async (path: string, options: RequestOptions = {}) => {
    if (path === `/couples/${coupleId}/separation` && mockReachable) return { coupleId, serverNow: now, separation: { state: 'LINKED', consentVersion: 1 }, bootstrap };
    return original(path, options);
  });
  view = await mount();
  await waitFor(() => expect(view!.result.current.auth.initialReady).toBe(true));
  expect(view.result.current.bootstrap).toBeUndefined(); expect(view.result.current.outbox.ready).toBe(false);
  expect(view.result.current.auth.snapshot).toMatchObject({ status: 'signedIn', accountId: bootstrap.self.id });
  expect(await mockStorage.list(bootstrap.self.id)).toHaveLength(1); expect(deposits()).toEqual([]);
  await network(true);
  await waitFor(() => expect(view!.result.current.bootstrap?.couple?.id).toBe(coupleId));
  expect(mockTransport.mock.calls.filter(([path]) => path.endsWith('/separation'))).toEqual([
    [`/couples/${coupleId}/separation`, expect.not.objectContaining({ method: 'POST' })],
  ]);
  expect(values.has(COUPLE_SEPARATIONS_KEY)).toBe(false);
});

test('a known canonical END retries local SQL and voice deletion while offline and retains both account sessions', async () => {
  values.set(COUPLE_SEPARATIONS_KEY, JSON.stringify([{ kind: 'PURGE', accountId: bootstrap.self.id, coupleId }]));
  view = await mount();
  await waitFor(() => expect(view!.result.current.auth.initialReady).toBe(true));
  expect(view.result.current.auth.snapshot).toMatchObject({ status: 'signedIn', accountId: bootstrap.self.id });
  expect(view.result.current.bootstrap).toBeUndefined(); expect(await mockStorage.list(bootstrap.self.id)).toEqual([]);
  expect((await mockStorage.list(otherAccount))[0]).toMatchObject({ operationId: otherOperation, state: 'PENDING' });
  expect(values.has(COUPLE_SEPARATIONS_KEY)).toBe(false); expect(deposits()).toEqual([]);
  expect(mockTransport.mock.calls.some(([path]) => path === '/auth/session/revoke')).toBe(false);
});

test('corrupt separation recovery metadata fails closed before restoring an old encrypted READY cache', async () => {
  values.set(COUPLE_SEPARATIONS_KEY, JSON.stringify([{ kind: 'PURGE', accountId: bootstrap.self.id, coupleId, forbiddenContent: 'synthetic' }]));
  const cached = jest.spyOn(mockStorage, 'loadBootstrap');
  view = await mount();
  await waitFor(() => expect(view!.result.current.auth.initialReady).toBe(true));
  expect(view.result.current.auth.initialError?.code).toBe('LOCAL_CLEANUP_UNAVAILABLE');
  expect(cached).not.toHaveBeenCalled(); expect(view.result.current.bootstrap).toBeUndefined(); expect(deposits()).toEqual([]);
  expect(values.has(COUPLE_SEPARATIONS_KEY)).toBe(true);
});

test('an unfinished discard for another account purges only that account before offline READY, without revoking the restored account', async () => {
  values.set(ACCOUNT_PURGES_KEY, JSON.stringify([{ operationId, accountId: bootstrap.self.id }]));
  values.set('unsaid.v3.session', JSON.stringify({ refreshToken: 'R'.repeat(43), accountId: otherAccount }));
  account = otherAccount;
  view = await mount();
  await waitFor(() => expect(view!.result.current.outbox.pendingNotes).toHaveLength(1));
  expect(view.result.current.auth.snapshot).toMatchObject({ status: 'signedIn', accountId: otherAccount });
  expect(view.result.current.auth.pendingAccountPurge).toBe(false);
  expect(await mockStorage.list(bootstrap.self.id)).toEqual([]);
  expect((await mockStorage.list(otherAccount))[0]).toMatchObject({ operationId: otherOperation, state: 'PENDING' });
  expect(mockTransport.mock.calls.some(([path]) => path === '/auth/session/revoke')).toBe(false);
  expect(values.has(ACCOUNT_PURGES_KEY)).toBe(false);
  await network(true);
  await waitFor(() => expect(deposits()).toHaveLength(1));
  expect(deposits()[0][1]).toMatchObject({ key: otherOperation });
});

test('startup keeps a failed persistent discard closed despite fresh reachability until explicit retry completes cleanup', async () => {
  values.set(ACCOUNT_PURGES_KEY, JSON.stringify([{ operationId, accountId: bootstrap.self.id }]));
  const purge = jest.spyOn(mockStorage, 'purgeAccount').mockRejectedValue(new Error('SQLITE_FULL'));
  view = await mount();
  await waitFor(() => expect(view!.result.current.auth.initialReady).toBe(true));
  expect(view.result.current.auth.pendingAccountPurge).toBe(true);
  expect(view.result.current.auth.initialError?.code).toBe('LOCAL_CLEANUP_UNAVAILABLE');
  expect(view.result.current.bootstrap).toBeUndefined();
  await network(true);
  expect(deposits()).toEqual([]);
  expect(mockTransport).not.toHaveBeenCalled();
  purge.mockRestore();
  const original = mockTransport.getMockImplementation()!;
  mockTransport.mockImplementation((path: string, options: RequestOptions = {}) => path === '/auth/session/revoke' ? Promise.resolve(undefined) : original(path, options));
  await act(async () => auth.retryInitialization());
  await waitFor(() => expect(auth.initialReady && !auth.pendingAccountPurge).toBe(true));
  expect(auth.snapshot.status).toBe('signedOut');
  expect(await mockStorage.list(bootstrap.self.id)).toEqual([]);
  expect(deposits()).toEqual([]);
});

test.each([['same', bootstrap.self.id], ['other', otherAccount]])('session expiry keeps the queue scoped when reauthenticating the %s account', async (_label, nextAccount) => {
  view = await mount();
  await waitFor(() => expect(view!.result.current.outbox.pendingNotes).toHaveLength(1));
  refreshRevoked = true;
  await network(true);
  await waitFor(() => expect(view!.result.current.auth.snapshot.status).toBe('signedOut'));
  expect(view.result.current.outbox.pendingNotes).toEqual([]);
  expect(deposits()).toEqual([]);
  expect((await mockStorage.list(bootstrap.self.id))[0]).toMatchObject({ state: 'PENDING', content: 'Note durable du premier compte' });
  account = nextAccount; refreshRevoked = false;
  await act(async () => auth.session.accept(tokens(), auth.session.snapshot().generation, nextAccount));
  await waitFor(() => expect(deposits()).toHaveLength(1), { timeout: 4000 });
  await waitFor(() => expect(view!.result.current.outbox.pendingNotes).toHaveLength(0));
  const same = nextAccount === bootstrap.self.id;
  expect(deposits()[0]).toEqual([`/couples/${same ? coupleId : otherCouple}/notes`, expect.objectContaining({ key: same ? operationId : otherOperation, body: { content: same ? 'Note durable du premier compte' : 'Note du second compte' } })]);
  expect((await mockStorage.list(bootstrap.self.id))[0].state).toBe(same ? 'ACKNOWLEDGED' : 'PENDING');
  expect((await mockStorage.list(otherAccount))[0].state).toBe(same ? 'PENDING' : 'ACKNOWLEDGED');
});

test('normal bootstrap polling revocation removes cached READY and private cards with an empty queue', async () => {
  await mockStorage.acknowledge(operationId);
  view = await mount();
  await waitFor(() => expect(view!.result.current.bootstrap?.gate).toBe('READY'));
  expect(view.result.current.outbox.pendingNotes).toEqual([]);
  const key = notesKey(auth.snapshot.generation, coupleId);
  await act(async () => { client.setQueryData(key, applyNote(undefined, author(), true)); });
  expect(noteCards(client.getQueryData<NotesData>(key))).toHaveLength(1);
  const original = mockTransport.getMockImplementation()!;
  mockTransport.mockImplementation(async (path: string, options: RequestOptions = {}) => {
    if (path === '/me/bootstrap') throw new ApiFailure('COUPLE_ACCESS_REVOKED', 403);
    return original(path, options);
  });
  await network(true);
  await waitFor(() => expect(view!.result.current.bootstrap).toBeUndefined());
  await waitFor(() => expect(client.getQueryState(['bootstrap', auth.snapshot.generation])?.error).toMatchObject({ code: 'COUPLE_ACCESS_REVOKED' }));
  expect(client.getQueryData(key)).toBeUndefined();
  expect(auth.outbox.scope()).toBeNull();
  expect(await mockStorage.loadBootstrap(bootstrap.self.id)).toBeNull();
  expect(await mockStorage.list(bootstrap.self.id)).toEqual([]);
  expect((await mockStorage.list(otherAccount))[0]).toMatchObject({ state: 'PENDING', content: 'Note du second compte' });
  expect(deposits()).toEqual([]);
});
