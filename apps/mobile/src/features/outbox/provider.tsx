import NetInfo from '@react-native-community/netinfo';
import { useEffect, useSyncExternalStore, type PropsWithChildren } from 'react';
import { AppState } from 'react-native';
import { useAuth, useBootstrap } from '@/auth/provider';

export function OutboxProvider({ children }: PropsWithChildren) {
  const { outbox, snapshot, initialReady, pendingAccountPurge } = useAuth();
  const bootstrap = useBootstrap();
  useEffect(() => {
    let online = false;
    let foreground = AppState.currentState === 'active';
    const update = () => outbox.setEnvironment(online, foreground);
    const network = NetInfo.addEventListener((state) => {
      online = state.isConnected === true && state.isInternetReachable === true; update();
    });
    const app = AppState.addEventListener('change', (state) => { foreground = state === 'active'; update(); });
    return () => { network(); app.remove(); outbox.setEnvironment(false, false); };
  }, [outbox]);
  useEffect(() => {
    if (!initialReady || pendingAccountPurge) return;
    if (snapshot.status === 'signedIn') outbox.resume();
    else void outbox.scopeChanged();
  }, [outbox, initialReady, pendingAccountPurge, snapshot.status, snapshot.generation, snapshot.accountId, bootstrap.data?.couple?.id, bootstrap.data?.gate]);
  return children;
}

export function useOutbox() {
  const { outbox } = useAuth();
  const state = useSyncExternalStore(outbox.subscribe, outbox.snapshot, outbox.snapshot);
  const scope = outbox.scope();
  const current = scope && state.scope === `${scope.generation}:${scope.accountId}:${scope.coupleId}`;
  return { ...state, pendingNotes: current ? state.pendingNotes : [], pendingMessages: current ? state.pendingMessages : [], ready: !!current && state.ready,
    enqueueNote: (content: string, operationId?: string) => outbox.enqueueNote(content, operationId),
    enqueueText: outbox.enqueueText.bind(outbox), enqueueVoice: outbox.enqueueVoice.bind(outbox),
    rememberDiscussion: outbox.rememberDiscussion.bind(outbox), loadKnownDiscussion: outbox.loadKnownDiscussion.bind(outbox),
  };
}
