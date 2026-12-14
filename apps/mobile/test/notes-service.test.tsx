import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { PropsWithChildren } from 'react';
import { ApiFailure } from '../src/api/client';
import { useNoteService, useNotes } from '../src/features/notes/queries';
import { notesKey } from '../src/features/notes/data';
import { author, bootstrap as mockBootstrap, coupleId, deferred, noteId, now, otherCouple, page, partner } from './notes-fixtures';

const mockRequest = jest.fn();
let mockGeneration = 1;
jest.mock('../src/auth/provider', () => ({
  useAuth: () => ({ snapshot: { status: 'signedIn', generation: mockGeneration, accountId: mockBootstrap.self.id }, session: { request: mockRequest, snapshot: () => ({ status: 'signedIn', generation: mockGeneration }) }, outbox: {
    revision: () => 0, allows: () => true, allowsDiscussion: () => true,
    scope: () => ({ accountId: mockBootstrap.self.id, coupleId: mockBootstrap.couple!.id, generation: mockGeneration }),
    handleBootstrapFailure: async () => undefined, reconcileCards: async () => undefined,
  } }),
  useBootstrap: () => ({ data: mockBootstrap }),
}));
let client: QueryClient;
function wrapper({ children }: PropsWithChildren) { return <QueryClientProvider client={client}>{children}</QueryClientProvider>; }
beforeEach(() => { mockGeneration = 1; client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); client.setQueryData(['bootstrap', 1], mockBootstrap); client.setQueryData(notesKey(1, coupleId), { pages: [page()], pageParams: [null] }); });
afterEach(() => client.clear());

test.each(['read', 'save', 'request', 'share', 'schedule'] as const)('a %s completed after unmount cannot retain a private result or update the collection', async (kind) => {
  const delayed = deferred<unknown>(); mockRequest.mockReturnValue(delayed.promise);
  const { result, unmount } = await renderHook(() => useNoteService(coupleId), { wrapper });
  const initial = client.getQueryData(notesKey(1, coupleId));
  const operation = kind === 'read' ? result.current.read(noteId) : kind === 'save' ? result.current.save(undefined, 'Texte', undefined, 'key') : kind === 'share' ? result.current.share(noteId, 1, 'key') : kind === 'schedule' ? result.current.schedule(noteId, { expectedVersion: 1, localDateTime: '2026-11-05T20:00', timeZone: 'Europe/Paris', offsetMinutes: 60, revealAt: '2026-11-05T19:00:00.000Z' }, 'key') : result.current.requestShare(noteId, 'key');
  const failure = operation.catch((error: unknown) => error);
  await unmount();
  await act(async () => delayed.resolve(kind === 'request' ? { coupleId, version: 2, serverNow: now, note: partner } : author()));
  expect(await failure).toMatchObject({ code: 'STALE_SESSION' });
  expect(client.getQueryData(notesKey(1, coupleId))).toBe(initial);
});
test('a changed canonical couple invalidates a pending save before the old screen rerenders', async () => {
  const delayed = deferred<unknown>(); mockRequest.mockReturnValue(delayed.promise);
  const { result } = await renderHook(() => useNoteService(coupleId), { wrapper });
  const pending = result.current.save(undefined, 'Texte', undefined, 'key').catch((error: unknown) => error);
  client.setQueryData(['bootstrap', 1], { ...mockBootstrap, couple: { ...mockBootstrap.couple!, id: otherCouple } });
  await act(async () => delayed.resolve(author()));
  expect(await pending).toBeInstanceOf(ApiFailure);
  expect(client.getQueryData(notesKey(1, coupleId))).toEqual({ pages: [page()], pageParams: [null] });
});
test('a confirmed request updates only the existing partner card and rejects unexpected private fields', async () => {
  client.setQueryData(notesKey(1, coupleId), { pages: [page([partner], 1)], pageParams: [null] });
  const { result } = await renderHook(() => useNoteService(coupleId), { wrapper });
  mockRequest.mockResolvedValueOnce({ coupleId, version: 2, serverNow: now, note: { ...partner, content: 'NEVER DISPLAY' } });
  await expect(result.current.requestShare(noteId, 'one')).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  mockRequest.mockResolvedValueOnce({ coupleId, version: 2, serverNow: now, note: { ...partner, shareRequest: { status: 'PENDING', requestedAt: now } } });
  await act(async () => { await result.current.requestShare(noteId, 'two'); });
  expect(client.getQueryData(notesKey(1, coupleId))).toMatchObject({ pages: [{ items: [{ shareRequest: { status: 'PENDING' } }] }] });
});
test('the live list loads subsequent pages using only its server cursor and rejects leaked partner content', async () => {
  client.removeQueries({ queryKey: notesKey(1, coupleId) });
  const older = { ...partner, id: '7c6373b3-4aa4-4d4c-91a3-b97aff41a623' };
  mockRequest.mockReset().mockResolvedValueOnce({ ...page([partner], 1), nextCursor: noteId }).mockResolvedValueOnce(page([older], 1));
  const { result } = await renderHook(() => useNotes(coupleId), { wrapper });
  await waitFor(() => expect(result.current.hasNextPage).toBe(true));
  await act(async () => { await result.current.fetchNextPage(); });
  expect(mockRequest).toHaveBeenLastCalledWith(`/couples/${coupleId}/notes?limit=20&cursor=${noteId}`);
  await waitFor(() => expect(result.current.data!.pages).toHaveLength(2));
  expect(result.current.hasNextPage).toBe(false);
  expect(result.current.error).toBeNull();
  mockRequest.mockResolvedValue({ ...page([{ ...partner, content: 'PRIVATE' } as unknown as typeof partner], 2) });
  await act(async () => { await result.current.refetch(); });
  await waitFor(() => expect(result.current.error).toMatchObject({ code: 'INVALID_RESPONSE' }));
  expect(result.current.data!.pages[0].items[0]).not.toHaveProperty('content');
});
