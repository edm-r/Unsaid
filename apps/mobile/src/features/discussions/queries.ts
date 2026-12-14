import { useQuery, useQueryClient } from '@tanstack/react-query';
import { messagesPageSchema, type MessagesPage } from '@unsaid/contracts';
import { useIsFocused } from 'expo-router';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ApiFailure, isTemporaryFailure } from '@/api/client';
import { useAuth } from '@/auth/provider';
import { useNoteScope } from '@/features/notes/queries';
import { compareSequence, mergeMessagesPage, messagesKey, reconcileMessagesData, type MessagesData } from './data';

export function useMessages(coupleId: string, discussionId: string, known: boolean) {
  const client = useQueryClient();
  const scope = useNoteScope(coupleId);
  const { outbox, snapshot } = useAuth();
  const focused = useIsFocused();
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState<unknown>(null);
  const loading = useRef(false);
  const current = useRef({ scope, focused });
  useLayoutEffect(() => { current.current = { scope, focused }; });
  const key = messagesKey(scope.generation, coupleId, discussionId);
  const base = `/couples/${encodeURIComponent(coupleId)}/discussions/${encodeURIComponent(discussionId)}/messages`;
  const active = () => current.current.scope.isCurrent() && outbox.allowsDiscussion(discussionId);
  const parse = (value: unknown) => {
    const result = messagesPageSchema.safeParse(value);
    if (!result.success || result.data.coupleId !== coupleId || result.data.discussionId !== discussionId || result.data.items.some(message => message.discussionId !== discussionId)) throw new ApiFailure('INVALID_RESPONSE');
    return result.data;
  };
  const read = async (search: string): Promise<MessagesPage> => {
    if (!active()) throw new ApiFailure('STALE_SESSION');
    const expectedScope = outbox.scope();
    const revision = outbox.revision();
    try {
      const value = await scope.session.request(`${base}?${search}`);
      if (!active()) throw new ApiFailure('STALE_SESSION');
      return parse(value);
    } catch (error) {
      await outbox.handleDiscussionFailure(error, discussionId, expectedScope, revision);
      throw error;
    }
  };
  const query = useQuery({
    queryKey: key,
    enabled: known && focused && scope.allowed && outbox.allowsDiscussion(discussionId),
    gcTime: 0, retry: false,
    queryFn: async () => {
      const previous = client.getQueryData<MessagesData>(key);
      let cursor = previous?.caughtUpThrough;
      let result = previous;
      // A bounded batch lets the UI breathe on a long reconnect. Subsequent
      // foreground reads continue from the contiguous cursor, never an ACK jump.
      for (let batch = 0; batch < 5; batch++) {
        const page = await read(cursor === undefined ? 'limit=30' : `after=${encodeURIComponent(cursor)}&limit=100`);
        if (!active()) throw new ApiFailure('STALE_SESSION');
        const latest = client.getQueryData<MessagesData>(key);
        result = mergeMessagesPage(latest ?? result, page, cursor === undefined ? 'initial' : 'after');
        // Publish only authenticated, current-scoped data, allowing a concurrent
        // outbox ACK to reconcile while another replay page is being fetched.
        client.setQueryData(key, result);
        if (cursor === undefined || !page.hasMore) break;
        if (!page.nextAfter || compareSequence(page.nextAfter, cursor) <= 0) throw new ApiFailure('INVALID_RESPONSE');
        cursor = page.nextAfter;
        if (!current.current.focused) break;
      }
      if (!result) throw new ApiFailure('INVALID_RESPONSE');
      return result;
    },
    refetchInterval: query => query.state.error ? 30_000 : 5_000,
    refetchIntervalInBackground: false,
    structuralSharing: (old, incoming) => reconcileMessagesData(old as MessagesData | undefined, incoming as MessagesData),
  });
  useEffect(() => {
    if (!snapshot.accountId || !scope.allowed || !query.data || !outbox.allowsDiscussion(discussionId)) return;
    void outbox.reconcileMessages(query.data.items, { generation: scope.generation, accountId: snapshot.accountId, coupleId }).catch(() => undefined);
  }, [outbox, snapshot.accountId, scope.allowed, scope.generation, coupleId, discussionId, query.data]);

  async function loadOlder() {
    const data = client.getQueryData<MessagesData>(key);
    if (!data?.nextBefore || loading.current || !active()) return;
    loading.current = true; setLoadingOlder(true); setOlderError(null);
    try {
      const page = await read(`before=${encodeURIComponent(data.nextBefore)}&limit=30`);
      if (active()) client.setQueryData<MessagesData>(key, previous => mergeMessagesPage(previous, page, 'before'));
    } catch (error) { if (active() && !isTemporaryFailure(error)) setOlderError(error); }
    finally { loading.current = false; if (current.current.scope.isCurrent()) setLoadingOlder(false); }
  }
  return { ...query, loadOlder, loadingOlder, olderError };
}
