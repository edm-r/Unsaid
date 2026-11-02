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
import { OutboxCoordinator } from '@/features/outbox/coordinator';
import { getOutboxStorage } from '@/features/outbox/storage-native';
import { applyNote, notesKey, type NotesData } from '@/features/notes/data';
import { OutboxProvider } from '@/features/outbox/provider';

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
  retryInitialization: () => void;
  logout: () => Promise<void>;
};
const AuthContext = createContext<AuthContextValue | null>(null);

function confirmDiscardPending(): Promise<boolean> {
  return new Promise((resolve) => Alert.alert('Supprimer les envois en attente ?',
    'En te déconnectant, les notes qui n’ont pas encore été envoyées seront définitivement supprimées de cet appareil.',
    [{ text: 'Rester connecté', style: 'cancel', onPress: () => resolve(false) },
      { text: 'Supprimer et me déconnecter', style: 'destructive', onPress: () => resolve(true) }],
    { cancelable: true, onDismiss: () => resolve(false) }));
}

export function AppProvider({ children }: PropsWithChildren) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 }, mutations: { retry: false } } }));
  const [outbox] = useState(() => new OutboxCoordinator({
    session, storage: getOutboxStorage, uuid: randomUUID,
    getBootstrap: (generation) => client.getQueryData(['bootstrap', generation]),
    setBootstrap: (next, generation) => client.setQueryData(['bootstrap', generation], next),
    // Clear the live observer's old READY data without cancelling/refetching the
    // query whose refusal is being handled. Its original error still surfaces.
    clearBootstrap: (generation) => client.getQueryCache().find({ queryKey: ['bootstrap', generation], exact: true })?.setState({ data: undefined, dataUpdatedAt: 0 }),
    clearNotes: () => { void client.cancelQueries({ queryKey: ['notes'] }); client.removeQueries({ queryKey: ['notes'] }); },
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
      try {
        if (cleanupPending) {
          await saveChallenge(null);
          await clearEmailRequest();
          if (active) setCleanupPending(false);
        }
        const raw = await SecureStore.getItemAsync(CHALLENGE_KEY);
        const saved = raw ? JSON.parse(raw) as PendingChallenge : null;
        if (saved && (typeof saved.challengeId !== 'string' || typeof saved.email !== 'string' || !saved.verifyKey)) throw new Error('INVALID_SAVED_CHALLENGE');
        if (!active) return;
        setChallenge(saved);
        await session.restore();
        const restored = session.snapshot();
        if (restored.status === 'signedIn' && restored.accountId) {
          // This cache is encrypted, scoped to the refresh vault's verified
          // identity, and contains no server notes or private history.
          try {
            const cached = await (await getOutboxStorage()).loadBootstrap(restored.accountId);
            if (active && session.snapshot().generation === restored.generation && cached) client.setQueryData(['bootstrap', restored.generation], cached);
          } catch { /* Online bootstrap remains available; deposits fail safely. */ }
        }
        if (active) setInitialReady(true);
      } catch {
        if (active) { setInitialError(new ApiFailure('SECURE_STORAGE_UNAVAILABLE')); setInitialReady(true); }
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
    session, outbox, challenge, initialReady, initialError,
    retryInitialization: () => { setInitialError(null); setInitialReady(false); setAttempt((value) => value + 1); },
    logout: async () => {
      const generation = session.snapshot().generation;
      const accountId = session.snapshot().accountId;
      if (accountId) {
        let count: number;
        try { count = await outbox.pendingCount(accountId); }
        catch { throw new ApiFailure('LOCAL_CLEANUP_UNAVAILABLE'); }
        if (count && !await confirmDiscardPending()) return;
        if (session.snapshot().generation !== generation) return;
        try { await outbox.purgeAccount(accountId); }
        catch { outbox.resume(); throw new ApiFailure('LOCAL_CLEANUP_UNAVAILABLE'); }
      }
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
      catch (error) { outbox.resume(); throw error; }
      if (session.snapshot().generation !== generation + 1 || session.snapshot().status !== 'signedOut') return;
      if (cleanupError) { setCleanupPending(true); setInitialError(cleanupError); throw cleanupError; }
      setCleanupPending(false);
      setInitialError(null);
    },
    saveChallenge,
  }), [challenge, initialReady, initialError, saveChallenge, outbox]);
  return <QueryClientProvider client={client}><AuthContext.Provider value={value}><OutboxProvider>{children}</OutboxProvider></AuthContext.Provider></QueryClientProvider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error('AUTH_PROVIDER_REQUIRED');
  const snapshot = useSyncExternalStore(value.session.subscribe, value.session.snapshot, value.session.snapshot);
  return { ...value, snapshot };
}

export function useBootstrap() {
  const { session, snapshot, outbox, initialReady } = useAuth();
  return useQuery({
    queryKey: ['bootstrap', snapshot.generation],
    queryFn: async () => {
      const expectedScope = outbox.scope();
      const revision = outbox.revision();
      try {
        const next = await session.request<Bootstrap>('/me/bootstrap');
        return await outbox.acceptBootstrap(next, snapshot.generation);
      } catch (error) {
        await outbox.handleBootstrapFailure(error, snapshot.generation, expectedScope, revision);
        throw error;
      }
    },
    enabled: initialReady && snapshot.status === 'signedIn',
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
