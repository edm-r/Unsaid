import AsyncStorage from "@react-native-async-storage/async-storage";
import { type Href, Redirect, router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Copy, Screen, Signature } from "@/components/unsaid/ui";
import {
  reviewFixture,
  reviewScenarios,
  type ReviewScenario,
} from "@/features/messages/review-fixtures";
import { useMessages } from "@/features/messages/provider";
import { messagesKey } from "@/features/messages/service";
import { DEMO_STORAGE_KEY } from "@/features/onboarding/mock-service";
import { useOnboarding } from "@/features/onboarding/provider";

// No reset/fixture capability in normal preview or production builds.
export default function ReviewRoute() {
  if (process.env.EXPO_PUBLIC_REVIEW !== "1") return <Redirect href="/" />;
  return <Review />;
}
function Review() {
  const { scenario } = useLocalSearchParams<{ scenario: ReviewScenario }>();
  const { setSession } = useOnboarding();
  const { refresh } = useMessages();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void (async () => {
      if (!reviewScenarios.includes(scenario))
        throw Error("Scénario de revue inconnu.");
      const fixture = reviewFixture(scenario);
      const email = `review-${scenario}@example.com`;
      const session = {
        email,
        name: "Alex",
        invitationCode: "S0LEIL",
        partner: { id: "demo-sam", name: "Sam" },
        notifications: "later" as const,
      };
      const raw = await AsyncStorage.getItem(DEMO_STORAGE_KEY);
      const database = raw ? JSON.parse(raw) : { version: 1, accounts: {} };
      database.accounts[email] = session;
      database.activeEmail = email;
      await AsyncStorage.setItem(
        messagesKey(email),
        JSON.stringify(fixture.data),
      );
      await AsyncStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(database));
      if (active) {
        await refresh();
        setSession(session);
        router.replace(fixture.path as Href);
      }
    })().catch((e) => {
      if (active) setError(e.message);
    });
    return () => {
      active = false;
    };
  }, [scenario, setSession, refresh]);
  return (
    <Screen header={<Signature />}>
      <Copy>{error || "Préparation du scénario de test…"}</Copy>
    </Screen>
  );
}
