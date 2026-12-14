import { useQuery, useQueryClient } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';
import { useIsFocused } from 'expo-router';
import { useLayoutEffect, useRef, useState } from 'react';
import { CLOSURE_CONSENT_VERSION, type ClosureResponse } from '@unsaid/contracts';
import { ApiFailure } from '@/api/client';
import { useAuth } from '@/auth/provider';
import { useNoteScope } from '@/features/notes/queries';
import { useOutbox } from '@/features/outbox/provider';

export const closureKey = (generation: number, coupleId: string, discussionId: string) => ['closure', generation, coupleId, discussionId] as const;

/** Within one account/relationship a recorded agreement, and deletion, never reverse. */
export function reconcileClosure(previous: ClosureResponse | undefined, next: ClosureResponse): ClosureResponse {
  if (!previous) return next;
  if (previous.coupleId !== next.coupleId || previous.discussionId !== next.discussionId) throw new ApiFailure('INVALID_RESPONSE');
  if (previous.closure.state === 'DELETED') return previous;
  if (next.closure.state === 'DELETED') return next;
  if (previous.closure.state === 'PENDING') {
    if (next.closure.state === 'OPEN' || previous.closure.ownConsent && !next.closure.ownConsent) return previous;
    if (!previous.closure.ownConsent && next.closure.ownConsent) return next;
  }
  return previous.serverNow > next.serverNow ? previous : next;
}

/** Only GET is automatic. A consent never enters the durable send outbox. */
export function useDiscussionClosure(coupleId: string, discussionId: string, known: boolean) {
  const { outbox } = useAuth();
  const scope = useNoteScope(coupleId);
  const queue = useOutbox();
  const client = useQueryClient();
  const focused = useIsFocused();
  const identity = `${scope.generation}:${coupleId}:${discussionId}`;
  const action = useRef({ identity, key: null as string | null, submitting: false });
  useLayoutEffect(() => {
    if (action.current.identity !== identity) action.current = { identity, key: null, submitting: false };
  }, [identity]);
  const [actionState, setActionState] = useState<{ identity: string; busy: boolean; error?: unknown }>({ identity, busy: false });
  const busy = actionState.identity === identity && actionState.busy;
  const error = actionState.identity === identity ? actionState.error : undefined;
  const key = closureKey(scope.generation, coupleId, discussionId);
  const query = useQuery({
    queryKey: key,
    enabled: known && scope.allowed && focused && queue.online && !outbox.discussionWasClosed(discussionId),
    gcTime: 0, retry: false, networkMode: 'always', refetchInterval: 2_000, refetchIntervalInBackground: false,
    queryFn: async () => {
      if (!scope.isCurrent()) throw new ApiFailure('STALE_SESSION');
      const result = await outbox.readDiscussionClosure(discussionId);
      if (!scope.isCurrent()) throw new ApiFailure('STALE_SESSION');
      return result;
    },
    structuralSharing: (old, next) => reconcileClosure(old as ClosureResponse | undefined, next as ClosureResponse),
  });
  async function confirm() {
    const owned = action.current;
    const current = () => action.current === owned && owned.identity === identity && scope.isCurrent();
    if (!current()) throw new ApiFailure('STALE_SESSION');
    if (owned.submitting) throw new ApiFailure('REQUEST_FAILED');
    if (!scope.isCurrent() || !outbox.allowsDiscussion(discussionId)) throw new ApiFailure('STALE_SESSION');
    if (!outbox.snapshot().online) throw new ApiFailure('NETWORK_UNAVAILABLE');
    const expectedScope = outbox.scope(); const revision = outbox.revision();
    owned.key ??= randomUUID();
    owned.submitting = true; setActionState({ identity, busy: true });
    const accept = async (value: unknown) => {
      if (!current()) throw new ApiFailure('STALE_SESSION');
      const result = await outbox.acceptDiscussionClosure(value, discussionId, expectedScope, revision);
      if (!current()) throw new ApiFailure('STALE_SESSION');
      client.setQueryData<ClosureResponse>(key, previous => reconcileClosure(previous, result));
      return result;
    };
    try {
      const value = await scope.session.request(`/couples/${encodeURIComponent(coupleId)}/discussions/${encodeURIComponent(discussionId)}/closure`, {
        method: 'POST', key: owned.key, body: { consentVersion: CLOSURE_CONSENT_VERSION, confirmDeletion: true },
      });
      return await accept(value);
    } catch (failure) {
      // An ACK can be lost after acceptance. Read the actual state without
      // repeating the consent, then retain the same UUID for an explicit retry.
      if (current()) {
        const result = await outbox.readDiscussionClosure(discussionId, expectedScope, revision).catch(() => null);
        if (result && current()) {
          await accept(result);
          if (result.closure.state === 'DELETED' || result.closure.state === 'PENDING' && result.closure.ownConsent) return result;
        }
        await outbox.handleDiscussionFailure(failure, discussionId, expectedScope, revision);
        if (current()) setActionState({ identity, busy: true, error: failure });
      }
      throw failure;
    } finally {
      owned.submitting = false;
      if (current()) setActionState(previous => previous.identity === identity ? { ...previous, busy: false } : previous);
    }
  }
  return { ...query, confirm, busy, confirmationError: error,
    clearConfirmationError: () => setActionState(previous => previous.identity === identity ? { ...previous, error: undefined } : { identity, busy: false }) };
}
