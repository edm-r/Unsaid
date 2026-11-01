import {
  spaceFixture,
  spaceScenarios,
  type SpaceScenario,
} from "@/features/space/review-fixtures";
import { defaultPreferences, preferencesKey } from "@/features/space/service";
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
import {
  journalFixture,
  journalScenarios,
  type JournalScenario,
} from "@/features/journal/review-fixtures";
import { journalKey } from "@/features/journal/service";
import { emptyMessages } from "@/features/messages/model";
import {
  memoryFixture,
  memoryScenarios,
  type MemoryScenario,
} from "@/features/memories/review-fixtures";
import { memoriesKey } from "@/features/memories/service";

// No reset/fixture capability in normal preview or production builds.
export default function ReviewRoute() {
  if (process.env.EXPO_PUBLIC_REVIEW !== "1") return <Redirect href="/" />;
  return <Review />;
}
function Review() {
  const { scenario } = useLocalSearchParams<{
    scenario: ReviewScenario | JournalScenario | MemoryScenario | SpaceScenario;
  }>();
  const { setSession } = useOnboarding();
  const { refresh } = useMessages();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void (async () => {
      const spaceScenario = spaceScenarios.find((value) => value === scenario);
      const space = spaceScenario ? spaceFixture(spaceScenario) : null;
      const journalScenario = journalScenarios.find(
        (value) => value === scenario,
      );
      const messageScenario = reviewScenarios.find(
        (value) => value === scenario,
      );
      const memoryScenario = memoryScenarios.find(
        (value) => value === scenario,
      );
      const memories = memoryScenario ? memoryFixture(memoryScenario) : null;
      if (
        !journalScenario &&
        !messageScenario &&
        !memoryScenario &&
        !spaceScenario
      )
        throw Error("Scénario de revue inconnu.");
      const journal = journalScenario ? journalFixture(journalScenario) : null;
      const fixture = messageScenario
        ? reviewFixture(messageScenario)
        : {
            data: space?.messages ?? emptyMessages(),
            path: space?.path ?? memories?.path ?? journal!.path,
          };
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
      if (space) {
        await AsyncStorage.setItem(
          journalKey(email),
          JSON.stringify(space.journal),
        );
        await AsyncStorage.setItem(
          memoriesKey(email),
          JSON.stringify(space.memories),
        );
        await AsyncStorage.setItem(
          preferencesKey(email),
          JSON.stringify(defaultPreferences()),
        );
      }
      if (journal)
        await AsyncStorage.setItem(
          journalKey(email),
          JSON.stringify(journal.data),
        );
      if (memories)
        await AsyncStorage.setItem(
          memoriesKey(email),
          JSON.stringify(memories.data),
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
