import { act, renderHook } from '@testing-library/react-native';

let mockCurrent = true;
let mockGeneration = 0;
let mockReset = true;
const mockAllowed = jest.fn(() => true);
const mockRead = jest.fn();
const mockResetQueries = jest.fn(() => new Promise<void>(() => undefined));
let mockOptions: {
  queryFn: (value: { pageParam: string | null }) => Promise<unknown>;
  queryKey: readonly unknown[];
  networkMode: string;
  enabled: boolean;
};
jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ resetQueries: mockResetQueries }),
  useInfiniteQuery: (options: { select: (value: unknown) => unknown }) => {
    mockOptions = options as typeof options & typeof mockOptions;
    return { data: options.select({ pages: [{ items: [{ id: 'cached-card', discussionId: 'visited-thread' }], nextCursor: null, resetCursor: mockReset }], pageParams: [null] }) };
  },
}));
jest.mock('../src/auth/provider', () => ({ useAuth: () => ({ outbox: { listKnownDiscussions: mockRead, allowsDiscussion: mockAllowed } }) }));
jest.mock('../src/features/outbox/provider', () => ({ useOutbox: jest.fn() }));
jest.mock('../src/features/notes/queries', () => ({ useNoteScope: () => ({
  generation: mockGeneration, allowed: true, isCurrent: () => mockCurrent,
}) }));
import { useKnownDiscussions } from '../src/features/discussions/known';

beforeEach(() => { mockCurrent = true; mockGeneration = 0; mockReset = true; mockAllowed.mockReturnValue(true); mockResetQueries.mockClear(); });

it('resets a missing anchor only once while reset/refetch remains in flight across scope-object rerenders', async () => {
  const rendered = await renderHook(() => useKnownDiscussions('couple', true));
  expect(mockResetQueries).toHaveBeenCalledTimes(1);
  for (let i = 0; i < 4; i++) await rendered.rerender({});
  expect(mockResetQueries).toHaveBeenCalledTimes(1);
  expect(mockOptions.queryKey).toEqual(['known-discussions', 0, 'couple']);
  expect(mockOptions.networkMode).toBe('always');
  await act(async () => { mockReset = false; await rendered.rerender({}); });
  await act(async () => { mockReset = true; await rendered.rerender({}); });
  expect(mockResetQueries).toHaveBeenCalledTimes(2);
});

it('filters cached cards immediately after a mounted denial or session invalidation', async () => {
  mockReset = false;
  const rendered = await renderHook(() => useKnownDiscussions('couple', true));
  expect(rendered.result.current.data?.pages[0].items).toHaveLength(1);
  await act(async () => { mockAllowed.mockReturnValue(false); await rendered.rerender({}); });
  expect(rendered.result.current.data?.pages[0].items).toEqual([]);
  await act(async () => { mockAllowed.mockReturnValue(true); mockCurrent = false; await rendered.rerender({}); });
  expect(rendered.result.current.data?.pages[0].items).toEqual([]);
});

it('never publishes a local read that completes after its scope is invalidated', async () => {
  mockReset = false;
  await renderHook(() => useKnownDiscussions('couple', true));
  let resolve!: (value: unknown) => void;
  mockRead.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  const result = mockOptions.queryFn({ pageParam: null });
  mockCurrent = false; resolve({ items: [], nextCursor: null });
  await expect(result).rejects.toMatchObject({ code: 'STALE_SESSION' });
});
