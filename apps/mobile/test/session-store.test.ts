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

test('socket credentials are memory-only and never escape a previous session generation', async () => {
  const { store, value } = setup(jest.fn());
  await store.accept(tokens);
  expect(await store.realtimeCredential(0)).toBe(tokens.accessToken);
  expect(value()).not.toContain(tokens.accessToken);
  await store.forget();
  await expect(store.realtimeCredential(0)).rejects.toMatchObject({ code: 'STALE_SESSION' });
  await expect(store.realtimeCredential(1)).rejects.toMatchObject({ code: 'STALE_SESSION' });
});

test('an in-flight socket refresh cannot authenticate after logout', async () => {
  const waiting = deferred<RefreshResponse>();
  const { store } = setup(jest.fn().mockReturnValue(waiting.promise));
  await store.accept({ ...tokens, accessExpiresAt: new Date(now - 1).toISOString() });
  const pending = store.realtimeCredential(0).catch((error: unknown) => error);
  await Promise.resolve(); await Promise.resolve();
  await store.forget();
  waiting.resolve(tokens);
  expect(await pending).toMatchObject({ code: 'STALE_SESSION' });
  expect(store.snapshot().status).toBe('signedOut');
});

test('a rejected media token rotates once across concurrent range restarts, never a newer token already accepted', async () => {
  const waiting = deferred<RefreshResponse>();
  const send = jest.fn().mockReturnValue(waiting.promise);
  const { store, value } = setup(send); await store.accept(tokens);
  const first = store.realtimeCredential(0, tokens.accessToken);
  const second = store.realtimeCredential(0, tokens.accessToken);
  const rotated = { ...tokens, accessToken: 'B'.repeat(43), refreshToken: 'S'.repeat(43) };
  waiting.resolve(rotated);
  expect(await first).toBe(rotated.accessToken); expect(await second).toBe(rotated.accessToken);
  expect(await store.realtimeCredential(0, tokens.accessToken)).toBe(rotated.accessToken);
  expect(send).toHaveBeenCalledTimes(1);
  expect(value()).not.toContain(rotated.accessToken);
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

const accountId = '11111111-1111-4111-8111-111111111111';
test('offline restart keeps only the previously verified account eligible for its local cache', async () => {
  const offline = jest.fn().mockRejectedValue(new ApiFailure('NETWORK_UNAVAILABLE'));
  const { store, value } = setup(offline, JSON.stringify({ refreshToken: tokens.refreshToken, accountId }));
  await store.restore();
  expect(store.snapshot()).toMatchObject({ status: 'signedIn', accountId });
  await expect(store.request('/private')).rejects.toMatchObject({ code: 'NETWORK_UNAVAILABLE' });
  expect(offline.mock.calls.every(([path]) => path === '/auth/session/refresh')).toBe(true);
  expect(JSON.parse(value()!)).toMatchObject({ accountId, refreshKey: 'operation-key' });
});
test('known expired credentials never open the offline READY space', async () => {
  const { store, value } = setup(jest.fn().mockRejectedValue(new ApiFailure('SESSION_EXPIRED', 401)), JSON.stringify({ refreshToken: tokens.refreshToken, accountId }));
  await store.restore();
  expect(store.snapshot()).toMatchObject({ status: 'signedOut', accountId: undefined });
  expect(value()).toBeNull();
});
test('verified identity survives refresh rotation and is cleared before another account logs in', async () => {
  const { store, value } = setup(jest.fn().mockResolvedValue(tokens));
  await store.accept(tokens); await store.identify(accountId);
  expect(JSON.parse(value()!)).toMatchObject({ accountId });
  await store.accept({ ...tokens, refreshToken: 'N'.repeat(43) });
  expect(JSON.parse(value()!)).toEqual({ refreshToken: 'N'.repeat(43), accountId });
  await expect(store.identify('22222222-2222-4222-8222-222222222222')).rejects.toMatchObject({ code: 'STALE_SESSION' });
  await store.forget(); await store.accept(tokens);
  expect(store.snapshot().accountId).toBeUndefined();
});
test('late identity persistence cannot publish or overwrite a newly accepted account', async () => {
  const { store, storage, value } = setup(jest.fn());
  await store.accept(tokens);
  const write = deferred<void>();
  const originalSet = storage.set;
  jest.mocked(storage.set).mockImplementationOnce(async (next) => { await write.promise; await originalSet(next); });
  const identifying = store.identify(accountId);
  const forgotten = store.forget();
  write.resolve();
  await expect(identifying).rejects.toMatchObject({ code: 'STALE_SESSION' });
  await forgotten;
  const other = '22222222-2222-4222-8222-222222222222';
  await store.accept(tokens, store.snapshot().generation, other);
  expect(store.snapshot().accountId).toBe(other);
  expect(JSON.parse(value()!).accountId).toBe(other);
});
test('known revocation invalidates offline bootstrap before a failed vault removal', async () => {
  const order: string[] = [];
  const invalidate = jest.fn(async () => { order.push('invalidate'); });
  const storage: SecretStorage = { get: async () => null, set: async () => undefined, remove: async () => { order.push('remove'); throw new Error('full'); } };
  const send = jest.fn().mockRejectedValue(new ApiFailure('SESSION_REVOKED', 401));
  const store = new SessionStore(send as Transport, storage, () => 'key', () => now, invalidate);
  await store.accept(tokens, 0, accountId);
  await expect(store.request('/me/bootstrap')).rejects.toMatchObject({ code: 'SECURE_STORAGE_UNAVAILABLE' });
  expect(invalidate).toHaveBeenCalledWith(accountId);
  expect(order).toEqual(['invalidate', 'remove']);
  expect(store.snapshot()).toMatchObject({ status: 'recovery', accountId: undefined });
});
test('a delayed offline invalidation is serialized before a new vault write', async () => {
  const invalidating = deferred<void>(); const entered = deferred<void>(); let vault: string | null = null;
  const storage: SecretStorage = { get: async () => vault, set: async (next) => { vault = next; }, remove: async () => { vault = null; } };
  const store = new SessionStore(jest.fn() as Transport, storage, () => 'key', () => now, async () => { entered.resolve(); await invalidating.promise; });
  await store.accept(tokens, 0, accountId);
  const pending = store.forget(true); await entered.promise;
  const next = store.accept({ ...tokens, refreshToken: 'N'.repeat(43) }, store.snapshot().generation, '22222222-2222-4222-8222-222222222222');
  invalidating.resolve(); await Promise.all([pending, next]);
  expect(store.snapshot().status).toBe('signedIn');
  expect(JSON.parse(vault!).refreshToken).toBe('N'.repeat(43));
});
