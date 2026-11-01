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
import { type Editor, type JournalData } from "./model";
import { createJournalService, type JournalService } from "./service";

function useJournalState(service: JournalService) {
  const [data, setData] = useState<JournalData | null>(null);
  const [error, setError] = useState("");
  const [editor, setEditor] = useState<Editor | null>(null);
  const [tab, setTab] = useState<"mine" | "received">("mine");
  const refresh = useCallback(
    () =>
      service.snapshot().then(
        (next) => {
          setData(next);
          setError("");
          return next;
        },
        () => {
          setError(
            "Impossible de retrouver tes pages. Réessaie sans effacer les données.",
          );
        },
      ),
    [service],
  );
  useEffect(() => {
    void refresh();
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") void refresh();
    });
    return () => sub.remove();
  }, [refresh]);
  return { service, data, error, refresh, editor, setEditor, tab, setTab };
}
const Context = createContext<ReturnType<typeof useJournalState> | null>(null);
function State({
  service,
  children,
}: PropsWithChildren<{ service: JournalService }>) {
  return <Context value={useJournalState(service)}>{children}</Context>;
}
export function JournalProvider({
  children,
  service: injected,
}: PropsWithChildren<{ service?: JournalService }>) {
  const { session } = useOnboarding();
  const account = session?.email ?? "signed-out";
  const service = useMemo(() => {
    let failOnce =
      process.env.EXPO_PUBLIC_REVIEW === "1" &&
      account === "review-journal-retry@example.com";
    return (
      injected ??
      createJournalService(AsyncStorage, account, {
        fault: (operation) => {
          if (failOnce && operation === "save") {
            failOnce = false;
            throw Error("Échec simulé avant enregistrement");
          }
        },
      })
    );
  }, [account, injected]);
  return (
    <State key={account} service={service}>
      {children}
    </State>
  );
}
export function useJournal() {
  const value = useContext(Context);
  if (!value) throw Error("JournalProvider is required");
  return value;
}
