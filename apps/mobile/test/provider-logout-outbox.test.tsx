/// <reference types="node" />
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { useQueryClient } from '@tanstack/react-query';
import type { RefreshResponse } from '@unsaid/contracts';
import * as SecureStore from 'expo-secure-store';
import { DatabaseSync } from 'node:sqlite';
import { Alert } from 'react-native';
import { ApiFailure } from '../src/api/client';
import { AppProvider, useAuth } from '../src/auth/provider';
import { ACCOUNT_PURGES_KEY } from '../src/auth/pending-account-purges';
import { OutboxStorageError, SqliteOutboxStorage, type OutboxDatabase } from '../src/features/outbox/storage';
import { author, bootstrap, coupleId, deferred, operationId } from './notes-fixtures';
jest.mock('../src/features/discussions/voice-native', () => ({ readVoiceRangeAsync: jest.fn(), removeVoiceAsync: jest.fn(async () => undefined), purgeVoiceScopeAsync: jest.fn(async () => undefined) }));

// Exercise the real provider, session, coordinator and SQL transactions. Native
// storage/network/confirmation are I/O boundaries; scheduling is driven explicitly.
const mockTransport = jest.fn();
let mockStorage: SqliteOutboxStorage;
jest.mock('../src/api/client', () => ({ ...jest.requireActual('../src/api/client'), createTransport: () => (...args: unknown[]) => mockTransport(...args) }));
jest.mock('../src/features/outbox/storage-native', () => ({ getOutboxStorage: async () => mockStorage }));
jest.mock('../src/features/outbox/provider', () => ({ OutboxProvider: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@react-native-community/netinfo', () => ({ configure: jest.fn(), addEventListener: () => jest.fn(),
  fetch: async () => ({ isConnected: false, isInternetReachable: false }), refresh: async () => ({ isConnected: false, isInternetReachable: false }) }));
const values = new Map<string, string>();
let database: DatabaseSync;
let view: Awaited<ReturnType<typeof mount>> | undefined;
const tokens = (): RefreshResponse => ({ accessToken: 'A'.repeat(43), refreshToken: 'R'.repeat(43), serverNow: new Date().toISOString(),
  accessExpiresAt: new Date(Date.now() + 300_000).toISOString(), refreshExpiresAt: new Date(Date.now() + 86400_000).toISOString() });
async function mount() {
  const mounted = await renderHook(() => ({ auth: useAuth(), client: useQueryClient() }), { wrapper: AppProvider });
  await waitFor(() => expect(mounted.result.current.auth.initialReady).toBe(true));
  await act(async () => {
    const { auth } = mounted.result.current;
    await auth.session.accept(tokens(), auth.session.snapshot().generation, bootstrap.self.id);
    auth.outbox.resume();
    await auth.outbox.acceptBootstrap(bootstrap, auth.session.snapshot().generation);
    await auth.outbox.enqueueNote('Private queued note', operationId);
  });
  return mounted;
}
beforeEach(() => {
  database = new DatabaseSync(':memory:');
  const adapter: OutboxDatabase = {
    execAsync: async (sql) => { database.exec(sql); },
    runAsync: async (sql, ...args) => database.prepare(sql).run(...args),
    getFirstAsync: async <T,>(sql: string, ...args: (string | number | null)[]) => (database.prepare(sql).get(...args) as T | undefined) ?? null,
    getAllAsync: async <T,>(sql: string, ...args: (string | number | null)[]) => database.prepare(sql).all(...args) as T[],
    closeAsync: async () => undefined,
  };
  mockStorage = new SqliteOutboxStorage(async () => adapter);
  values.clear(); mockTransport.mockReset();
  jest.spyOn(SecureStore, 'getItemAsync').mockImplementation(async (key) => values.get(key) ?? null);
  jest.spyOn(SecureStore, 'setItemAsync').mockImplementation(async (key, value) => { values.set(key, value); });
  jest.spyOn(SecureStore, 'deleteItemAsync').mockImplementation(async (key) => { values.delete(key); });
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});
afterEach(async () => {
  if (view) {
    view.result.current.auth.outbox.setEnvironment(false, false);
    await act(async () => view!.result.current.auth.session.forget());
    view.result.current.client.clear();
    await view.unmount(); view = undefined;
  }
  database.close(); jest.restoreAllMocks();
});

test.each(['cancel', 'dismiss'] as const)('pending-note logout %s keeps the local note and session without revocation', async (choice) => {
  view = await mount();
  let logout!: Promise<void>;
  await act(async () => { logout = view!.result.current.auth.logout(); });
  await waitFor(() => expect(Alert.alert).toHaveBeenCalledTimes(1));
  const call = jest.mocked(Alert.alert).mock.calls[0];
  await act(async () => {
    if (choice === 'cancel') call[2]![0].onPress!();
    else call[3]!.onDismiss!();
    await logout;
  });
  expect(await mockStorage.list(bootstrap.self.id, coupleId)).toMatchObject([{ operationId, content: 'Private queued note', state: 'PENDING' }]);
  expect(view.result.current.auth.snapshot.status).toBe('signedIn');
  expect(mockTransport).not.toHaveBeenCalled();
  expect(values.has(ACCOUNT_PURGES_KEY)).toBe(false);
});

test('confirmed logout durably purges before revocation and ignores an already-sent POST response', async () => {
  view = await mount();
  const deposit = deferred<unknown>(); const revocation = deferred<void>(); const revoked = deferred<void>();
  mockTransport.mockImplementation(async (path: string) => {
    if (path === '/me/bootstrap') return bootstrap;
    if (path === `/couples/${coupleId}/notes`) return deposit.promise;
    if (path === '/auth/session/revoke') {
      expect(await mockStorage.list(bootstrap.self.id)).toEqual([]);
      expect(await mockStorage.loadBootstrap(bootstrap.self.id)).toBeNull();
      revoked.resolve(); return revocation.promise;
    }
    throw new Error('Unexpected test path');
  });
  await act(async () => view!.result.current.auth.outbox.setEnvironment(true, true));
  await waitFor(() => expect(mockTransport.mock.calls.filter(([path]) => path.endsWith('/notes'))).toHaveLength(1));
  let logout!: Promise<void>;
  await act(async () => { logout = view!.result.current.auth.logout(); });
  await waitFor(() => expect(Alert.alert).toHaveBeenCalledTimes(1));
  await act(async () => { jest.mocked(Alert.alert).mock.calls[0][2]![1].onPress!(); await revoked.promise; });
  expect(view.result.current.auth.outbox.scope()).toBeNull();
  expect(view.result.current.auth.outbox.snapshot().pendingNotes).toEqual([]);
  expect(view.result.current.auth.pendingAccountPurge).toBe(true);
  expect(JSON.parse(values.get(ACCOUNT_PURGES_KEY)!)).toEqual([expect.objectContaining({ accountId: bootstrap.self.id })]);
  await act(async () => { deposit.resolve(author('Private queued note')); revocation.resolve(); await logout; });
  expect(await mockStorage.list(bootstrap.self.id)).toEqual([]);
  expect(values.has('unsaid.v3.session')).toBe(false);
  expect(values.has(ACCOUNT_PURGES_KEY)).toBe(false);
  expect(view.result.current.auth.snapshot.status).toBe('signedOut');
  expect(view.result.current.client.getQueriesData({ queryKey: ['notes'] })).toEqual([]);
  expect(mockTransport.mock.calls.filter(([path]) => path.endsWith('/notes'))).toHaveLength(1);
});

test('a failed revocation after successful purge retains the logout intent across a cold start', async () => {
  view = await mount();
  mockTransport.mockImplementation(async (path: string) => {
    if (path === '/auth/session/revoke') {
      expect(await mockStorage.list(bootstrap.self.id)).toEqual([]);
      expect(values.has(ACCOUNT_PURGES_KEY)).toBe(true);
      throw new ApiFailure('NETWORK_UNAVAILABLE');
    }
    throw new Error('No queue replay is permitted while logout is pending');
  });
  const resume = jest.spyOn(view.result.current.auth.outbox, 'resume');
  let logout!: Promise<void>;
  await act(async () => { logout = view!.result.current.auth.logout(); });
  await waitFor(() => expect(Alert.alert).toHaveBeenCalledTimes(1));
  await act(async () => { jest.mocked(Alert.alert).mock.calls[0][2]![1].onPress!(); await expect(logout).rejects.toMatchObject({ code: 'NETWORK_UNAVAILABLE' }); });
  expect(resume).not.toHaveBeenCalled();
  expect(view.result.current.auth.pendingAccountPurge).toBe(true);
  expect(view.result.current.auth.initialError?.code).toBe('LOCAL_CLEANUP_UNAVAILABLE');
  expect(await mockStorage.list(bootstrap.self.id)).toEqual([]);
  const persisted = new Map(values); const previous = view.result.current;
  const persistedIntent = values.get(ACCOUNT_PURGES_KEY);
  previous.auth.outbox.setEnvironment(false, false); previous.client.clear(); await view.unmount(); view = undefined;
  await act(async () => previous.auth.session.forget()); values.clear(); for (const [key, value] of persisted) values.set(key, value);
  mockTransport.mockReset().mockImplementation(async (path: string) => {
    expect(values.get(ACCOUNT_PURGES_KEY)).toBe(persistedIntent);
    if (path === '/auth/session/refresh') return tokens();
    if (path === '/auth/session/revoke') return;
    throw new Error('No bootstrap or pending-note replay is allowed before completing logout');
  });
  view = await renderHook(() => ({ auth: useAuth(), client: useQueryClient() }), { wrapper: AppProvider });
  await waitFor(() => expect(view!.result.current.auth.initialReady).toBe(true));
  expect(view.result.current.auth.snapshot.status).toBe('signedOut');
  expect(view.result.current.auth.pendingAccountPurge).toBe(false);
  expect(values.has(ACCOUNT_PURGES_KEY)).toBe(false);
  expect(values.has('unsaid.v3.session')).toBe(false);
  expect(mockTransport.mock.calls.map(([path]) => path)).toEqual(['/auth/session/refresh', '/auth/session/revoke']);
});

test('a failed confirmed purge persists discard intent and never resumes on a fresh READY response', async () => {
  view = await mount();
  jest.spyOn(mockStorage, 'purgeAccount').mockRejectedValueOnce(new OutboxStorageError('STORAGE_UNAVAILABLE'));
  let logout!: Promise<void>;
  await act(async () => { logout = view!.result.current.auth.logout(); });
  await waitFor(() => expect(Alert.alert).toHaveBeenCalledTimes(1));
  await act(async () => {
    jest.mocked(Alert.alert).mock.calls[0][2]![1].onPress!();
    await expect(logout).rejects.toMatchObject({ code: 'LOCAL_CLEANUP_UNAVAILABLE' });
  });
  expect(await mockStorage.list(bootstrap.self.id)).toMatchObject([{ operationId, content: 'Private queued note' }]);
  expect(view.result.current.auth.snapshot.status).toBe('signedIn');
  expect(view.result.current.auth.pendingAccountPurge).toBe(true);
  expect(view.result.current.auth.outbox.scope()).toBeNull();
  expect(JSON.parse(values.get(ACCOUNT_PURGES_KEY)!)).toEqual([expect.objectContaining({ accountId: bootstrap.self.id })]);
  await expect(view.result.current.auth.outbox.acceptBootstrap(bootstrap, view.result.current.auth.snapshot.generation)).rejects.toMatchObject({ code: 'STALE_SESSION' });
  expect(mockTransport).not.toHaveBeenCalled();
});

test('a force-kill after confirmed SQL purge failure cleans the retained rows before restoring or revoking its session', async () => {
  view = await mount();
  jest.spyOn(mockStorage, 'purgeAccount').mockRejectedValueOnce(new OutboxStorageError('STORAGE_FULL'));
  let logout!: Promise<void>;
  await act(async () => { logout = view!.result.current.auth.logout(); });
  await waitFor(() => expect(Alert.alert).toHaveBeenCalledTimes(1));
  await act(async () => { jest.mocked(Alert.alert).mock.calls[0][2]![1].onPress!(); await expect(logout).rejects.toMatchObject({ code: 'LOCAL_CLEANUP_UNAVAILABLE' }); });
  const persisted = new Map(values); const previous = view.result.current;
  previous.auth.outbox.setEnvironment(false, false); previous.client.clear(); await view.unmount(); view = undefined;
  // Reset only process memory. Preserve the synthetic Keychain and SQL database as a real cold start does.
  await act(async () => previous.auth.session.forget()); values.clear(); for (const [key, value] of persisted) values.set(key, value);
  mockTransport.mockReset().mockImplementation(async (path: string) => {
    if (path === '/auth/session/refresh') return tokens();
    if (path === '/auth/session/revoke') { expect(await mockStorage.list(bootstrap.self.id)).toEqual([]); return; }
    throw new Error('No bootstrap or pending-note replay is allowed before cleanup');
  });
  view = await renderHook(() => ({ auth: useAuth(), client: useQueryClient() }), { wrapper: AppProvider });
  await waitFor(() => expect(view!.result.current.auth.initialReady).toBe(true));
  expect(view.result.current.auth.snapshot.status).toBe('signedOut');
  expect(view.result.current.auth.pendingAccountPurge).toBe(false);
  expect(values.has(ACCOUNT_PURGES_KEY)).toBe(false);
  expect(values.has('unsaid.v3.session')).toBe(false);
  expect(await mockStorage.list(bootstrap.self.id)).toEqual([]);
  expect(mockTransport.mock.calls.map(([path]) => path)).toEqual(['/auth/session/refresh', '/auth/session/revoke']);
});
