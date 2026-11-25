import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react-native';
import type { Bootstrap } from '@unsaid/contracts';
import * as Clipboard from 'expo-clipboard';
import type { PropsWithChildren } from 'react';
import { useCopyInvitation } from '../src/features/onboarding/copy-invitation';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
let mockClient: QueryClient;
let mockData: Bootstrap;
let mockSnapshot = { status: 'signedIn', generation: 1, accountId: 'self' };
const mockRequest = jest.fn();
const mockAccept = jest.fn();
jest.mock('../src/auth/provider', () => ({ useAuth: () => ({ session: { snapshot: () => mockSnapshot, request: mockRequest }, snapshot: mockSnapshot, outbox: { acceptBootstrap: mockAccept } }), useBootstrap: () => ({ data: mockData }) }));
function wrapper({ children }: PropsWithChildren) { return <QueryClientProvider client={mockClient}>{children}</QueryClientProvider>; }
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(yes => { resolve = yes; }); return { promise, resolve }; }
beforeEach(() => {
  mockClient = new QueryClient(); mockSnapshot = { status: 'signedIn', generation: 1, accountId: 'self' };
  mockData = { self: { id: 'self', email: 'self@example.test' }, serverNow: '2026-11-25T22:00:00Z', version: 1, gate: 'INVITATION', couple: null, invitation: { code: 'B7M4R8' } };
  mockClient.setQueryData(['bootstrap', 1], mockData); mockRequest.mockReset(); mockRequest.mockResolvedValue(mockData);
  mockAccept.mockReset(); mockAccept.mockImplementation(async (next: Bootstrap, generation: number) => { mockClient.setQueryData(['bootstrap', generation], next); return next; });
  jest.mocked(Clipboard.setStringAsync).mockReset().mockResolvedValue(true);
});
afterEach(() => mockClient.clear());

test('copy is explicit and uses only the current code after an authenticated read', async () => {
  const { result } = await renderHook(() => useCopyInvitation('B7M4R8'), { wrapper });
  expect(mockRequest).not.toHaveBeenCalled();
  await act(async () => { await result.current.copy(); });
  expect(mockRequest).toHaveBeenCalledWith('/me/bootstrap'); expect(Clipboard.setStringAsync).toHaveBeenCalledWith('B7M4R8'); expect(result.current.copied).toBe(true);
});

test.each(['version', 'code', 'couple', 'session'] as const)('a changed canonical %s before the GET returns prevents the old clipboard write', async (kind) => {
  const request = deferred<Bootstrap>(); mockRequest.mockReturnValue(request.promise);
  const { result } = await renderHook(() => useCopyInvitation('B7M4R8'), { wrapper });
  let copy!: Promise<void>;
  await act(async () => { copy = result.current.copy(); });
  if (kind === 'session') mockSnapshot = { ...mockSnapshot, generation: 2 };
  else mockClient.setQueryData(['bootstrap', 1], { ...mockData, ...(kind === 'version' ? { version: 2 } : kind === 'code' ? { invitation: { code: 'N9T6W3' } } : { couple: { id: 'next' } }) });
  await act(async () => { request.resolve(mockData); await copy; });
  expect(Clipboard.setStringAsync).not.toHaveBeenCalled(); expect(mockAccept).not.toHaveBeenCalled(); expect(result.current.copied).toBe(false);
});

test('the fresh GET can replace an old invitation but never copies that old code', async () => {
  mockRequest.mockResolvedValue({ ...mockData, version: 2, invitation: { code: 'N9T6W3' } });
  const { result } = await renderHook(() => useCopyInvitation('B7M4R8'), { wrapper });
  await act(async () => { await result.current.copy(); });
  expect(mockAccept).toHaveBeenCalledTimes(1); expect(Clipboard.setStringAsync).not.toHaveBeenCalled();
});

test('unmounting during the authenticated read cannot copy or publish feedback', async () => {
  const request = deferred<Bootstrap>(); mockRequest.mockReturnValue(request.promise);
  const view = await renderHook(() => useCopyInvitation('B7M4R8'), { wrapper }); let copy!: Promise<void>;
  await act(async () => { copy = view.result.current.copy(); }); await view.unmount();
  await act(async () => { request.resolve(mockData); await copy; });
  expect(Clipboard.setStringAsync).not.toHaveBeenCalled(); expect(mockAccept).not.toHaveBeenCalled();
});

test('duplicate copy touches do not issue concurrent reads', async () => {
  const request = deferred<Bootstrap>(); mockRequest.mockReturnValue(request.promise);
  const { result } = await renderHook(() => useCopyInvitation('B7M4R8'), { wrapper }); let copy!: Promise<void>;
  await act(async () => { copy = result.current.copy(); await result.current.copy(); });
  expect(mockRequest).toHaveBeenCalledTimes(1);
  await act(async () => { request.resolve(mockData); await copy; });
  expect(Clipboard.setStringAsync).toHaveBeenCalledTimes(1);
});
