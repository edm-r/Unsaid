import type { RefreshResponse } from '@unsaid/contracts';
import { ApiFailure, type Transport } from '../src/api/client';
import { SessionStore, type SecretStorage } from '../src/auth/session-store';

const now = Date.parse('2026-11-01T12:00:00Z');
const tokens: RefreshResponse = { accessToken: 'A'.repeat(43), refreshToken: 'R'.repeat(43), accessExpiresAt: new Date(now + 300_000).toISOString(), refreshExpiresAt: new Date(now + 86_400_000).toISOString(), serverNow: new Date(now).toISOString() };
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (error: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
function setup(transport: jest.Mock, saved: string | null = null) {
  let value = saved;
  const storage: SecretStorage = { get: jest.fn(async () => value), set: jest.fn(async (next) => { value = next; }), remove: jest.fn(async () => { value = null; }) };
  const store = new SessionStore(transport as Transport, storage, () => 'operation-key', () => now);
  return { store, storage, value: () => value };
}

test('a new installation stays signed out without a network request', async () => {
  const send = jest.fn(); const { store } = setup(send);
  await store.restore();
  expect(store.snapshot().status).toBe('signedOut'); expect(send).not.toHaveBeenCalled();
});
test('stores only refresh secrets, never the access token', async () => {
  const { store, value } = setup(jest.fn());
  await store.accept(tokens);
  expect(JSON.parse(value()!)).toEqual({ refreshToken: tokens.refreshToken });
  expect(store.snapshot().status).toBe('signedIn');
});
test('does not open a session when secure storage rejects the write', async () => {
  const { store, storage } = setup(jest.fn());
  jest.mocked(storage.set).mockRejectedValue(new Error('native failure'));
  await expect(store.accept(tokens)).rejects.toMatchObject({ code: 'SECURE_STORAGE_UNAVAILABLE' });
  expect(store.snapshot().status).not.toBe('signedIn');
});
test('network loss preserves refresh and its operation key for restart recovery', async () => {
  const send = jest.fn().mockRejectedValue(new ApiFailure('NETWORK_UNAVAILABLE'));
  const { store, value } = setup(send, JSON.stringify({ refreshToken: tokens.refreshToken }));
  await store.restore();
  expect(store.snapshot().status).toBe('recovery');
  expect(JSON.parse(value()!)).toEqual({ refreshToken: tokens.refreshToken, refreshKey: 'operation-key' });
  const replay = jest.fn().mockResolvedValue(tokens);
  const second = setup(replay, value()); await second.store.restore();
  expect(replay).toHaveBeenCalledWith('/auth/session/refresh', expect.objectContaining({ key: 'operation-key' }));
  expect(second.store.snapshot().status).toBe('signedIn');
});
test('parallel expired requests share a single refresh', async () => {
  const wait = deferred<RefreshResponse>();
  const send = jest.fn().mockImplementation((path: string) => path === '/auth/session/refresh' ? wait.promise : Promise.resolve({ ok: true }));
  const { store } = setup(send);
  await store.accept({ ...tokens, accessExpiresAt: new Date(now - 1).toISOString() });
  const first = store.request('/first'); const second = store.request('/second');
  await Promise.resolve(); await Promise.resolve();
  wait.resolve(tokens); await Promise.all([first, second]);
  expect(send.mock.calls.filter(([path]) => path === '/auth/session/refresh')).toHaveLength(1);
});
test('rejects a late private response after the session was cleared', async () => {
  const wait = deferred<{ private: string }>();
  const { store } = setup(jest.fn().mockReturnValue(wait.promise));
  await store.accept(tokens); const pending = store.request('/private');
  await store.forget(); wait.resolve({ private: 'old account' });
  await expect(pending).rejects.toMatchObject({ code: 'STALE_SESSION' });
  expect(store.snapshot().status).toBe('signedOut');
});
test('server revocation removes the stored session', async () => {
  const { store, value } = setup(jest.fn().mockRejectedValue(new ApiFailure('SESSION_REVOKED', 401)));
  await store.accept(tokens);
  await expect(store.request('/me/bootstrap')).rejects.toMatchObject({ code: 'SESSION_REVOKED' });
  expect(value()).toBeNull(); expect(store.snapshot().status).toBe('signedOut');
});
test('logout waits for actual server revocation and clears only after success', async () => {
  const send = jest.fn().mockRejectedValueOnce(new ApiFailure('NETWORK_UNAVAILABLE')).mockResolvedValueOnce(undefined);
  const { store, value } = setup(send); await store.accept(tokens);
  await expect(store.logout()).rejects.toMatchObject({ code: 'NETWORK_UNAVAILABLE' });
  expect(value()).not.toBeNull(); await store.logout(); expect(value()).toBeNull();
  expect(send).toHaveBeenLastCalledWith('/auth/session/revoke', expect.objectContaining({ body: { refreshToken: tokens.refreshToken } }));
});
test('a delayed revoked refresh cannot erase a later account session', async () => {
  const wait = deferred<RefreshResponse>(); const started = deferred<void>();
  const { store } = setup(jest.fn().mockImplementation(() => { started.resolve(); return wait.promise; }), JSON.stringify({ refreshToken: tokens.refreshToken }));
  const restoration = store.restore(); await started.promise;
  await store.forget(); await store.accept({ ...tokens, refreshToken: 'N'.repeat(43) });
  wait.reject(new ApiFailure('SESSION_REVOKED', 401)); await restoration;
  expect(store.snapshot().status).toBe('signedIn');
});
test('cancelling verification rejects its late login result before storing tokens', async () => {
  const { store, value } = setup(jest.fn()); await store.restore();
  const generation = store.snapshot().generation; await store.cancelSignIn();
  await expect(store.accept(tokens, generation)).rejects.toMatchObject({ code: 'STALE_SESSION' });
  expect(value()).toBeNull(); expect(store.snapshot().status).toBe('signedOut');
});
test('revocation of the retried request after refresh also clears all session secrets', async () => {
  const send = jest.fn().mockRejectedValueOnce(new ApiFailure('SESSION_EXPIRED', 401)).mockResolvedValueOnce({ ...tokens, accessToken: 'N'.repeat(43) }).mockRejectedValueOnce(new ApiFailure('SESSION_REVOKED', 401));
  const { store, value } = setup(send); await store.accept(tokens);
  await expect(store.request('/me/bootstrap')).rejects.toMatchObject({ code: 'SESSION_REVOKED' });
  expect(store.snapshot().status).toBe('signedOut'); expect(value()).toBeNull();
});
test('a refresh outside its replay window can be revoked before reconnecting', async () => {
  const send = jest.fn().mockRejectedValueOnce(new ApiFailure('REFRESH_ALREADY_ROTATED', 409)).mockResolvedValueOnce(undefined);
  const { store, value } = setup(send, JSON.stringify({ refreshToken: tokens.refreshToken, refreshKey: 'previous-operation' }));
  await store.restore();
  expect(store.snapshot()).toMatchObject({ status: 'recovery', error: { code: 'REFRESH_ALREADY_ROTATED' } });
  await store.logout();
  expect(send).toHaveBeenLastCalledWith('/auth/session/revoke', expect.objectContaining({ body: { refreshToken: tokens.refreshToken } }));
  expect(store.snapshot().status).toBe('signedOut'); expect(value()).toBeNull();
});
test('a late logout cannot clear the session opened after another logout already completed', async () => {
  const firstLogout = deferred<void>();
  const send = jest.fn().mockReturnValueOnce(firstLogout.promise).mockResolvedValueOnce(undefined);
  const { store, value } = setup(send); await store.accept(tokens);
  const pending = store.logout();
  await store.logout();
  await store.accept({ ...tokens, refreshToken: 'N'.repeat(43) });
  firstLogout.resolve(); await pending;
  expect(store.snapshot().status).toBe('signedIn');
  expect(JSON.parse(value()!)).toEqual({ refreshToken: 'N'.repeat(43) });
});
