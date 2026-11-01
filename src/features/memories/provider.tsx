import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  createContext,
  type PropsWithChildren,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AppState, Platform } from "react-native";
import { useOnboarding } from "@/features/onboarding/provider";
import { type MemoriesData, type MemoryDraft } from "./model";
import { createMemoriesService, type MemoriesService } from "./service";
import { importPhotos, pendingPhotos } from "./photos";
import { releaseUnusedPhotos } from "./photo-lifecycle";

function useMemoriesState(service: MemoriesService) {
  const [data, setData] = useState<MemoriesData | null>(null);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<MemoryDraft | null>(null);
  const draftRef = useRef<MemoryDraft | null>(null);
  const [draftError, setDraftError] = useState("");
  const draftWrites = useRef(Promise.resolve());
  const [detailDraft, setDetailDraft] = useState<{
    id: string;
    body: string;
  } | null>(null);
  const updateDraft = useCallback(
    (next: MemoryDraft | null) => {
      draftRef.current = next;
      setDraft(next);
      const write = draftWrites.current
        .catch(() => undefined)
        .then(async () => {
          const before = await service.snapshot();
          const after = await service.persistDraft(next);
          releaseUnusedPhotos(before, after);
        })
        .then(() => {
          setDraftError("");
        });
      draftWrites.current = write;
      void write.catch(() =>
        setDraftError(
          "Le brouillon n’a pas été enregistré. Réessaie avant de quitter l’app.",
        ),
      );
      return write;
    },
    [service],
  );
  const restored = useRef(false);
  const restoring = useRef<Promise<MemoriesData> | null>(null);
  const refresh = useCallback(async () => {
    try {
      if (!restored.current) {
        restoring.current ??= (async () => {
          let next = await service.snapshot();
          if (next.draft?.pickerPending) {
            const result =
              Platform.OS === "android" ? await pendingPhotos() : null;
            const photos =
              result && "assets" in result && !result.canceled && result.assets
                ? await importPhotos(result.assets)
                : next.draft.pendingPhotos;
            next = await service.persistDraft({
              ...next.draft,
              pendingPhotos: photos,
              pickerPending: false,
            });
          }
          return next;
        })();
        const next = await restoring.current;
        if (!restored.current) {
          draftRef.current = next.draft;
          setDraft(next.draft);
          restored.current = true;
        }
        setData(next);
        setError("");
        return next;
      }
      const next = await service.snapshot();
      setData(next);
      setError("");
      return next;
    } catch {
      restoring.current = null;
      setError(
        "Impossible de retrouver vos souvenirs. Réessaie sans effacer les données.",
      );
    }
  }, [service]);
  useEffect(() => {
    void refresh();
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") void refresh();
    });
    return () => sub.remove();
  }, [refresh]);
  const adopt = useCallback((next: MemoriesData) => {
    setData(next);
    draftRef.current = next.draft;
    setDraft(next.draft);
    setDraftError("");
  }, []);
  return {
    service,
    data,
    error,
    refresh,
    draft,
    draftRef,
    updateDraft,
    draftError,
    flushDraft: () => draftWrites.current,
    adopt,
    detailDraft,
    setDetailDraft,
  };
}
const Context = createContext<ReturnType<typeof useMemoriesState> | null>(null);
function State({
  service,
  children,
}: PropsWithChildren<{ service: MemoriesService }>) {
  return <Context value={useMemoriesState(service)}>{children}</Context>;
}
function makeService(account: string) {
  let failOnce =
    process.env.EXPO_PUBLIC_REVIEW === "1" &&
    account === "review-memories-retry@example.com";
  return createMemoriesService(AsyncStorage, account, {
    fault: (op) => {
      if (failOnce && op === "save") {
        failOnce = false;
        throw Error("Échec simulé avant enregistrement");
      }
    },
  });
}
export function MemoriesProvider({ children }: PropsWithChildren) {
  const { session } = useOnboarding();
  const account = session?.email ?? "signed-out";
  const service = useMemo(() => makeService(account), [account]);
  return (
    <State key={account} service={service}>
      {children}
    </State>
  );
}
export function useMemories() {
  const value = useContext(Context);
  if (!value) throw Error("MemoriesProvider is required");
  return value;
}
