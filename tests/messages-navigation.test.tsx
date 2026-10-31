import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  act,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react-native";
import { router } from "expo-router";
import { BackHandler, Platform } from "react-native";
import { renderRouter, screen } from "expo-router/testing-library";
import { DEMO_STORAGE_KEY } from "@/features/onboarding/mock-service";
import {
  createMessagesService,
  messagesKey,
} from "@/features/messages/service";
import {
  reviewFixture,
  type ReviewScenario,
} from "@/features/messages/review-fixtures";

jest.mock("@expo-google-fonts/plus-jakarta-sans", () => ({
  useFonts: () => [true, null],
}));
const email = "navigation@example.com";
const press = (name: string) =>
  fireEvent.press(screen.getByRole("button", { name }));
const fill = (label: string, value: string) =>
  fireEvent.changeText(screen.getByLabelText(label), value);
const at = (path: string) =>
  waitFor(() => expect(screen).toHavePathname(path), { timeout: 4000 });
async function start(scenario?: ReviewScenario) {
  const session = {
    email,
    name: "Alex",
    invitationCode: "S0LEIL",
    partner: { id: "demo-sam", name: "Sam" },
    notifications: "later",
  };
  await AsyncStorage.setItem(
    DEMO_STORAGE_KEY,
    JSON.stringify({
      version: 1,
      activeEmail: email,
      accounts: { [email]: session },
    }),
  );
  const fixture = scenario ? reviewFixture(scenario) : null;
  if (fixture)
    await AsyncStorage.setItem(
      messagesKey(email),
      JSON.stringify(fixture.data),
    );
  await renderRouter("./src/app", { initialUrl: fixture?.path ?? "/space" });
  await waitFor(() =>
    expect(screen.queryByText("Retrouvons tes mots.")).toBeNull(),
  );
  return createMessagesService(AsyncStorage, email);
}
beforeEach(() => AsyncStorage.clear());
afterEach(() => cleanup());
it("writes, saves, restores, edits, discards changes and deposits a manual message", async () => {
  const service = await start();
  await press("Écrire un message");
  await at("/compose");
  await press("Continuer");
  expect(
    screen.getByText("Quelques mots sont nécessaires avant de continuer."),
  ).toBeTruthy();
  await fill("Tes mots", "Mes mots conservés");
  await press("Enregistrer le brouillon");
  await at("/space");
  await press(
    screen.getByRole("button", { name: /Ton brouillon · Pour Sam/ }).props
      .accessibilityLabel,
  );
  await at("/compose");
  expect(screen.getByLabelText("Tes mots")).toHaveDisplayValue(
    "Mes mots conservés",
  );
  await fill("Tes mots", "Changement abandonné");
  await press("Revenir");
  await at("/message-dialog");
  await press("Quitter sans enregistrer");
  await at("/space");
  await fireEvent.press(
    screen.getByRole("button", { name: /Ton brouillon · Pour Sam/ }),
  );
  await fill("Tes mots", "Le texte final");
  await press("Continuer");
  await press("Déposer le message");
  await waitFor(() => expect(screen.getByText("Le texte final")).toBeTruthy());
  expect(screen.getByText("Le texte final")).toBeTruthy();
  const m = (await service.snapshot()).messages[0];
  expect(m.body).toBe("Le texte final");
  expect(m.status).toBe("deposited");
  await press("Partager maintenant");
  await at("/message-dialog");
  // The previous deposit toast must not cover or intercept the sheet's actions.
  expect(screen.queryByRole("button", { name: "Message déposé." })).toBeNull();
  await press("Pas encore");
  expect((await service.snapshot()).messages[0].revealedAt).toBeUndefined();
  await press("Partager maintenant");
  await press("Partager maintenant");
  await waitFor(() =>
    expect(screen.queryByText("Partager ces mots maintenant ?")).toBeNull(),
  );
  expect((await service.snapshot()).messages[0].revealedAt).toBeDefined();
  await cleanup();
  await renderRouter("./src/app", { initialUrl: `/message/${m.id}` });
  await waitFor(() => expect(screen.getByText("Le texte final")).toBeTruthy());
}, 20000);
it("programs a real future date, confirms sealing and removes editing actions", async () => {
  const service = await start();
  await press("Écrire un message");
  await fill("Tes mots", "Scellé pour demain");
  await press("Continuer");
  await fireEvent.press(screen.getByText("Programmer"));
  await press("Revenir au partage");
  await press("Vérifier le scellement");
  expect(
    screen.getByText(
      "Aucune modification, annulation, suppression ou report du message programmé.",
    ),
  ).toBeTruthy();
  await press("Sceller le message");
  await waitFor(() => expect(screen.getByText("Message scellé")).toBeTruthy());
  const m = (await service.snapshot()).messages[0];
  expect(m.plan.kind).toBe("scheduled");
  expect(
    screen.queryByRole("button", { name: "Partager maintenant" }),
  ).toBeNull();
  expect(screen.queryByLabelText("Tes mots")).toBeNull();
}, 15000);
it("requests one specific hidden message without exposing its body or changing its date", async () => {
  const service = await start("received");
  await act(() => router.push("/message/scheduled"));
  await at("/message/scheduled");
  expect(screen.queryByText(/Quand notre appel/)).toBeNull();
  const before = (await service.snapshot()).messages.find(
    (m) => m.id === "scheduled",
  )!.plan;
  await press("Demander à lire");
  await press("Envoyer la demande");
  await waitFor(() =>
    expect(
      screen.getByText("Demande envoyée. Sam choisit la suite."),
    ).toBeTruthy(),
  );
  expect(screen.queryByRole("button", { name: "Demander à lire" })).toBeNull();
  expect(
    screen.getByRole("button", { name: "Demande envoyée" }),
  ).toBeDisabled();
  expect(
    (await service.snapshot()).messages.find((m) => m.id === "scheduled"),
  ).toMatchObject({ request: "pending", plan: before });
  expect(
    (await service.snapshot()).messages.find((m) => m.id === "manual")!.request,
  ).toBe("none");
});
it("lets the author refuse an early reveal while retaining the sealed schedule", async () => {
  const service = await start("author");
  await fireEvent.press(screen.getByText("Sam souhaite te lire"));
  await press("Fermer");
  expect((await service.snapshot()).messages[0].request).toBe("pending");
  await fireEvent.press(screen.getByText("Sam souhaite te lire"));
  await press("Pas encore");
  await waitFor(() =>
    expect(screen.queryByText("Sam souhaite te lire")).toBeNull(),
  );
  expect((await service.snapshot()).messages[0]).toMatchObject({
    request: "declined",
    plan: { kind: "scheduled" },
  });
});
it("invites for a chosen duration and withdraws without opening a room", async () => {
  const service = await start("received");
  await act(() => router.push("/message/original"));
  await press("Proposer un temps");
  await fireEvent.press(screen.getByText("Un jour"));
  await press("Envoyer l’invitation");
  await waitFor(() =>
    expect(screen.getByText("L’invitation est envoyée.")).toBeTruthy(),
  );
  expect((await service.snapshot()).rooms[0]).toMatchObject({
    hours: 24,
    status: "pending",
  });
  await press("Voir mon invitation");
  await press("Retirer ma proposition");
  await waitFor(() =>
    expect(screen.getByText("Ouvrir un temps pour en parler ?")).toBeTruthy(),
  );
});
it("accepts an invitation but blocks writing during the common reading minute", async () => {
  const service = await start("invitation");
  await press("Voir l’invitation");
  await press("Accepter ce temps");
  await at("/conversation/room-1");
  expect(screen.getByText("Prenez le temps de relire.")).toBeTruthy();
  expect(screen.queryByLabelText("Ton message")).toBeNull();
  await press("Relire les mots d’origine");
  expect(screen.getByText(/Quand notre appel a été écourté/)).toBeTruthy();
  await press("Revenir à notre échange");
  expect((await service.snapshot()).rooms[0].status).toBe("active");
});
it("sends in an open room and closes only on mutual agreement, erasing persisted chat", async () => {
  const service = await start("closure");
  await fill("Ton message", "Merci de m’avoir écouté");
  await press("Envoyer");
  await waitFor(() =>
    expect(screen.getByText("Merci de m’avoir écouté")).toBeTruthy(),
  );
  await press("Voir la proposition");
  await press("Oui, on peut clore");
  await waitFor(() =>
    expect(screen.getByText("Ce temps est terminé.")).toBeTruthy(),
  );
  await press("Revenir aux mots");
  await at("/message/original");
  expect(screen.queryByText("Merci de m’avoir écouté")).toBeNull();
  expect(screen.getByText(/Quand notre appel a été écourté/)).toBeTruthy();
  expect((await service.snapshot()).rooms[0].chat).toEqual([]);
});
it("recovers an uncertain deposit without returning to the editor", async () => {
  const service = await start("uncertain");
  await fireEvent.press(screen.getByRole("tab", { name: "Mes mots" }));
  await fireEvent.press(
    screen.getByRole("button", { name: /Dépôt à vérifier/ }),
  );
  expect(screen.queryByRole("button", { name: "Fermer" })).toBeNull();
  await press("Vérifier le message");
  await at("/message/original");
  expect((await service.snapshot()).messages).toHaveLength(1);
  expect((await service.snapshot()).messages[0].status).toBe("deposited");
});
it("deletes only the selected draft and keeps another draft", async () => {
  const service = await start();
  await service.saveDraft("a", "A", { kind: "manual" });
  await service.saveDraft("b", "B", { kind: "manual" });
  await cleanup();
  await start();
  await fireEvent.press(screen.getByRole("tab", { name: "Mes mots" }));
  await fireEvent.press(
    screen.getAllByRole("button", { name: /Ton brouillon · Pour Sam/ })[0],
  );
  await press("Supprimer ce brouillon");
  await press("Supprimer le brouillon");
  await at("/space");
  expect((await service.snapshot()).messages).toHaveLength(1);
});
it("does not expose the review fixture entry point in normal builds", async () => {
  await renderRouter("./src/app", { initialUrl: "/review?scenario=received" });
  await at("/");
  expect(
    screen.getByRole("button", { name: "Créer notre espace" }),
  ).toBeTruthy();
});

(Platform.OS === "android" ? it : it.skip)(
  "uses native Back to protect the editor and dismiss the top panel",
  async () => {
    const listeners: Parameters<typeof BackHandler.addEventListener>[1][] = [];
    const spy = jest
      .spyOn(BackHandler, "addEventListener")
      .mockImplementation((_event, listener) => {
        listeners.push(listener);
        return {
          remove: () => {
            const index = listeners.indexOf(listener);
            if (index >= 0) listeners.splice(index, 1);
          },
        };
      });
    const back = () =>
      act(() => {
        for (const listener of [...listeners].reverse())
          if (listener({ type: "hardwareBackPress", timeStamp: Date.now() }))
            return;
      });
    try {
      await start();
      await press("Écrire un message");
      await fill("Tes mots", "À conserver");
      await back();
      await at("/message-dialog");
      expect(screen.getByText("Garder tes changements ?")).toBeTruthy();
      await back();
      await at("/compose");
      expect(screen.getByLabelText("Tes mots")).toHaveDisplayValue(
        "À conserver",
      );
      await press("Continuer");
      await at("/message-dialog");
      await back();
      await at("/compose");
      expect(screen.getByLabelText("Tes mots")).toHaveDisplayValue(
        "À conserver",
      );
    } finally {
      await cleanup();
      spy.mockRestore();
    }
  },
);

it("opens an isolated review scenario when explicitly enabled", async () => {
  const before = process.env.EXPO_PUBLIC_REVIEW;
  process.env.EXPO_PUBLIC_REVIEW = "1";
  try {
    await renderRouter("./src/app", {
      initialUrl: "/review?scenario=invitation",
    });
    await at("/message/original");
    expect(
      screen.getByRole("button", { name: "Voir l’invitation" }),
    ).toBeTruthy();
    await act(() => router.push("/review?scenario=closure"));
    await at("/conversation/room-1");
    expect(screen.getByLabelText("Ton message")).toBeTruthy();
    await act(() => router.push("/review?scenario=closure"));
    await at("/conversation/room-1");
    expect(screen.getByText("Sam propose de clore.")).toBeTruthy();
  } finally {
    process.env.EXPO_PUBLIC_REVIEW = before;
  }
});
