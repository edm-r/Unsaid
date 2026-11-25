import { QueryClient, QueryClientProvider, focusManager, onlineManager } from '@tanstack/react-query';
import { act, render } from '@testing-library/react-native';
import { noteInvalidation, useNotesRealtime } from '../src/features/notes/realtime';

type Listener = (...args: unknown[]) => void;
type SocketOptions = { auth: (callback: (value: unknown) => void) => void };
const mockSockets: ReturnType<typeof mockMakeSocket>[] = [];
function mockMakeSocket(options: SocketOptions) {
  const listeners = new Map<string, Listener>();
  const socket = { connected: false, options,
    on: jest.fn((name: string, callback: Listener) => { listeners.set(name, callback); }),
    connect: jest.fn(), disconnect: jest.fn(() => { socket.connected = false; }),
    removeAllListeners: jest.fn(() => listeners.clear()),
    event: (name: string, ...args: unknown[]) => { if (name === 'connect') socket.connected = true; listeners.get(name)?.(...args); },
    listener: (name: string) => listeners.get(name),
  };
  return socket;
}
jest.mock('socket.io-client', () => ({ io: (_url: string, options: SocketOptions) => { const socket = mockMakeSocket(options); mockSockets.push(socket); return socket; } }));
const coupleId = 'ad41ca72-de1d-4fd2-b285-41dd75dfd92e';
const otherCouple = '281f9501-dd31-4611-9438-0938536cf216';
let mockGeneration = 1;
let mockAllowed = true;
let mockCurrent = true;
const mockCredential = jest.fn();
const mockSession = { realtimeCredential: mockCredential };
const mockReadClosure = jest.fn();
const mockReadSeparation = jest.fn();
const mockReconcileClosures = jest.fn(async () => undefined);
const mockOutbox = { readDiscussionClosure: mockReadClosure, readCoupleSeparation: mockReadSeparation, reconcileDiscussionClosures: mockReconcileClosures };
jest.mock('../src/auth/provider', () => ({ useAuth: () => ({ outbox: mockOutbox }) }));
jest.mock('../src/features/notes/queries', () => ({ useNoteScope: () => {
  const generation = mockGeneration;
  return { session: mockSession, generation, allowed: mockAllowed, isCurrent: () => mockCurrent && generation === mockGeneration };
} }));
function Harness({ couple = coupleId }: { couple?: string }) { useNotesRealtime(couple); return null; }
let client: QueryClient;
const view = (couple = coupleId) => <QueryClientProvider client={client}><Harness couple={couple} /></QueryClientProvider>;
const socket = () => mockSockets.at(-1)!;
beforeEach(() => {
  jest.useFakeTimers(); mockGeneration = 1; mockAllowed = true; mockCurrent = true; mockSockets.length = 0;
  mockCredential.mockReset().mockResolvedValue('synthetic-token'); focusManager.setFocused(true); onlineManager.setOnline(true);
  mockReadClosure.mockReset(); mockReadSeparation.mockReset().mockResolvedValue(undefined); mockReconcileClosures.mockClear();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => { client.clear(); jest.useRealTimers(); });

test('invalidation accepts only a newer version in the exact couple, without extra fields', () => {
  expect(noteInvalidation({ coupleId, version: 2 }, coupleId, 1)).toBe(2);
  for (const value of [{ coupleId, version: 1 }, { coupleId: otherCouple, version: 2 }, { coupleId, version: 2, content: 'PRIVATE_SENTINEL' }, { coupleId, version: -1 }, { coupleId, version: 2.5 }]) {
    expect(noteInvalidation(value, coupleId, 1)).toBeNull();
  }
});
test('background/offline disconnect; foreground/online reconnect and reread authoritative REST', async () => {
  const invalidate = jest.spyOn(client, 'invalidateQueries');
  const mounted = await render(view()); expect(mockSockets).toHaveLength(1);
  await act(async () => socket().event('connect')); invalidate.mockClear();
  const first = socket(); await act(async () => focusManager.setFocused(false));
  expect(first.disconnect).toHaveBeenCalled();
  await act(async () => { await jest.advanceTimersByTimeAsync(60_000); }); expect(mockSockets).toHaveLength(1);
  await act(async () => focusManager.setFocused(true)); expect(mockSockets).toHaveLength(2); expect(invalidate).toHaveBeenCalledTimes(5);
  const second = socket(); await act(async () => onlineManager.setOnline(false)); expect(second.disconnect).toHaveBeenCalled();
  await act(async () => onlineManager.setOnline(true)); expect(mockSockets).toHaveLength(3);
  await mounted.unmount(); expect(socket().disconnect).toHaveBeenCalled();
});
test('newer same-couple events invalidate notes/discussion/messages/bootstrap once; stale or private payloads do nothing', async () => {
  const invalidate = jest.spyOn(client, 'invalidateQueries');
  await render(view()); await act(async () => socket().event('connect')); invalidate.mockClear();
  await act(async () => socket().event('notes:changed', { coupleId, version: 4 })); expect(invalidate).toHaveBeenCalledTimes(5);
  invalidate.mockClear();
  for (const value of [{ coupleId, version: 4 }, { coupleId, version: 3 }, { coupleId: otherCouple, version: 5 }, { coupleId, version: 5, excerpt: 'PRIVATE_SENTINEL' }]) {
    await act(async () => socket().event('notes:changed', value));
  }
  expect(invalidate).not.toHaveBeenCalled();
  mockCurrent = false;
  await act(async () => socket().event('notes:changed', { coupleId, version: 6 })); expect(invalidate).not.toHaveBeenCalled();
});
test('late credentials/events from an old generation cannot authenticate or invalidate a new session', async () => {
  let resolve!: (value: string) => void;
  mockCredential.mockImplementationOnce(() => new Promise<string>((yes) => { resolve = yes; }));
  const invalidate = jest.spyOn(client, 'invalidateQueries');
  const mounted = await render(view()); const old = socket(); const callback = jest.fn();
  old.options.auth(callback); const late = old.listener('notes:changed')!;
  mockGeneration = 2; await mounted.rerender(view()); invalidate.mockClear();
  await act(async () => { resolve('old-synthetic-token'); late({ coupleId, version: 10 }); });
  expect(callback).not.toHaveBeenCalled(); expect(invalidate).not.toHaveBeenCalled(); expect(old.disconnect).toHaveBeenCalled();
  const currentCallback = jest.fn(); await act(async () => socket().options.auth(currentCallback));
  expect(mockCredential).toHaveBeenLastCalledWith(2);
  expect(currentCallback).toHaveBeenCalledWith({ coupleId, accessToken: 'synthetic-token' });
});
test('connection failure retries with a bound and never reconnects after unmount', async () => {
  const mounted = await render(view());
  await act(async () => socket().event('connect_error')); await act(async () => socket().event('connect_error'));
  await act(async () => { await jest.advanceTimersByTimeAsync(999); }); expect(mockSockets).toHaveLength(1);
  await act(async () => { await jest.advanceTimersByTimeAsync(1); }); expect(mockSockets).toHaveLength(2);
  await act(async () => socket().event('connect_error')); await mounted.unmount();
  await act(async () => { await jest.advanceTimersByTimeAsync(60_000); }); expect(mockSockets).toHaveLength(2);
});
test('denied scope does not open a socket or refresh private queries', async () => {
  mockAllowed = false; const invalidate = jest.spyOn(client, 'invalidateQueries');
  await render(view()); expect(mockSockets).toHaveLength(0); expect(invalidate).not.toHaveBeenCalled();
});

test('couple END hints perform an authorized GET only for this mounted relationship', async () => {
  const mounted = await render(view());
  await act(async () => socket().event('connect'));
  for (const payload of [{ coupleId: otherCouple, state: 'ENDED' }, { coupleId, state: 'ENDED', code: 'PRIVATE' }, { coupleId, state: 'LINKED' }])
    await act(async () => socket().event('couples:lifecycle', payload));
  expect(mockReadSeparation).not.toHaveBeenCalled();
  await act(async () => socket().event('couples:lifecycle', { coupleId, state: 'ENDED' }));
  expect(mockReadSeparation).toHaveBeenCalledTimes(1); expect(mockReadSeparation).toHaveBeenCalledWith(coupleId, 1);
  const late = socket().listener('couples:lifecycle')!;
  await mounted.unmount();
  await act(async () => late({ coupleId, state: 'ENDED' }));
  expect(mockReadSeparation).toHaveBeenCalledTimes(1);
});

test('message events invalidate only an exact current thread, reject content-bearing payloads and ignore old-session callbacks', async () => {
  const invalidate = jest.spyOn(client, 'invalidateQueries');
  const mounted = await render(view());
  const discussionId = '281f9501-dd31-4611-9438-0938536cf217';
  await act(async () => socket().event('connect'));
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['messages', 1, coupleId] });
  invalidate.mockClear();
  const payload = { coupleId, discussionId, lastSequence: '9007199254740993' };
  await act(async () => socket().event('messages:changed', payload));
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['messages', 1, coupleId, discussionId] });
  invalidate.mockClear();
  await act(async () => {
    socket().event('messages:changed', { ...payload, content: 'PRIVATE_SENTINEL' });
    socket().event('messages:changed', { ...payload, coupleId: otherCouple });
  });
  expect(invalidate).not.toHaveBeenCalled();
  const late = socket().listener('messages:changed')!;
  mockGeneration = 2; await mounted.rerender(view()); invalidate.mockClear();
  await act(async () => late(payload));
  expect(invalidate).not.toHaveBeenCalled();
});

test('a lifecycle hint triggers only an authenticated scoped read; malformed hints cannot create deletion', async () => {
  const discussionId = '281f9501-dd31-4611-9438-0938536cf217';
  const result = { coupleId, discussionId, serverNow: '2026-11-10T12:00:00.000Z', closure: { state: 'DELETED', consentVersion: 1 } };
  mockReadClosure.mockResolvedValue(result);
  await render(view()); await act(async () => socket().event('connect'));
  for (const hint of [{ coupleId: otherCouple, discussionId }, { coupleId, discussionId, state: 'DELETED' }, { coupleId, discussionId: 'invalid' }]) {
    await act(async () => socket().event('discussions:lifecycle', hint));
  }
  expect(mockReadClosure).not.toHaveBeenCalled();
  expect(client.getQueryData(['closure', 1, coupleId, discussionId])).toBeUndefined();
  await act(async () => socket().event('discussions:lifecycle', { coupleId, discussionId }));
  expect(mockReadClosure).toHaveBeenCalledTimes(1); expect(mockReadClosure).toHaveBeenCalledWith(discussionId);
  expect(client.getQueryData(['closure', 1, coupleId, discussionId])).toEqual(result);
});

test('a lifecycle read completing after the generation changes cannot populate the new or old cache', async () => {
  const discussionId = '281f9501-dd31-4611-9438-0938536cf217';
  let resolve!: (value: unknown) => void;
  mockReadClosure.mockImplementationOnce(() => new Promise(yes => { resolve = yes; }));
  const mounted = await render(view()); await act(async () => socket().event('connect'));
  await act(async () => socket().event('discussions:lifecycle', { coupleId, discussionId }));
  mockGeneration = 2; await mounted.rerender(view());
  await act(async () => resolve({ coupleId, discussionId, serverNow: '2026-11-10T12:00:00.000Z', closure: { state: 'DELETED', consentVersion: 1 } }));
  expect(client.getQueryData(['closure', 1, coupleId, discussionId])).toBeUndefined();
  expect(client.getQueryData(['closure', 2, coupleId, discussionId])).toBeUndefined();
});

test('known-thread reconciliation continues periodically only while the current scope is foreground and online', async () => {
  const mounted = await render(view());
  expect(mockReconcileClosures).toHaveBeenCalledTimes(1);
  await act(async () => { await jest.advanceTimersByTimeAsync(15_000); });
  expect(mockReconcileClosures).toHaveBeenCalledTimes(2);
  await act(async () => focusManager.setFocused(false));
  await act(async () => { await jest.advanceTimersByTimeAsync(45_000); });
  expect(mockReconcileClosures).toHaveBeenCalledTimes(2);
  await act(async () => focusManager.setFocused(true));
  expect(mockReconcileClosures).toHaveBeenCalledTimes(3);
  await mounted.unmount();
  await act(async () => { await jest.advanceTimersByTimeAsync(15_000); });
  expect(mockReconcileClosures).toHaveBeenCalledTimes(3);
});
