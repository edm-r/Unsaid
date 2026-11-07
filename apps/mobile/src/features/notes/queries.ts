import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { authorNoteResponseSchema, discussionResponseSchema, noteCardResponseSchema, notesPageSchema, type AuthorNoteResponse, type Bootstrap, type DiscussionResponse, type NoteCardResponse, type ScheduleNoteInput } from '@unsaid/contracts';
import { useEffect, useRef } from 'react';
import type { z } from 'zod';
import { ApiFailure, isTemporaryFailure } from '@/api/client';
import { useAuth, useBootstrap } from '@/auth/provider';
import { applyNote, filterDiscussionCards, noteCards, notesKey, reconcileNotes, type NotesData } from './data';

function parsed<T>(schema: z.ZodType<T>, value: unknown, coupleId: string): T {
  const result = schema.safeParse(value);
  if (!result.success || (result.data as { coupleId: string }).coupleId !== coupleId) throw new ApiFailure('INVALID_RESPONSE');
  return result.data;
}

/** Scope every callback to both the session and its server-selected relationship. */
export function useNoteScope(coupleId: string) {
  const { session, snapshot, outbox } = useAuth();
  const client = useQueryClient();
  const bootstrap = useBootstrap();
  const generation = snapshot.generation;
  const revision = outbox.revision();
  const canonical = client.getQueryData<Bootstrap>(['bootstrap', generation]);
  const allowed = !!snapshot.accountId && outbox.allows({ accountId: snapshot.accountId, coupleId, generation }, revision) && snapshot.status === 'signedIn' && bootstrap.data?.gate === 'READY' && bootstrap.data.couple?.id === coupleId && canonical?.gate === 'READY' && canonical.couple?.id === coupleId;
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, [generation, coupleId]);
  const isCurrent = () => {
    const canonical = client.getQueryData<Bootstrap>(['bootstrap', generation]);
    return active.current && !!snapshot.accountId && outbox.allows({ accountId: snapshot.accountId, coupleId, generation }, revision) && session.snapshot().generation === generation && session.snapshot().status === 'signedIn' && canonical?.gate === 'READY' && canonical.couple?.id === coupleId;
  };
  return { session, generation, allowed, isCurrent };
}

export function useNotes(coupleId: string) {
  const scope = useNoteScope(coupleId);
  const { outbox, snapshot } = useAuth();
  const query = useInfiniteQuery({
    queryKey: notesKey(scope.generation, coupleId),
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => {
      if (!scope.isCurrent()) throw new ApiFailure('STALE_SESSION');
      const expectedScope = outbox.scope(); const revision = outbox.revision();
      try {
        const result = await scope.session.request(`/couples/${encodeURIComponent(coupleId)}/notes?limit=20${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`);
        if (!scope.isCurrent()) throw new ApiFailure('STALE_SESSION');
        return parsed(notesPageSchema, result, coupleId);
      } catch (error) {
        await outbox.handleBootstrapFailure(error, scope.generation, expectedScope, revision);
        throw error;
      }
    },
    getNextPageParam: (page) => page.nextCursor,
    enabled: scope.allowed,
    gcTime: 0,
    retry: false,
    refetchInterval: (query) => query.state.error ? 30_000 : 2_000,
    refetchIntervalInBackground: false,
    structuralSharing: (previous, incoming) => filterDiscussionCards(reconcileNotes(previous as NotesData | undefined, incoming as NotesData), id => outbox.allowsDiscussion(id)),
  });
  useEffect(() => {
    if (!snapshot.accountId || !scope.allowed || !query.data) return;
    void outbox.reconcileCards(noteCards(query.data), { generation: scope.generation, accountId: snapshot.accountId, coupleId }).catch(() => undefined);
  }, [outbox, snapshot.accountId, scope.allowed, scope.generation, coupleId, query.data]);
  return query;
}

export function useNoteService(coupleId: string) {
  const scope = useNoteScope(coupleId);
  const client = useQueryClient();
  const base = `/couples/${encodeURIComponent(coupleId)}/notes`;
  const check = () => { if (!scope.isCurrent()) throw new ApiFailure('STALE_SESSION'); };
  async function confirmed(result: AuthorNoteResponse | NoteCardResponse, insert: boolean) {
    check();
    const key = notesKey(scope.generation, coupleId);
    await client.cancelQueries({ queryKey: key });
    check();
    client.setQueryData<NotesData>(key, (data) => applyNote(data, result, insert));
    void client.invalidateQueries({ queryKey: key }).catch(() => undefined);
  }
  return { ...scope,
    async read(noteId: string) {
      check(); const result = await scope.session.request(`${base}/${encodeURIComponent(noteId)}`); check();
      return parsed(authorNoteResponseSchema, result, coupleId);
    },
    async save(noteId: string | undefined, content: string, expectedVersion: number | undefined, key: string) {
      check();
      const value = await scope.session.request(noteId ? `${base}/${encodeURIComponent(noteId)}` : base, {
        method: noteId ? 'PUT' : 'POST', key, body: noteId ? { content, expectedVersion } : { content },
      }); check();
      const result = parsed(authorNoteResponseSchema, value, coupleId);
      await confirmed(result, !noteId); return result;
    },
    async requestShare(noteId: string, key: string) {
      check(); const value = await scope.session.request(`${base}/${encodeURIComponent(noteId)}/share-request`, { method: 'POST', key, body: {} }); check();
      const result = parsed(noteCardResponseSchema, value, coupleId);
      await confirmed(result, false); return result;
    },
    async share(noteId: string, expectedVersion: number, key: string) {
      check(); const value = await scope.session.request(`${base}/${encodeURIComponent(noteId)}/share`, { method: 'POST', key, body: { expectedVersion } }); check();
      const result = parsed(authorNoteResponseSchema, value, coupleId);
      await confirmed(result, false); return result;
    },
    async schedule(noteId: string, input: ScheduleNoteInput, key: string) {
      check(); const value = await scope.session.request(`${base}/${encodeURIComponent(noteId)}/schedule`, { method: 'POST', key, body: input }); check();
      const result = parsed(authorNoteResponseSchema, value, coupleId);
      await confirmed(result, false); return result;
    },
  };
}

export function useDiscussion(coupleId: string, discussionId: string) {
  const scope = useNoteScope(coupleId);
  const { outbox } = useAuth();
  return useQuery({
    queryKey: ['discussion', scope.generation, coupleId, discussionId],
    queryFn: async () => {
      const active = () => scope.isCurrent() && outbox.allowsDiscussion(discussionId);
      if (!active()) throw new ApiFailure('STALE_SESSION');
      const expectedScope = outbox.scope(); const revision = outbox.revision();
      try {
        if (!outbox.snapshot().online) throw new ApiFailure('NETWORK_UNAVAILABLE');
        const value = await scope.session.request(`/couples/${encodeURIComponent(coupleId)}/discussions/${encodeURIComponent(discussionId)}`);
        if (!active()) throw new ApiFailure('STALE_SESSION');
        const response = parsed(discussionResponseSchema, value, coupleId);
        if (response.discussion.id !== discussionId) throw new ApiFailure('INVALID_RESPONSE');
        // This is a real authorized read. A failed local cache write must not
        // hide the online thread, but it must never claim offline readiness.
        await outbox.rememberDiscussion(response, scope.generation).catch(() => undefined);
        if (!active()) throw new ApiFailure('STALE_SESSION');
        return response;
      } catch (error) {
        await outbox.handleDiscussionFailure(error, discussionId, expectedScope, revision);
        if (active() && isTemporaryFailure(error)) {
          const cached = await outbox.loadKnownDiscussion(discussionId).catch(() => null);
          if (active() && cached) return cached;
        }
        throw error;
      }
    },
    enabled: scope.allowed && outbox.allowsDiscussion(discussionId), gcTime: 0, retry: false, networkMode: 'always', refetchOnReconnect: true,
    refetchInterval: (query) => query.state.error ? 30_000 : 2_000,
    refetchIntervalInBackground: false,
    structuralSharing: (previous, incoming) => {
      const old = previous as DiscussionResponse | undefined;
      const next = incoming as DiscussionResponse;
      return old && (old.version > next.version || (old.version === next.version && old.serverNow > next.serverNow)) ? old : next;
    },
  });
}
