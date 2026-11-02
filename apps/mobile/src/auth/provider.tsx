import { QueryClient, QueryClientProvider, focusManager, onlineManager, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Bootstrap, ChallengeResponse } from '@unsaid/contracts';
import { randomUUID } from 'expo-crypto';
import * as Network from 'expo-network';
import * as SecureStore from 'expo-secure-store';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type PropsWithChildren } from 'react';
import { AppState } from 'react-native';
import { ApiFailure, createTransport } from '@/api/client';
import { SessionStore } from './session-store';

export const transport = createTransport(process.env.EXPO_PUBLIC_API_URL ?? 'https://13.62.247.76');
const SESSION_KEY = 'unsaid.v3.session';
const CHALLENGE_KEY = 'unsaid.v3.challenge';
export const EMAIL_REQUEST_KEY = 'unsaid.v3.email-request';
const secureOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
export type PendingChallenge = ChallengeResponse & { email: string; verifyKey: string; resendKey?: string };
const session = new SessionStore(transport, {
  get: () => SecureStore.getItemAsync(SESSION_KEY),
  set: (value) => SecureStore.setItemAsync(SESSION_KEY, value, secureOptions),
  remove: () => SecureStore.deleteItemAsync(SESSION_KEY),
}, randomUUID);
type AuthContextValue = {
  session: SessionStore;
  challenge: PendingChallenge | null;
  saveChallenge: (challenge: PendingChallenge | null) => Promise<void>;
  initialReady: boolean;
  initialError: ApiFailure | null;
  retryInitialization: () => void;
  logout: () => Promise<void>;
};
const AuthContext = createContext<AuthContextValue | null>(null);

export function AppProvider({ children }: PropsWithChildren) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 }, mutations: { retry: false } } }));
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
    setInitialError(null);
    void (async () => {
      try {
        if (cleanupPending) {
          await saveChallenge(null);
          await SecureStore.deleteItemAsync(EMAIL_REQUEST_KEY);
          if (active) setCleanupPending(false);
        }
        const raw = await SecureStore.getItemAsync(CHALLENGE_KEY);
        const saved = raw ? JSON.parse(raw) as PendingChallenge : null;
        if (saved && (typeof saved.challengeId !== 'string' || typeof saved.email !== 'string' || !saved.verifyKey)) throw new Error('INVALID_SAVED_CHALLENGE');
        if (!active) return;
        setChallenge(saved);
        await session.restore();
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
    const app = AppState.addEventListener('change', (status) => focusManager.setFocused(status === 'active'));
    focusManager.setFocused(AppState.currentState === 'active');
    let observed = false;
    const network = Network.addNetworkStateListener((state) => {
      observed = true;
      onlineManager.setOnline(state.isConnected !== false && state.isInternetReachable !== false);
    });
    void Network.getNetworkStateAsync().then((state) => {
      if (!observed) onlineManager.setOnline(state.isConnected !== false && state.isInternetReachable !== false);
    }).catch(() => undefined);
    return () => { unsubscribe(); app.remove(); network.remove(); };
  }, [client]);
  const value = useMemo<AuthContextValue>(() => ({
    session, challenge, initialReady, initialError,
    retryInitialization: () => { setInitialReady(false); setAttempt((value) => value + 1); },
    logout: async () => {
      const generation = session.snapshot().generation;
      setChallenge(null);
      let cleanupError: ApiFailure | null = null;
      try {
        await saveChallenge(null);
        if (session.snapshot().generation !== generation) return;
        await SecureStore.deleteItemAsync(EMAIL_REQUEST_KEY);
      }
      catch { cleanupError = new ApiFailure('SECURE_STORAGE_UNAVAILABLE'); }
      if (session.snapshot().generation !== generation) return;
      await session.logout();
      if (session.snapshot().generation !== generation + 1 || session.snapshot().status !== 'signedOut') return;
      if (cleanupError) { setCleanupPending(true); setInitialError(cleanupError); throw cleanupError; }
      setCleanupPending(false);
      setInitialError(null);
    },
    saveChallenge,
  }), [challenge, initialReady, initialError, saveChallenge]);
  return <QueryClientProvider client={client}><AuthContext.Provider value={value}>{children}</AuthContext.Provider></QueryClientProvider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error('AUTH_PROVIDER_REQUIRED');
  const snapshot = useSyncExternalStore(value.session.subscribe, value.session.snapshot, value.session.snapshot);
  return { ...value, snapshot };
}

export function useBootstrap() {
  const { session, snapshot } = useAuth();
  const client = useQueryClient();
  return useQuery({
    queryKey: ['bootstrap', snapshot.generation],
    queryFn: async () => {
      const next = await session.request<Bootstrap>('/me/bootstrap');
      const current = client.getQueryData<Bootstrap>(['bootstrap', snapshot.generation]);
      return current && current.version > next.version ? current : next;
    },
    enabled: snapshot.status === 'signedIn',
    refetchInterval: (query) => query.state.error ? 10_000 : 2_000,
    refetchIntervalInBackground: false,
  });
}

export function useApplyBootstrap() {
  const client = useQueryClient();
  const { snapshot } = useAuth();
  return (next: Bootstrap) => {
    client.setQueryData<Bootstrap>(['bootstrap', snapshot.generation], (current) => current && current.version > next.version ? current : next);
  };
}
