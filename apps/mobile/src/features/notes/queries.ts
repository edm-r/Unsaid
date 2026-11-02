import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { authorNoteResponseSchema, noteCardResponseSchema, notesPageSchema, type AuthorNoteResponse, type Bootstrap, type NoteCardResponse } from '@unsaid/contracts';
import { useEffect, useRef } from 'react';
import type { z } from 'zod';
import { ApiFailure } from '@/api/client';
import { useAuth, useBootstrap } from '@/auth/provider';
import { applyNote, noteCards, notesKey, reconcileNotes, type NotesData } from './data';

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
      const result = await scope.session.request(`/couples/${encodeURIComponent(coupleId)}/notes?limit=20${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`);
      if (!scope.isCurrent()) throw new ApiFailure('STALE_SESSION');
      return parsed(notesPageSchema, result, coupleId);
    },
    getNextPageParam: (page) => page.nextCursor,
    enabled: scope.allowed,
    gcTime: 0,
    retry: false,
    refetchInterval: (query) => query.state.error ? 30_000 : 2_000,
    refetchIntervalInBackground: false,
    structuralSharing: (previous, incoming) => reconcileNotes(previous as NotesData | undefined, incoming as NotesData),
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
  };
}
