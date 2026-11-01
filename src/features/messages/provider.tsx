import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  createContext,
  type PropsWithChildren,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { AppState } from "react-native";
import { useOnboarding } from "@/features/onboarding/provider";
import { type Draft, type MessagesData } from "./model";
import { createMessagesService, type MessagesService } from "./service";

export const newClientId = () =>
  `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
function useStateForMessages(service: MessagesService) {
  const [data, setData] = useState<MessagesData | null>(null);
  const [error, setError] = useState("");
  const [editor, setEditor] = useState<Draft | null>(null);
  const [tab, setTab] = useState<"received" | "mine">("received");
  const [toast, setToast] = useState("");
  const [now, setNow] = useState(Date.now);
  const refresh = useCallback(
    () =>
      service.snapshot().then(
        (next) => {
          setData(next);
          setError("");
          return next;
        },
        (e: unknown) => {
          setError(
            e instanceof Error
              ? e.message
              : "Impossible de retrouver tes mots.",
          );
          throw e;
        },
      ),
    [service],
  );
  useEffect(() => {
    void refresh().catch(() => undefined);
  }, [refresh]);
  useEffect(() => {
    const timer = setInterval(() => {
      if (AppState.currentState !== "background") setNow(Date.now());
    }, 1000);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        setNow(Date.now());
        void refresh().catch(() => undefined);
      }
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [refresh]);
  useEffect(() => {
    const dueMessage = data?.messages.some(
      (m) =>
        m.status === "deposited" &&
        m.revealedAt === undefined &&
        m.plan.kind === "scheduled" &&
        now >= m.plan.at,
    );
    const dueRoom = data?.rooms.some(
      (r) =>
        (r.status === "active" && now >= r.endAt!) ||
        (r.status === "counter" && now >= r.proposedAt!),
    );
    if (dueMessage || dueRoom) void refresh().catch(() => undefined);
  }, [data, now, refresh]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 4500);
    return () => clearTimeout(t);
  }, [toast]);
  return {
    service,
    data,
    error,
    refresh,
    editor,
    setEditor,
    tab,
    setTab,
    toast,
    setToast,
    now,
  };
}
const Context = createContext<ReturnType<typeof useStateForMessages> | null>(
  null,
);
function StateProvider({
  service,
  children,
}: PropsWithChildren<{ service: MessagesService }>) {
  const value = useStateForMessages(service);
  return <Context value={value}>{children}</Context>;
}
export function MessagesProvider({
  children,
  service: injected,
}: PropsWithChildren<{ service?: MessagesService }>) {
  const { session } = useOnboarding();
  const account = session?.email ?? "signed-out";
  const service = useMemo(
    () => injected ?? createMessagesService(AsyncStorage, account),
    [account, injected],
  );
  return (
    <StateProvider key={account} service={service}>
      {children}
    </StateProvider>
  );
}
export function useMessages() {
  const value = useContext(Context);
  if (!value) throw new Error("MessagesProvider is required");
  return value;
}
