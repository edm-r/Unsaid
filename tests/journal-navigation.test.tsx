import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  act,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react-native";
import { renderRouter, screen } from "expo-router/testing-library";
import { BackHandler, Platform } from "react-native";
import { DEMO_STORAGE_KEY } from "@/features/onboarding/mock-service";
import {
  journalFixture,
  type JournalScenario,
} from "@/features/journal/review-fixtures";
import { createJournalService, journalKey } from "@/features/journal/service";

jest.mock("@expo-google-fonts/plus-jakarta-sans", () => ({
  useFonts: () => [true, null],
}));
const email = "journal-test@example.com";
const press = (name: string) =>
  fireEvent.press(
    screen.queryByRole("button", { name }) ?? screen.getByText(name),
  );
const fill = (label: string, value: string) =>
  fireEvent.changeText(screen.getByLabelText(label), value);
const at = (path: string) => waitFor(() => expect(screen).toHavePathname(path));
async function start(scenario: JournalScenario = "journal") {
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
  const fixture = journalFixture(scenario);
  await AsyncStorage.setItem(journalKey(email), JSON.stringify(fixture.data));
  await renderRouter("./src/app", { initialUrl: fixture.path });
  await waitFor(() =>
    expect(screen.queryByText("Retrouvons tes pages.")).toBeNull(),
  );
  return createJournalService(AsyncStorage, email);
}
const getItemImplementation = jest
  .mocked(AsyncStorage.getItem)
  .getMockImplementation()!;
const setItemImplementation = jest
  .mocked(AsyncStorage.setItem)
  .getMockImplementation()!;
beforeEach(async () => {
  jest.mocked(AsyncStorage.getItem).mockImplementation(getItemImplementation);
  jest.mocked(AsyncStorage.setItem).mockImplementation(setItemImplementation);
  await AsyncStorage.clear();
});
afterEach(async () => {
  jest.restoreAllMocks();
  await cleanup();
});
it("creates, shares, edits, cancels and deletes complete pages without changing another note's privacy", async () => {
  const service = await start();
  await press("Le café du coin · Privée");
  await press("Partager cette page");
  await press("Fermer");
  expect((await service.snapshot()).notes[0].shared).toBe(false);
  await press("Partager cette page");
  await press("Partager avec Sam");
  await waitFor(() =>
    expect(screen.getByText("Partagée avec Sam")).toBeTruthy(),
  );
  await press("Modifier");
  expect(
    screen.getByText(
      "Cette page est déjà partagée. Sam verra les modifications enregistrées.",
    ),
  ).toBeTruthy();
  await fill("Ta note", "Version modifiée");
  await press("Revenir");
  await press("Continuer à écrire");
  await press("Enregistrer");
  await at("/note/cafe");
  expect((await service.snapshot()).notes[0]).toMatchObject({
    body: "Version modifiée",
    shared: true,
  });
  await press("Revenir");
  await press("Écrire une note");
  await press("Enregistrer");
  expect(
    screen.getByText("Quelques mots sont nécessaires avant de continuer."),
  ).toBeTruthy();
  await fill("Titre · facultatif", "Page B");
  await fill("Ta note", "Ma seconde note");
  await press("Enregistrer");
  await waitFor(() => expect(screen.getByText("Rien qu’à toi")).toBeTruthy());
  const added = (await service.snapshot()).notes.find(
    (n) => n.title === "Page B",
  )!;
  expect(added.shared).toBe(false);
  expect(
    (await service.snapshot()).notes.find((n) => n.id === "cafe")!.shared,
  ).toBe(true);
  await press("Modifier");
  await fill("Ta note", "Abandonner");
  await press("Revenir");
  await press("Quitter sans enregistrer");
  expect(screen.getByText("Ma seconde note")).toBeTruthy();
  await press("Gérer cette note");
  await press("Supprimer la note");
  await press("Garder la note");
  expect(
    (await service.snapshot()).notes.find((n) => n.id === added.id),
  ).toBeTruthy();
  await press("Gérer cette note");
  await press("Supprimer la note");
  await press("Supprimer la note");
  await at("/journal");
  expect(
    (await service.snapshot()).notes.find((n) => n.id === added.id),
  ).toBeUndefined();
  await press("Le café du coin · Partagée");
  await press("Gérer cette note");
  await press("Rendre cette page privée");
  await press("Garder le partage");
  expect(
    (await service.snapshot()).notes.find((n) => n.id === "cafe")!.shared,
  ).toBe(true);
  await press("Gérer cette note");
  await press("Rendre cette page privée");
  await press("Rendre la page privée");
  await waitFor(() => expect(screen.getByText("Rien qu’à toi")).toBeTruthy());
}, 30000);
it("retains editor contents after a failed save and safely retries, then restores persisted notes after restart", async () => {
  const service = await start("journal-empty");
  await press("Commencer");
  await fill("Ta note", "Mes mots restent ici");
  const original = setItemImplementation;
  const spy = jest
    .spyOn(AsyncStorage, "setItem")
    .mockImplementationOnce(async (key, value) => {
      if (key === journalKey(email)) throw Error("Unavailable");
      return original(key, value);
    });
  await press("Enregistrer");
  await waitFor(() =>
    expect(screen.getByText("La connexion fait une pause")).toBeTruthy(),
  );
  expect((await service.snapshot()).notes).toEqual([]);
  await press("Pas maintenant");
  expect(screen.getByLabelText("Ta note")).toHaveDisplayValue(
    "Mes mots restent ici",
  );
  await press("Enregistrer");
  await waitFor(() => expect(screen.getByText("Rien qu’à toi")).toBeTruthy());
  spy.mockRestore();
  const note = (await service.snapshot()).notes[0];
  await cleanup();
  await renderRouter("./src/app", { initialUrl: `/note/${note.id}` });
  await waitFor(() =>
    expect(screen.getByText("Mes mots restent ici")).toBeTruthy(),
  );
}, 15000);
it("reacts independently, retries a failed reaction and removes unavailable received pages", async () => {
  const service = await start("journal-received");
  await press("Cœur");
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Cœur" })).toBeSelected(),
  );
  await press("Câlin");
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Câlin" })).toBeSelected(),
  );
  await press("Cœur");
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Cœur" })).not.toBeSelected(),
  );
  jest
    .spyOn(AsyncStorage, "setItem")
    .mockRejectedValueOnce(Error("Unavailable"));
  await press("Étincelles");
  await waitFor(() =>
    expect(screen.getByText("La connexion fait une pause")).toBeTruthy(),
  );
  await press("Réessayer");
  await at("/note/sam-page");
  expect(
    (await service.snapshot()).notes.find((n) => n.id === "sam-page")!
      .reactions,
  ).toEqual(["hug", "sparkles"]);
  expect(screen.queryByText("Modifier")).toBeNull();
  const partner = createJournalService(AsyncStorage, email, {
    actor: "partner",
  });
  await partner.share("sam-page", false);
  await cleanup();
  await renderRouter("./src/app", { initialUrl: "/note/sam-page" });
  await waitFor(() =>
    expect(screen.getByText("Cette page n’est plus disponible.")).toBeTruthy(),
  );
}, 15000);
it("navigates between Messages and Journal, handles empty tabs and recovers a failed initial load", async () => {
  await start("journal-empty");
  await fireEvent.press(screen.getByRole("tab", { name: "Reçues" }));
  expect(screen.getByText("Les mots qui se confient.")).toBeTruthy();
  await fireEvent.press(screen.getByRole("tab", { name: "Messages" }));
  await at("/space");
  await fireEvent.press(screen.getByRole("tab", { name: "Journal" }));
  await at("/journal");
  await cleanup();
  const original = getItemImplementation;
  let fail = true;
  jest.spyOn(AsyncStorage, "getItem").mockImplementation(async (key) => {
    if (fail && key === journalKey(email)) throw Error("Read failed");
    return original(key);
  });
  await renderRouter("./src/app", { initialUrl: "/journal" });
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Réessayer" })).toBeTruthy(),
  );
  fail = false;
  await press("Réessayer");
  await waitFor(() =>
    expect(screen.getByText("Un premier mot, pour toi.")).toBeTruthy(),
  );
});
it("shows the partner's reaction and keeps a shared page intact until a failed withdrawal is retried", async () => {
  const service = await start();
  await service.share("cafe", true);
  await createJournalService(AsyncStorage, email, { actor: "partner" }).react(
    "cafe",
    "hug",
    true,
  );
  await cleanup();
  await renderRouter("./src/app", { initialUrl: "/note/cafe" });
  await waitFor(() =>
    expect(screen.getByLabelText("Sam : Câlin")).toBeTruthy(),
  );
  await press("Gérer cette note");
  await press("Rendre cette page privée");
  jest
    .mocked(AsyncStorage.setItem)
    .mockRejectedValueOnce(Error("Write failed"));
  await press("Rendre la page privée");
  await waitFor(() =>
    expect(screen.getByText("La connexion fait une pause")).toBeTruthy(),
  );
  expect(
    (await service.snapshot()).notes.find((n) => n.id === "cafe"),
  ).toMatchObject({ shared: true, reactions: ["hug"] });
  await press("Réessayer");
  await waitFor(() => expect(screen.getByText("Rien qu’à toi")).toBeTruthy());
  expect(screen.queryByLabelText("Sam : Câlin")).toBeNull();
});
(Platform.OS === "android" ? it : it.skip)(
  "Android back preserves a dirty note until the exit decision",
  async () => {
    const add = jest.spyOn(BackHandler, "addEventListener");
    await start("journal-empty");
    await press("Commencer");
    await fill("Ta note", "Ne pas perdre");
    const handler = add.mock.calls
      .filter((c) => c[0] === "hardwareBackPress")
      .at(-1)![1];
    await act(() => {
      expect(
        handler({ type: "hardwareBackPress", timeStamp: Date.now() }),
      ).toBe(true);
    });
    await at("/journal-dialog");
    await press("Continuer à écrire");
    expect(screen.getByLabelText("Ta note")).toHaveDisplayValue(
      "Ne pas perdre",
    );
  },
);
