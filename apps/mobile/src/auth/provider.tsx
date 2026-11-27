import { QueryClient, QueryClientProvider, focusManager, onlineManager, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Bootstrap, ChallengeResponse } from '@unsaid/contracts';
import { randomUUID } from 'expo-crypto';
import NetInfo from '@react-native-community/netinfo';
import * as SecureStore from 'expo-secure-store';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type PropsWithChildren } from 'react';
import { Alert, AppState } from 'react-native';
import { ApiFailure, createTransport } from '@/api/client';
import { SessionStore } from './session-store';
import { clearEmailRequest } from './email-request';
import { pendingAccountPurges, type AccountPurgeIntent } from './pending-account-purges';
import { pendingCoupleSeparations } from './pending-couple-separations';
import { OutboxCoordinator } from '@/features/outbox/coordinator';
import { getOutboxStorage } from '@/features/outbox/storage-native';
import { applyNote, clearPrivateNoteQueries, filterDiscussionCards, notesKey, type NotesData } from '@/features/notes/data';
import { OutboxProvider } from '@/features/outbox/provider';
import { applyMessage, messagesKey, type MessagesData } from '@/features/discussions/data';
import { readVoiceRangeAsync, removeVoiceAsync, removeAcknowledgedVoiceAsync, purgeVoiceScopeAsync, listDurableVoicesAsync } from '@/features/discussions/voice-native';
import { clearActivityQueries } from '@/features/activity/privacy';

export const transport = createTransport(process.env.EXPO_PUBLIC_API_URL ?? 'https://13.62.247.76');
// Use the actual API, not Wi-Fi association or an unrelated Internet endpoint.
NetInfo.configure({
  reachabilityUrl: `${(process.env.EXPO_PUBLIC_API_URL ?? 'https://13.62.247.76').replace(/\/$/, '')}/health/ready`,
  reachabilityMethod: 'GET', useNativeReachability: false,
  reachabilityTest: async (response) => response.status === 200 && (await response.json())?.service === 'unsaid-api',
  reachabilityShortTimeout: 10_000, reachabilityLongTimeout: 60_000, reachabilityRequestTimeout: 5_000,
  reachabilityShouldRun: () => AppState.currentState === 'active',
});
const SESSION_KEY = 'unsaid.v3.session';
const CHALLENGE_KEY = 'unsaid.v3.challenge';
const secureOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
export type PendingChallenge = ChallengeResponse & { email: string; verifyKey: string; resendKey?: string };
const session = new SessionStore(transport, {
  get: () => SecureStore.getItemAsync(SESSION_KEY),
  set: (value) => SecureStore.setItemAsync(SESSION_KEY, value, secureOptions),
  remove: () => SecureStore.deleteItemAsync(SESSION_KEY),
}, randomUUID, Date.now, async (accountId) => { await (await getOutboxStorage()).clearBootstrap(accountId); });
type AuthContextValue = {
  session: SessionStore;
  outbox: OutboxCoordinator;
  challenge: PendingChallenge | null;
  saveChallenge: (challenge: PendingChallenge | null) => Promise<void>;
  initialReady: boolean;
  initialError: ApiFailure | null;
  pendingAccountPurge: boolean;
  retryInitialization: () => void;
  logout: () => Promise<void>;
};
const AuthContext = createContext<AuthContextValue | null>(null);

function confirmDiscardPending(): Promise<boolean> {
  return new Promise((resolve) => Alert.alert('Supprimer les envois en attente ?',
    'En te déconnectant, les notes et messages qui n’ont pas encore été envoyés seront définitivement supprimés de cet appareil.',
    [{ text: 'Rester connecté', style: 'cancel', onPress: () => resolve(false) },
      { text: 'Supprimer et me déconnecter', style: 'destructive', onPress: () => resolve(true) }],
    { cancelable: true, onDismiss: () => resolve(false) }));
}

export function AppProvider({ children }: PropsWithChildren) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 }, mutations: { retry: false } } }));
  const [outbox] = useState(() => new OutboxCoordinator({
    session, storage: getOutboxStorage, uuid: randomUUID, separations: pendingCoupleSeparations,
    getBootstrap: (generation) => client.getQueryData(['bootstrap', generation]),
    setBootstrap: (next, generation) => client.setQueryData(['bootstrap', generation], next),
    // Clear the live observer's old READY data without cancelling/refetching the
    // query whose refusal is being handled. Its original error still surfaces.
    clearBootstrap: (generation) => client.getQueryCache().find({ queryKey: ['bootstrap', generation], exact: true })?.setState({ data: undefined, dataUpdatedAt: 0 }),
    clearNotes: () => clearPrivateNoteQueries(client),
    clearDiscussion: (discussionId) => {
      clearActivityQueries(client);
      for (const query of client.getQueryCache().findAll({ queryKey: ['notes'] })) {
        client.setQueryData<NotesData>(query.queryKey, data => data && filterDiscussionCards(data, id => id !== discussionId));
      }
      // Collections do not carry the thread ID in their key. Clear their
      // mounted values too; the coordinator already installed its denial barrier.
      for (const query of client.getQueryCache().findAll({ queryKey: ['known-discussions'] })) {
        void client.cancelQueries({ queryKey: query.queryKey, exact: true });
        query.setState({ data: undefined, dataUpdatedAt: 0, error: null, status: 'pending', fetchStatus: 'idle' });
        client.removeQueries({ queryKey: query.queryKey, exact: true });
      }
      for (const prefix of ['discussion', 'messages']) {
        for (const query of client.getQueryCache().findAll({ queryKey: [prefix] })) {
          if (query.queryKey[3] !== discussionId) continue;
          void client.cancelQueries({ queryKey: query.queryKey, exact: true });
          query.setState({ data: undefined, dataUpdatedAt: 0, error: null, status: 'pending', fetchStatus: 'idle' });
          client.removeQueries({ queryKey: query.queryKey, exact: true });
        }
      }
    },
    voice: { readRange: readVoiceRangeAsync, remove: removeVoiceAsync, removeAcknowledged: removeAcknowledgedVoiceAsync, purgeScope: purgeVoiceScopeAsync, listDurable: listDurableVoicesAsync },
    confirmedMessage: async (result, scope, isCurrent) => {
      const key = messagesKey(scope.generation, scope.coupleId, result.discussionId);
      await client.cancelQueries({ queryKey: key });
      const current = session.snapshot();
      if (!isCurrent() || current.generation !== scope.generation || current.accountId !== scope.accountId || current.status !== 'signedIn') throw new ApiFailure('STALE_SESSION');
      client.setQueryData<MessagesData>(key, (data) => applyMessage(data, result));
      void client.invalidateQueries({ queryKey: key }).catch(() => undefined);
    },
    confirmed: async (result, scope, isCurrent) => {
      const key = notesKey(scope.generation, scope.coupleId);
      await client.cancelQueries({ queryKey: key });
      const current = session.snapshot();
      const bootstrap = client.getQueryData<Bootstrap>(['bootstrap', scope.generation]);
      if (!isCurrent() || current.generation !== scope.generation || current.accountId !== scope.accountId || current.status !== 'signedIn' || bootstrap?.couple?.id !== scope.coupleId || bootstrap.gate !== 'READY') throw new ApiFailure('STALE_SESSION');
      client.setQueryData<NotesData>(key, (data) => applyNote(data, result, true));
      void client.invalidateQueries({ queryKey: key }).catch(() => undefined);
    },
  }));
  const [challenge, setChallenge] = useState<PendingChallenge | null>(null);
  const [initialReady, setInitialReady] = useState(false);
  const [initialError, setInitialError] = useState<ApiFailure | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [cleanupPending, setCleanupPending] = useState(false);
  const [pendingAccountPurge, setPendingAccountPurge] = useState(true);
  const challengeWrites = useRef<Promise<void>>(Promise.resolve());
  const challengeVersion = useRef(0);
  const saveChallenge = useCallback(async (next: PendingChallenge | null) => {
    const version = ++challengeVersion.current;
    const write = challengeWrites.current.then(async () => {
      try {
        if (next) await SecureStore.setItemAsync(CHALLENGE_KEY, JSON.stringify(next), secureOptions);
        else await SecureStore.deleteItemAsync(CHALLENGE_KEY);
      } catch { throw new ApiFailure('SECURE_STORAGE_UNAVAILABLE'); }
      // An older native write must not republish a challenge replaced by a newer call.
      if (challengeVersion.current === version) setChallenge(next);
    });
    challengeWrites.current = write.catch(() => undefined);
    await write;
  }, []);
  useEffect(() => {
    let active = true;
    void (async () => {
      let handlingPurge = false;
      try {
        // No cached READY data, bootstrap request or queue activation may precede this independent journal.
        setPendingAccountPurge(true);
        const intents = await pendingAccountPurges.list();
        handlingPurge = intents.length > 0;
        if (!active) return;
        for (const intent of intents) {
          await outbox.purgeAccount(intent.accountId);
          if (!active) return;
        }
        if (!intents.length) setPendingAccountPurge(false);
        if (cleanupPending) {
          await saveChallenge(null);
          await clearEmailRequest();
          if (active) setCleanupPending(false);
        }
        await session.restore();
        if (!active) return;
        await outbox.restoreCoupleSeparations();
        if (!active) return;
        for (const intent of intents) {
          const current = session.snapshot();
          if (current.accountId === intent.accountId && current.status !== 'signedOut') {
            await saveChallenge(null);
            await clearEmailRequest(() => active && session.snapshot().generation === current.generation);
            if (!active) return;
            // SessionStore owns the vault and generation guard; never revoke another account's newer session.
            if (session.snapshot().generation === current.generation && session.snapshot().accountId === intent.accountId) await session.logout();
          }
          if (!active) return;
          await pendingAccountPurges.complete(intent.operationId);
        }
        if ((await pendingAccountPurges.list()).length) throw new ApiFailure('LOCAL_CLEANUP_UNAVAILABLE');
        if (!active) return;
        setPendingAccountPurge(false);
        handlingPurge = false;
        const raw = await SecureStore.getItemAsync(CHALLENGE_KEY);
        const saved = raw ? JSON.parse(raw) as PendingChallenge : null;
        if (saved && (typeof saved.challengeId !== 'string' || typeof saved.email !== 'string' || !saved.verifyKey)) throw new Error('INVALID_SAVED_CHALLENGE');
        if (!active) return;
        setChallenge(saved);
        const restored = session.snapshot();
        if (restored.status === 'signedIn' && restored.accountId) {
          // This cache is encrypted, scoped to the refresh vault's verified
          // identity, and contains no server notes or private history.
          try {
            const cached = await (await getOutboxStorage()).loadBootstrap(restored.accountId);
            if (active && session.snapshot().generation === restored.generation && cached?.couple && outbox.allowsCachedCouple(restored.accountId, cached.couple.id)) client.setQueryData(['bootstrap', restored.generation], cached);
          } catch { /* Online bootstrap remains available; deposits fail safely. */ }
        }
        if (active) setInitialReady(true);
      } catch (error) {
        if (active) { setInitialError(new ApiFailure(handlingPurge || error instanceof ApiFailure && error.code === 'LOCAL_CLEANUP_UNAVAILABLE' ? 'LOCAL_CLEANUP_UNAVAILABLE' : 'SECURE_STORAGE_UNAVAILABLE')); setInitialReady(true); }
      }
    })();
    return () => { active = false; };
  // A failed logout cleanup is retried explicitly, without restoring the old challenge.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt, saveChallenge]);
  useEffect(() => {
    const unsubscribe = session.subscribe(() => {
      if (session.snapshot().status !== 'signedIn') client.clear();
    });
    const app = AppState.addEventListener('change', (status) => {
      focusManager.setFocused(status === 'active');
      if (status === 'active') void NetInfo.refresh().catch(() => undefined);
    });
    focusManager.setFocused(AppState.currentState === 'active');
    let observed = false;
    const network = NetInfo.addEventListener((state) => {
      observed = true;
      onlineManager.setOnline(state.isConnected === true && state.isInternetReachable === true);
    });
    void NetInfo.fetch().then((state) => {
      if (!observed) onlineManager.setOnline(state.isConnected === true && state.isInternetReachable === true);
    }).catch(() => undefined);
    return () => { unsubscribe(); app.remove(); network(); };
  }, [client]);
  const value = useMemo<AuthContextValue>(() => ({
    session, outbox, challenge, initialReady, initialError, pendingAccountPurge,
    retryInitialization: () => { setInitialError(null); setInitialReady(false); setAttempt((value) => value + 1); },
    logout: async () => {
      const generation = session.snapshot().generation;
      const accountId = session.snapshot().accountId;
      let intent: AccountPurgeIntent | undefined;
      if (accountId) {
        let count: number;
        try { count = await outbox.pendingCount(accountId); }
        catch { throw new ApiFailure('LOCAL_CLEANUP_UNAVAILABLE'); }
        if (count && !await confirmDiscardPending()) return;
        if (session.snapshot().generation !== generation) return;
        setPendingAccountPurge(true);
        try {
          await outbox.purgeAccount(accountId, async () => { intent = await pendingAccountPurges.begin(accountId); });
        } catch {
          // Confirmed discard stays closed across fresh READY responses and process restarts.
          setInitialError(new ApiFailure('LOCAL_CLEANUP_UNAVAILABLE'));
          throw new ApiFailure('LOCAL_CLEANUP_UNAVAILABLE');
        }
      }
      try {
        setChallenge(null);
        let cleanupError: ApiFailure | null = null;
        try {
          await saveChallenge(null);
          if (session.snapshot().generation !== generation) return;
          await clearEmailRequest(() => session.snapshot().generation === generation);
        }
        catch { cleanupError = new ApiFailure('SECURE_STORAGE_UNAVAILABLE'); }
        if (session.snapshot().generation !== generation) return;
        try { await session.logout(); }
        catch (error) {
          if (intent) setInitialError(new ApiFailure('LOCAL_CLEANUP_UNAVAILABLE'));
          else if (!(await pendingAccountPurges.list()).length) outbox.resume();
          throw error;
        }
        if (session.snapshot().generation !== generation + 1 || session.snapshot().status !== 'signedOut') return;
        // The independent intent also preserves the decision to sign out across
        // a crash or unavailable revoke endpoint after local data was removed.
        if (intent) { await pendingAccountPurges.complete(intent.operationId); intent = undefined; }
        if (cleanupError) { setCleanupPending(true); setInitialError(cleanupError); throw cleanupError; }
        setCleanupPending(false);
        setInitialError(null);
      } catch (error) {
        if (intent) setInitialError(new ApiFailure('LOCAL_CLEANUP_UNAVAILABLE'));
        throw error;
      } finally {
        try { setPendingAccountPurge((await pendingAccountPurges.list()).length > 0); }
        catch { setPendingAccountPurge(true); setInitialError(new ApiFailure('LOCAL_CLEANUP_UNAVAILABLE')); }
      }
    },
    saveChallenge,
  }), [challenge, initialReady, initialError, pendingAccountPurge, saveChallenge, outbox]);
  return <QueryClientProvider client={client}><AuthContext.Provider value={value}><OutboxProvider>{children}</OutboxProvider></AuthContext.Provider></QueryClientProvider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error('AUTH_PROVIDER_REQUIRED');
  const snapshot = useSyncExternalStore(value.session.subscribe, value.session.snapshot, value.session.snapshot);
  return { ...value, snapshot };
}

export function useBootstrap() {
  const { session, snapshot, outbox, initialReady, initialError, pendingAccountPurge } = useAuth();
  return useQuery({
    queryKey: ['bootstrap', snapshot.generation],
    queryFn: async () => {
      const expectedScope = outbox.scope();
      const revision = outbox.revision();
      try {
        await outbox.reconcileCoupleSeparations(snapshot.generation);
        const next = await session.request<Bootstrap>('/me/bootstrap');
        return await outbox.acceptBootstrap(next, snapshot.generation);
      } catch (error) {
        await outbox.handleBootstrapFailure(error, snapshot.generation, expectedScope, revision);
        throw error;
      }
    },
    enabled: initialReady && !initialError && !pendingAccountPurge && snapshot.status === 'signedIn',
    refetchInterval: (query) => query.state.error ? 30_000 : 2_000,
    refetchIntervalInBackground: false,
  });
}

export function useApplyBootstrap() {
  const client = useQueryClient();
  const { snapshot, outbox } = useAuth();
  return (next: Bootstrap) => {
    client.setQueryData<Bootstrap>(['bootstrap', snapshot.generation], (current) => current && current.version > next.version ? current : next);
    void outbox.acceptBootstrap(next, snapshot.generation).catch(() => undefined);
  };
}
