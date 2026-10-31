import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  createContext,
  type PropsWithChildren,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";

import {
  type Challenge,
  type EntryMode,
  type OnboardingService,
  type Partner,
  type Session,
  errorMessage,
} from "./model";
import { createMockOnboardingService } from "./mock-service";

const defaultService = createMockOnboardingService(AsyncStorage);

function useOnboardingState(service: OnboardingService) {
  const [session, setSession] = useState<Session | null>(null);
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [candidate, setCandidate] = useState<Partner | null>(null);
  const [mode, setMode] = useState<EntryMode>("create");
  const [email, setEmail] = useState("");
  const [ready, setReady] = useState(false);
  const [restoreError, setRestoreError] = useState("");
  const restore = useCallback(
    () =>
      service
        .restore()
        .then(
          (restored) => {
            setSession(restored);
            setRestoreError("");
          },
          (error: unknown) => {
            setRestoreError(errorMessage(error));
          },
        )
        .finally(() => setReady(true)),
    [service],
  );
  useEffect(() => {
    void restore();
  }, [restore]);
  return {
    service,
    session,
    setSession,
    challenge,
    setChallenge,
    candidate,
    setCandidate,
    mode,
    setMode,
    email,
    setEmail,
    ready,
    restoreError,
    restore,
  };
}

const Context = createContext<ReturnType<typeof useOnboardingState> | null>(
  null,
);
export function OnboardingProvider({
  children,
  service = defaultService,
}: PropsWithChildren<{ service?: OnboardingService }>) {
  const value = useOnboardingState(service);
  return <Context value={value}>{children}</Context>;
}

export function useOnboarding() {
  const value = useContext(Context);
  if (!value) throw new Error("OnboardingProvider is required");
  return value;
}

/** One request at a time; dismissing a screen invalidates its completion callback. */
export function useRequest() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const running = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const run = async <T,>(
    work: () => Promise<T>,
    success?: (value: T) => void,
  ) => {
    if (running.current) return;
    running.current = true;
    setPending(true);
    setError("");
    try {
      const result = await work();
      if (mounted.current) success?.(result);
    } catch (reason) {
      if (mounted.current) setError(errorMessage(reason));
    } finally {
      running.current = false;
      if (mounted.current) setPending(false);
    }
  };
  return { pending, error, setError, run };
}
