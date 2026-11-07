import { act, renderHook, waitFor } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import { AppProvider, useAuth, type PendingChallenge } from '../src/auth/provider';
import type { RefreshResponse } from '@unsaid/contracts';
import { ApiFailure } from '../src/api/client';
jest.mock('../src/features/discussions/voice-native', () => ({ readVoiceRangeAsync: jest.fn(), removeVoiceAsync: jest.fn(async () => undefined), purgeVoiceScopeAsync: jest.fn(async () => undefined) }));

const mockTransport = jest.fn();
jest.mock('../src/api/client', () => ({ ...jest.requireActual('../src/api/client'), createTransport: () => (...args: unknown[]) => mockTransport(...args) }));
jest.mock('@react-native-community/netinfo', () => ({ configure: jest.fn(), addEventListener: () => jest.fn(), fetch: async () => ({ isConnected: true, isInternetReachable: true }), refresh: async () => ({ isConnected: true, isInternetReachable: true }) }));
// These tests isolate challenge/session cleanup; outbox scheduling has separate
// integration tests with the actual coordinator and SQLite transactions.
jest.mock('../src/features/outbox/provider', () => ({ OutboxProvider: ({ children }: { children: React.ReactNode }) => children }));
const values = new Map<string, string>();
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => { resolve = yes; });
  return { promise, resolve };
}
const challenge = (id: string): PendingChallenge => ({ challengeId: id, email: `${id}@example.test`, verifyKey: 'test-key', delivery: 'ACCEPTED', serverNow: new Date().toISOString(), expiresAt: new Date(Date.now() + 600_000).toISOString(), resendAvailableAt: new Date().toISOString() });
const tokens = (refresh: string): RefreshResponse => ({ accessToken: 'A'.repeat(43), refreshToken: refresh.repeat(43), accessExpiresAt: new Date(Date.now() + 300_000).toISOString(), refreshExpiresAt: new Date(Date.now() + 86400_000).toISOString(), serverNow: new Date().toISOString() });

beforeEach(() => {
  values.clear(); mockTransport.mockReset(); mockTransport.mockResolvedValue(undefined);
  jest.spyOn(SecureStore, 'getItemAsync').mockImplementation(async (key) => values.get(key) ?? null);
  jest.spyOn(SecureStore, 'setItemAsync').mockImplementation(async (key, value) => { values.set(key, value); });
  jest.spyOn(SecureStore, 'deleteItemAsync').mockImplementation(async (key) => { values.delete(key); });
});
async function provider() {
  const view = await renderHook(() => useAuth(), { wrapper: AppProvider });
  await waitFor(() => expect(view.result.current.initialReady).toBe(true));
  return view;
}

test('a logout delayed by cleanup cannot revoke the account opened after server revocation', async () => {
  const view = await provider();
  await act(async () => view.result.current.session.accept(tokens('R')));
  const delayedDelete = deferred<void>(); let cleanupCount = 0;
  jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async (key) => {
    if (key === 'unsaid.v3.email-request' && ++cleanupCount === 1) await delayedDelete.promise;
    values.delete(key);
  });
  let first!: Promise<void>;
  await act(async () => { first = view.result.current.logout(); });
  mockTransport.mockRejectedValueOnce(new ApiFailure('SESSION_REVOKED', 401));
  await act(async () => { await expect(view.result.current.session.request('/me/bootstrap')).rejects.toMatchObject({ code: 'SESSION_REVOKED' }); });
  await act(async () => view.result.current.session.accept(tokens('N')));
  await act(async () => { delayedDelete.resolve(); await first; });
  expect(mockTransport).toHaveBeenCalledTimes(1);
  expect(mockTransport.mock.calls[0][0]).toBe('/me/bootstrap');
  expect(view.result.current.snapshot.status).toBe('signedIn');
  expect(JSON.parse(values.get('unsaid.v3.session')!)).toEqual({ refreshToken: 'N'.repeat(43) });
  await act(async () => view.result.current.session.forget());
});

test('overlapping challenge saves retain the latest challenge in storage and context', async () => {
  const view = await provider();
  const delayedWrite = deferred<void>();
  jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => {
    if (key === 'unsaid.v3.challenge' && JSON.parse(value).challengeId === 'first') await delayedWrite.promise;
    values.set(key, value);
  });
  let first!: Promise<void>; let second!: Promise<void>;
  await act(async () => { first = view.result.current.saveChallenge(challenge('first')); second = view.result.current.saveChallenge(challenge('second')); });
  await act(async () => { delayedWrite.resolve(); await Promise.all([first, second]); });
  expect(view.result.current.challenge?.challengeId).toBe('second');
  expect(JSON.parse(values.get('unsaid.v3.challenge')!).challengeId).toBe('second');
});

test('failed logout cleanup is retried before initialization can restore its old challenge', async () => {
  const view = await provider();
  await act(async () => view.result.current.saveChallenge(challenge('old')));
  await act(async () => view.result.current.session.accept(tokens('R')));
  let fail = true;
  jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async (key) => {
    if (key === 'unsaid.v3.challenge' && fail) { fail = false; throw new Error('native storage unavailable'); }
    values.delete(key);
  });
  await act(async () => { await expect(view.result.current.logout()).rejects.toMatchObject({ code: 'SECURE_STORAGE_UNAVAILABLE' }); });
  expect(view.result.current.snapshot.status).toBe('signedOut');
  expect(view.result.current.initialError?.code).toBe('SECURE_STORAGE_UNAVAILABLE');
  expect(values.has('unsaid.v3.challenge')).toBe(true);
  await act(async () => view.result.current.retryInitialization());
  await waitFor(() => expect(view.result.current.initialReady).toBe(true));
  expect(view.result.current.initialError).toBeNull();
  expect(view.result.current.challenge).toBeNull();
  expect(values.has('unsaid.v3.challenge')).toBe(false);
});
