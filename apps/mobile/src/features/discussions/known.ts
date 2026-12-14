import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useIsFocused } from 'expo-router';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { ApiFailure } from '@/api/client';
import { useAuth } from '@/auth/provider';
import { useNoteScope } from '@/features/notes/queries';
import { useOutbox } from '@/features/outbox/provider';

/** Only previously authorized, consulted threads; local pages never contain the note body. */
export function useKnownDiscussions(coupleId: string, enabledFallback: boolean) {
  const { outbox } = useAuth();
  const scope = useNoteScope(coupleId);
  const focused = useIsFocused();
  const client = useQueryClient();
  useOutbox(); // Subscribe to mounted denial/purge changes even when SQLite pages have not changed.
  const key = useMemo(() => ['known-discussions', scope.generation, coupleId] as const, [scope.generation, coupleId]);
  const guard = useRef(scope.isCurrent);
  const resetting = useRef(false);
  useLayoutEffect(() => { guard.current = scope.isCurrent; });
  useLayoutEffect(() => { resetting.current = false; }, [key]);
  const query = useInfiniteQuery({
    queryKey: key,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => {
      if (!scope.isCurrent()) throw new ApiFailure('STALE_SESSION');
      const page = await outbox.listKnownDiscussions(coupleId, pageParam ?? undefined);
      if (!scope.isCurrent()) throw new ApiFailure('STALE_SESSION');
      return page;
    },
    getNextPageParam: page => page.resetCursor ? undefined : page.nextCursor ?? undefined,
    enabled: enabledFallback && focused && scope.allowed,
    networkMode: 'always', gcTime: 0, retry: false, refetchOnReconnect: true,
    select: data => ({ ...data, pages: data.pages.map(page => ({ ...page,
      items: scope.isCurrent() ? page.items.filter(card => !!card.discussionId && outbox.allowsDiscussion(card.discussionId)) : [],
    })) }),
  });
  const reset = query.data?.pages.some(page => page.resetCursor) === true;
  useEffect(() => {
    if (!reset) { resetting.current = false; return; }
    if (resetting.current || !guard.current()) return;
    resetting.current = true;
    void client.resetQueries({ queryKey: key, exact: true }).catch(() => { resetting.current = false; });
  }, [reset, client, key]);
  return query;
}
