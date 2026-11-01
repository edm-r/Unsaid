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
import { useOnboarding } from "@/features/onboarding/provider";
import { AppearanceContext } from "@/theme";
import { createPreferencesService, type Preferences } from "./service";

function usePreferencesState(
  service: ReturnType<typeof createPreferencesService>,
) {
  const [data, setData] = useState<Preferences | null>(null);
  const [error, setError] = useState("");
  const refresh = useCallback(
    () =>
      service.snapshot().then(
        (next) => {
          setData(next);
          setError("");
        },
        (reason) => {
          setError((reason as Error).message);
        },
      ),
    [service],
  );
  useEffect(() => {
    void refresh();
  }, [refresh]);
  return { data, setData, error, refresh, service };
}
const Context = createContext<ReturnType<typeof usePreferencesState> | null>(
  null,
);
function State({
  children,
  service,
}: PropsWithChildren<{
  service: ReturnType<typeof createPreferencesService>;
}>) {
  const value = usePreferencesState(service);
  return (
    <Context value={value}>
      <AppearanceContext value={value.data?.appearance ?? "system"}>
        {children}
      </AppearanceContext>
    </Context>
  );
}
function makeService(account: string) {
  let failOnce =
    process.env.EXPO_PUBLIC_REVIEW === "1" &&
    account === "review-space-retry@example.com";
  return createPreferencesService(AsyncStorage, account, {
    fault: () => {
      if (failOnce) {
        failOnce = false;
        throw Error("Échec simulé avant enregistrement");
      }
    },
  });
}
export function SpaceProvider({ children }: PropsWithChildren) {
  const { session } = useOnboarding();
  const account = session?.email ?? "signed-out";
  const service = useMemo(() => makeService(account), [account]);
  return (
    <State key={account} service={service}>
      {children}
    </State>
  );
}
export function useSpace() {
  const context = useContext(Context);
  if (!context) throw Error("SpaceProvider is required");
  return context;
}
