import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Bootstrap } from '@unsaid/contracts';
import { useIsFocused } from 'expo-router';
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ApiFailure } from '@/api/client';
import { useAuth } from '@/auth/provider';

export function useSeparationPending(coupleId: string | null) {
  const { outbox } = useAuth();
  useSyncExternalStore(outbox.subscribe, outbox.snapshot, outbox.snapshot);
  return !!coupleId && outbox.separationPending(coupleId);
}

/** The coordinator owns the durable UUID and reconciliation; only this explicit action can POST. */
export function useCoupleSeparation(coupleId: string | null) {
  const { session, snapshot, outbox } = useAuth();
  const environment = useSyncExternalStore(outbox.subscribe, outbox.snapshot, outbox.snapshot);
  const client = useQueryClient();
  const focused = useIsFocused();
  const generation = snapshot.generation;
  const accountId = snapshot.accountId;
  const identity = `${generation}:${accountId ?? ''}:${coupleId ?? ''}`;
  const action = useRef({ identity, submitting: false });
  useLayoutEffect(() => {
    if (action.current.identity !== identity) action.current = { identity, submitting: false };
  }, [identity]);
  const mounted = useRef(true);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [state, setState] = useState<{ identity: string; busy: boolean; error?: unknown }>({ identity, busy: false });
  const busy = state.identity === identity && state.busy;
  const pending = !!coupleId && outbox.separationPending(coupleId);
  const renderBootstrap = client.getQueryData<Bootstrap>(['bootstrap', generation]);
  const readableScope = snapshot.status === 'signedIn' && !!coupleId && !!renderBootstrap && renderBootstrap.self.id === accountId
    && (renderBootstrap.couple?.id === coupleId || !renderBootstrap.couple && renderBootstrap.separation?.coupleId === coupleId);
  const current = (owned = action.current) => {
    const active = session.snapshot();
    const canonical = client.getQueryData<Bootstrap>(['bootstrap', generation]);
    if (!canonical) return false;
    return mounted.current && action.current === owned && owned.identity === identity
      && active.status === 'signedIn' && active.generation === generation && active.accountId === accountId
      && canonical.self.id === accountId && !!coupleId
      && (canonical.couple?.id === coupleId || !canonical.couple && canonical.separation?.coupleId === coupleId);
  };
  const query = useQuery({
    queryKey: ['couple-separation', generation, accountId, coupleId],
    enabled: pending && environment.online && focused && !busy && readableScope,
    retry: false, gcTime: 0, networkMode: 'always', refetchInterval: 2_000, refetchIntervalInBackground: false,
    queryFn: async () => {
      const owned = action.current;
      if (!coupleId || !current(owned)) throw new ApiFailure('STALE_SESSION');
      const result = await outbox.readCoupleSeparation(coupleId, generation);
      if (!current(owned)) throw new ApiFailure('STALE_SESSION');
      return result;
    },
  });
  async function confirm() {
    const owned = action.current;
    if (!coupleId || !current(owned)) throw new ApiFailure('STALE_SESSION');
    const canonical = client.getQueryData<Bootstrap>(['bootstrap', generation]);
    if (canonical?.couple?.id !== coupleId) throw new ApiFailure('STALE_SESSION');
    if (outbox.separationPending(coupleId)) throw new ApiFailure('REQUEST_FAILED');
    if (owned.submitting) throw new ApiFailure('REQUEST_FAILED');
    if (!outbox.snapshot().online) throw new ApiFailure('NETWORK_UNAVAILABLE');
    owned.submitting = true;
    setState({ identity, busy: true });
    try {
      return await outbox.confirmCoupleSeparation(coupleId, generation);
    } catch (error) {
      if (current(owned)) setState({ identity, busy: true, error });
      throw error;
    } finally {
      owned.submitting = false;
      if (current(owned)) setState(previous => previous.identity === identity ? { ...previous, busy: false } : previous);
    }
  }
  async function retryRead() {
    if (!coupleId || !current() || !outbox.separationPending(coupleId)) throw new ApiFailure('STALE_SESSION');
    if (!outbox.snapshot().online) throw new ApiFailure('NETWORK_UNAVAILABLE');
    return query.refetch({ throwOnError: true, cancelRefetch: false });
  }
  return { confirm, retryRead, pending, busy, checking: query.isFetching, online: environment.online,
    error: pending && query.error ? query.error : state.identity === identity ? state.error ?? null : null,
    clearError: () => setState({ identity, busy: action.current.submitting }),
  };
}
