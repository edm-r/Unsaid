import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  act,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react-native";
import { router } from "expo-router";
import { renderRouter, screen } from "expo-router/testing-library";
import { AppState, BackHandler, Linking, Platform } from "react-native";
import { DEMO_STORAGE_KEY } from "@/features/onboarding/mock-service";
import {
  readNotificationPermission,
  requestNotificationPermission,
} from "@/features/onboarding/notifications";
import { messagesKey } from "@/features/messages/service";
import { createJournalService, journalKey } from "@/features/journal/service";
import { memoriesKey } from "@/features/memories/service";
import { preferencesKey } from "@/features/space/service";
import {
  spaceFixture,
  type SpaceScenario,
} from "@/features/space/review-fixtures";

jest.mock("@expo-google-fonts/plus-jakarta-sans", () => ({
  useFonts: () => [true, null],
}));
const email = "space-test@example.com";
const press = (name: string) =>
  fireEvent.press(
    screen.queryByRole("button", { name }) ?? screen.getByText(name),
  );
const fill = (label: string, value: string) =>
  fireEvent.changeText(screen.getByLabelText(label), value);
const at = (path: string) => waitFor(() => expect(screen).toHavePathname(path));
const db = async () =>
  JSON.parse((await AsyncStorage.getItem(DEMO_STORAGE_KEY))!);
const originalGet = jest.mocked(AsyncStorage.getItem).getMockImplementation()!;
const originalSet = jest.mocked(AsyncStorage.setItem).getMockImplementation()!;
async function start(
  scenario: SpaceScenario = "space",
  seed = true,
  path = "/our-space",
) {
  if (seed) {
    await AsyncStorage.setItem(
      DEMO_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        activeEmail: email,
        accounts: {
          [email]: {
            email,
            name: "Alex",
            partner: { id: "demo-sam", name: "Sam" },
            invitationCode: null,
            notifications: "later",
          },
        },
      }),
    );
    const fixture = spaceFixture(scenario);
    await AsyncStorage.setItem(
      messagesKey(email),
      JSON.stringify(fixture.messages),
    );
    await AsyncStorage.setItem(
      journalKey(email),
      JSON.stringify(fixture.journal),
    );
    await AsyncStorage.setItem(
      memoriesKey(email),
      JSON.stringify(fixture.memories),
    );
  }
  await renderRouter("./src/app", { initialUrl: path });
  await at(path);
  await screen.findByText("Alex + Sam");
}
beforeEach(async () => {
  jest.mocked(AsyncStorage.getItem).mockImplementation(originalGet);
  jest.mocked(AsyncStorage.setItem).mockImplementation(originalSet);
  await AsyncStorage.clear();
  jest.mocked(readNotificationPermission).mockResolvedValue("granted");
  jest.mocked(requestNotificationPermission).mockResolvedValue("granted");
});
afterEach(async () => {
  await cleanup();
  jest.restoreAllMocks();
});

it("edits the profile, validates empty names, cancels changes and restores the saved name", async () => {
  await start();
  await press("Mon profil");
  await fill("Ton prénom", "  ");
  await press("Enregistrer");
  expect(
    screen.getByText("Choisis un prénom de 1 à 40 caractères."),
  ).toBeTruthy();
  await fill("Ton prénom", "  Camille   Rose ");
  await press("Enregistrer");
  await at("/our-space");
  expect(screen.getByText("Camille Rose + Sam")).toBeTruthy();
  await press("Mon profil");
  await fill("Ton prénom", "Abandonné");
  await press("Fermer");
  await at("/our-space");
  expect((await db()).accounts[email].name).toBe("Camille Rose");
  await cleanup();
  await renderRouter("./src/app", { initialUrl: "/our-space" });
  expect(await screen.findByText("Camille Rose + Sam")).toBeTruthy();
}, 20_000);
it("keeps profile edits after a storage failure and saves on retry", async () => {
  await start();
  await press("Mon profil");
  await fill("Ton prénom", "Camille");
  jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(Error("full"));
  await press("Enregistrer");
  expect(
    await screen.findByText(/Tes informations sont conservées/),
  ).toBeTruthy();
  expect(screen.getByDisplayValue("Camille")).toBeTruthy();
  expect((await db()).accounts[email].name).toBe("Alex");
  await press("Enregistrer");
  await at("/our-space");
  expect(screen.getByText("Camille + Sam")).toBeTruthy();
});
it("persists appearance across closing and reopening the app, and retains it on failed changes", async () => {
  await start();
  await press("À ton rythme");
  expect(screen.getByText("Selon mon téléphone")).toBeTruthy();
  await press("Sombre");
  await waitFor(() => expect(screen.getByTestId("sheet-dark")).toBeTruthy());
  jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(Error("full"));
  await press("Clair");
  expect(
    await screen.findByText("Ton choix n’a pas été enregistré. Réessaie."),
  ).toBeTruthy();
  expect(screen.getByTestId("sheet-dark")).toBeTruthy();
  await press("C’est parfait");
  await cleanup();
  await start("space", false);
  expect(screen.getByTestId("screen-dark")).toBeTruthy();
  await press("À ton rythme");
  await press("Clair");
  await waitFor(() => expect(screen.getByTestId("sheet-light")).toBeTruthy());
  expect(
    JSON.parse((await AsyncStorage.getItem(preferencesKey(email)))!).appearance,
  ).toBe("light");
});
it("handles permission refusal and toggles notification preference only after OS authorization", async () => {
  jest.mocked(readNotificationPermission).mockResolvedValue("denied");
  jest
    .mocked(requestNotificationPermission)
    .mockResolvedValueOnce("denied")
    .mockResolvedValueOnce("granted");
  await start();
  await press("À ton rythme");
  await screen.findByText("Notifications coupées");
  await press("Notifications coupées");
  expect(await screen.findByText(/Les alertes sont bloquées/)).toBeTruthy();
  expect((await db()).accounts[email].notifications).toBe("denied");
  await press("Notifications coupées");
  expect(await screen.findByText("Notifications activées")).toBeTruthy();
  await press("Notifications activées");
  expect(await screen.findByText("Notifications coupées")).toBeTruthy();
  expect((await db()).accounts[email].notifications).toBe("later");
});
it("refreshes permission after settings, and displays revoked permission as off on return", async () => {
  const listeners: ((state: string) => void)[] = [];
  jest.spyOn(AppState, "addEventListener").mockImplementation((_, handler) => {
    const fn = handler as (s: string) => void;
    listeners.push(fn);
    return {
      remove: () => {
        const i = listeners.indexOf(fn);
        if (i >= 0) listeners.splice(i, 1);
      },
    };
  });
  jest.spyOn(Linking, "openSettings").mockResolvedValue(undefined);
  jest.mocked(readNotificationPermission).mockResolvedValue("denied");
  jest.mocked(requestNotificationPermission).mockResolvedValue("denied");
  await start();
  await press("À ton rythme");
  await screen.findByText("Notifications coupées");
  await press("Notifications coupées");
  await screen.findByText("Ouvrir les réglages");
  await press("Ouvrir les réglages");
  expect(Linking.openSettings).toHaveBeenCalled();
  jest.mocked(readNotificationPermission).mockResolvedValue("granted");
  await act(() => {
    for (const fn of [...listeners]) fn("active");
  });
  expect(await screen.findByText("Notifications activées")).toBeTruthy();
  jest.mocked(readNotificationPermission).mockResolvedValue("denied");
  await act(() => {
    for (const fn of [...listeners]) fn("active");
  });
  expect(await screen.findByText("Notifications coupées")).toBeTruthy();
});
it("recovers a permission lookup failure without claiming notifications are enabled", async () => {
  jest
    .mocked(readNotificationPermission)
    .mockRejectedValueOnce(Error("unavailable"));
  await start();
  await press("À ton rythme");
  expect(
    await screen.findByText(
      "Impossible de lire l’autorisation des notifications. Réessaie.",
    ),
  ).toBeTruthy();
  expect(screen.queryByText("Notifications activées")).toBeNull();
  await press("Réessayer");
  expect(await screen.findByText("Notifications coupées")).toBeTruthy();
});
it("recovers unreadable preferences while keeping the account and its content available", async () => {
  let failed = false;
  jest.mocked(AsyncStorage.getItem).mockImplementation(async (key) => {
    if (key === preferencesKey(email) && !failed) {
      failed = true;
      throw Error("unavailable");
    }
    return originalGet(key);
  });
  await start();
  await press("À ton rythme");
  expect(
    await screen.findByText(
      "Impossible de retrouver tes préférences. Réessaie sans effacer les données.",
    ),
  ).toBeTruthy();
  expect(screen.queryByText("Clair")).toBeNull();
  await press("Réessayer");
  expect(await screen.findByText("Selon mon téléphone")).toBeTruthy();
  await press("C’est parfait");
  expect(screen.getByText("Alex + Sam")).toBeTruthy();
  expect((await db()).activeEmail).toBe(email);
});
it("opens help and cancels logout, then signs out and recovers the same account and data", async () => {
  await start();
  await press("Comprendre Unsaid");
  expect(screen.getByText("Une place pour chaque chose")).toBeTruthy();
  await press("J’ai compris");
  await press("Se déconnecter");
  await press("Rester ici");
  await at("/our-space");
  await press("Se déconnecter");
  jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(Error("full"));
  await press("Me déconnecter");
  expect(
    await screen.findByText(/Tes informations sont conservées/),
  ).toBeTruthy();
  expect((await db()).activeEmail).toBe(email);
  await press("Me déconnecter");
  await at("/");
  expect((await db()).activeEmail).toBeNull();
  expect(
    JSON.parse((await AsyncStorage.getItem(journalKey(email)))!).notes,
  ).toHaveLength(1);
  await press("Déjà un compte ? Se connecter");
  await fill("Ton adresse e-mail", email);
  await press("Recevoir un code");
  await at("/code");
  await fill("Code de connexion à 6 chiffres", "148926");
  await press("Retrouver mon espace");
  await at("/space");
  await press("Notre espace");
  await at("/our-space");
  expect(screen.getByText("Alex + Sam")).toBeTruthy();
}, 15_000);
it("opens activity from all three homes, handles empty data, and guards signed-out direct URLs", async () => {
  await start("space-empty");
  await press("Revenir");
  await at("/space");
  for (const path of ["/space", "/journal", "/memories"] as const) {
    await act(() => router.replace(path));
    await at(path);
    await press("Votre activité");
    await at("/activity");
    expect(
      await screen.findByText("Vos petits signaux commencent ici."),
    ).toBeTruthy();
    await press("Revenir");
    await at(path);
    await press("Notre espace");
    await at("/our-space");
    await press("Revenir");
    await at(path);
  }
  await cleanup();
  await AsyncStorage.clear();
  await renderRouter("./src/app", {
    initialUrl: "/space-dialog?kind=preferences",
  });
  await at("/");
  expect(screen.queryByText("À votre rythme")).toBeNull();
});
it("routes signals to their content and removes withdrawn pages after refreshing", async () => {
  await start();
  const checks = [
    ["Sam a déposé des mots", "/message/waiting"],
    ["Sam souhaite te lire", "/message/request"],
    ["Un temps pour en parler", "/message/revealed"],
    ["Une page confiée par Sam", "/note/shared-page"],
    ["Sam a ajouté un souvenir", "/memory/space-memory"],
  ];
  for (const [title, path] of checks) {
    await act(() => router.push("/activity"));
    await at("/activity");
    await screen.findByText(title);
    await press(title);
    await at(path);
  }
  await act(() => router.push("/activity"));
  await at("/activity");
  await createJournalService(AsyncStorage, email, { actor: "partner" }).share(
    "shared-page",
    false,
  );
  await act(() => router.push("/our-space"));
  await at("/our-space");
  await press("Revenir");
  await at("/activity");
  await waitFor(() =>
    expect(screen.queryByText("Une page confiée par Sam")).toBeNull(),
  );
  expect(screen.queryByText("Ces mots restent invisibles.")).toBeNull();
}, 15_000);
it("retries a storage read failure without replacing data with an empty activity", async () => {
  await start();
  jest.mocked(AsyncStorage.getItem).mockImplementation(async (key) => {
    if (key === journalKey(email)) throw Error("disk");
    return originalGet(key);
  });
  await act(() => router.push("/activity"));
  await at("/activity");
  expect(
    await screen.findByText(/Impossible de retrouver tes pages/),
  ).toBeTruthy();
  expect(screen.queryByText("Vos petits signaux commencent ici.")).toBeNull();
  jest.mocked(AsyncStorage.getItem).mockImplementation(originalGet);
  await press("Réessayer");
  expect(await screen.findByText("Une page confiée par Sam")).toBeTruthy();
});
(Platform.OS === "android" ? it : it.skip)(
  "cancels profile changes with Android Back before returning to the home",
  async () => {
    const listeners: Parameters<typeof BackHandler.addEventListener>[1][] = [];
    jest
      .spyOn(BackHandler, "addEventListener")
      .mockImplementation((_, handler) => {
        listeners.push(handler);
        return {
          remove: () => {
            const i = listeners.indexOf(handler);
            if (i >= 0) listeners.splice(i, 1);
          },
        };
      });
    await start();
    await press("Mon profil");
    await fill("Ton prénom", "Abandonné");
    await act(() => {
      for (const fn of [...listeners].reverse())
        if (fn({ type: "hardwareBackPress", timeStamp: Date.now() })) break;
    });
    await at("/our-space");
    expect((await db()).accounts[email].name).toBe("Alex");
  },
);
