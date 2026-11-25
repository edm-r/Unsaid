import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { Bootstrap, CoupleSeparationResponse } from '@unsaid/contracts';
import type { PropsWithChildren } from 'react';
import { ApiFailure } from '../src/api/client';
import { useCoupleSeparation } from '../src/features/couples/use-couple-separation';

const accountId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const coupleA = '11111111-1111-4111-8111-111111111111';
const coupleB = '22222222-2222-4222-8222-222222222222';
let mockClient: QueryClient;
let mockSessionState = { status: 'signedIn', generation: 1, accountId };
let mockEnvironment = { online: true };
let mockPending = false;
const mockListeners = new Set<() => void>();
const mockConfirm = jest.fn();
const mockRead = jest.fn();
const mockOutbox = { subscribe: (listener: () => void) => { mockListeners.add(listener); return () => { mockListeners.delete(listener); }; },
  snapshot: () => mockEnvironment, separationPending: () => mockPending, confirmCoupleSeparation: mockConfirm, readCoupleSeparation: mockRead };
jest.mock('../src/auth/provider', () => ({ useAuth: () => ({ session: { snapshot: () => mockSessionState }, snapshot: mockSessionState, outbox: mockOutbox }) }));

function bootstrap(coupleId = coupleA): Bootstrap {
  return { self: { id: accountId, email: 'self@example.test' }, serverNow: '2026-11-25T22:00:00Z', version: 1, gate: 'READY', invitation: null,
    couple: { id: coupleId, status: 'ACTIVE', partner: { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' }, givenNickname: { value: 'Soleil', version: 1 }, receivedNickname: { value: 'Lune' } } };
}
function response(state: 'LINKED' | 'ENDED' = 'LINKED'): CoupleSeparationResponse {
  return { coupleId: coupleA, serverNow: '2026-11-25T22:00:00Z', separation: state === 'LINKED' ? { state, consentVersion: 1 } : { state, consentVersion: 1, endedAt: '2026-11-25T22:00:00Z' }, bootstrap: bootstrap() };
}
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (error: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
function wrapper({ children }: PropsWithChildren) { return <QueryClientProvider client={mockClient}>{children}</QueryClientProvider>; }
function publish() { mockEnvironment = { ...mockEnvironment }; mockListeners.forEach(listener => listener()); }

beforeEach(() => {
  mockClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mockClient.setQueryData(['bootstrap', 1], bootstrap());
  mockSessionState = { status: 'signedIn', generation: 1, accountId }; mockEnvironment = { online: true }; mockPending = false;
  mockConfirm.mockReset(); mockRead.mockReset(); mockRead.mockResolvedValue(response());
});
afterEach(() => mockClient.clear());

test('mounting a linked profile issues neither a POST nor a separation GET', async () => {
  await renderHook(() => useCoupleSeparation(coupleA), { wrapper });
  expect(mockConfirm).not.toHaveBeenCalled(); expect(mockRead).not.toHaveBeenCalled();
});

test('only explicit confirm posts and duplicate calls share no second submit', async () => {
  const request = deferred<CoupleSeparationResponse>(); mockConfirm.mockReturnValue(request.promise);
  const { result } = await renderHook(() => useCoupleSeparation(coupleA), { wrapper });
  let first!: Promise<unknown>;
  await act(async () => { first = result.current.confirm(); await expect(result.current.confirm()).rejects.toMatchObject({ code: 'REQUEST_FAILED' }); });
  expect(mockConfirm).toHaveBeenCalledTimes(1); expect(mockConfirm).toHaveBeenCalledWith(coupleA, 1); expect(result.current.busy).toBe(true);
  await act(async () => { request.resolve(response('ENDED')); await first; });
  expect(result.current.busy).toBe(false); expect(mockRead).not.toHaveBeenCalled();
});

test('offline confirmation never reaches the coordinator mutation', async () => {
  mockEnvironment = { online: false };
  const { result } = await renderHook(() => useCoupleSeparation(coupleA), { wrapper });
  await expect(result.current.confirm()).rejects.toMatchObject({ code: 'NETWORK_UNAVAILABLE' });
  expect(mockConfirm).not.toHaveBeenCalled(); expect(mockRead).not.toHaveBeenCalled();
});

test('unknown outcomes reconcile and explicitly retry with GET only, never automatic POST', async () => {
  mockPending = true; mockRead.mockRejectedValueOnce(new ApiFailure('NETWORK_UNAVAILABLE'));
  const { result } = await renderHook(() => useCoupleSeparation(coupleA), { wrapper });
  await waitFor(() => expect(result.current.error).toMatchObject({ code: 'NETWORK_UNAVAILABLE' }));
  await expect(result.current.confirm()).rejects.toMatchObject({ code: 'REQUEST_FAILED' });
  await act(async () => { await result.current.retryRead(); });
  expect(mockRead).toHaveBeenCalledTimes(2); expect(mockRead).toHaveBeenLastCalledWith(coupleA, 1); expect(mockConfirm).not.toHaveBeenCalled();
});

test('an ended scope can resume a failed local purge by GET but cannot confirm again', async () => {
  mockPending = true;
  mockClient.setQueryData<Bootstrap>(['bootstrap', 1], { ...bootstrap(), version: 2, gate: 'INVITATION', couple: null, invitation: { code: 'B7M4R8' }, separation: { coupleId: coupleA, endedAt: '2026-11-25T22:00:00Z' } });
  mockRead.mockResolvedValue(response('ENDED'));
  const { result } = await renderHook(() => useCoupleSeparation(coupleA), { wrapper });
  await waitFor(() => expect(mockRead).toHaveBeenCalledWith(coupleA, 1));
  await expect(result.current.confirm()).rejects.toMatchObject({ code: 'STALE_SESSION' });
  expect(mockConfirm).not.toHaveBeenCalled();
});

test('a late old-couple failure cannot set the new couple error or busy state', async () => {
  const request = deferred<CoupleSeparationResponse>(); mockConfirm.mockReturnValue(request.promise);
  const view = await renderHook<ReturnType<typeof useCoupleSeparation>, { coupleId: string }>(({ coupleId }) => useCoupleSeparation(coupleId), { wrapper, initialProps: { coupleId: coupleA } });
  let old!: Promise<unknown>;
  await act(async () => { old = view.result.current.confirm().catch(() => undefined); });
  mockClient.setQueryData(['bootstrap', 1], { ...bootstrap(coupleB), version: 2 });
  await view.rerender({ coupleId: coupleB });
  await act(async () => { request.reject(new ApiFailure('NETWORK_UNAVAILABLE')); await old; });
  expect(view.result.current.busy).toBe(false); expect(view.result.current.error).toBeNull();
});

test('a canonical couple switch before rerender already fences an old confirmation', async () => {
  const { result } = await renderHook(() => useCoupleSeparation(coupleA), { wrapper });
  mockClient.setQueryData(['bootstrap', 1], { ...bootstrap(coupleB), version: 2 });
  await expect(result.current.confirm()).rejects.toMatchObject({ code: 'STALE_SESSION' });
  expect(mockConfirm).not.toHaveBeenCalled();
});

test('a pending publication enables only its authorized read without needing an outbox send scope', async () => {
  const { result } = await renderHook(() => useCoupleSeparation(coupleA), { wrapper });
  await act(async () => { mockPending = true; publish(); });
  await waitFor(() => expect(mockRead).toHaveBeenCalledTimes(1));
  expect(result.current.pending).toBe(true); expect(mockConfirm).not.toHaveBeenCalled();
});
