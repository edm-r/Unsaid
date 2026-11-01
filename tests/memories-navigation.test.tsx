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
  memoryFixture,
  type MemoryScenario,
} from "@/features/memories/review-fixtures";
import {
  createMemoriesService,
  memoriesKey,
} from "@/features/memories/service";
import {
  choosePhotos,
  importPhotos,
  pendingPhotos,
  removePhotos,
} from "@/features/memories/photos";
import { MemoryError, makeDraft } from "@/features/memories/model";

jest.mock("@expo-google-fonts/plus-jakarta-sans", () => ({
  useFonts: () => [true, null],
}));
jest.mock("@/features/memories/photos", () => ({
  choosePhotos: jest.fn(),
  importPhotos: jest.fn(),
  pendingPhotos: jest.fn().mockResolvedValue(null),
  removePhotos: jest.fn(),
  photoSource: () => ({ uri: "test-photo" }),
}));
const email = "memories-test@example.com";
const press = (name: string) =>
  fireEvent.press(
    screen.queryByRole("button", { name }) ?? screen.getByText(name),
  );
const fill = async (label: string, value: string) =>
  fireEvent.changeText(await screen.findByLabelText(label), value);
const at = (path: string) => waitFor(() => expect(screen).toHavePathname(path));
const photo = { id: "chosen", file: "chosen.jpg", width: 100, height: 200 };
async function start(scenario: MemoryScenario = "memories", seed = true) {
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
  if (seed)
    await AsyncStorage.setItem(
      memoriesKey(email),
      JSON.stringify(memoryFixture(scenario).data),
    );
  await renderRouter("./src/app", { initialUrl: "/memories" });
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Ajouter un souvenir" }),
    ).toBeTruthy(),
  );
  return createMemoriesService(AsyncStorage, email);
}
const originalGet = jest.mocked(AsyncStorage.getItem).getMockImplementation()!;
const originalSet = jest.mocked(AsyncStorage.setItem).getMockImplementation()!;
beforeEach(async () => {
  jest.mocked(AsyncStorage.getItem).mockImplementation(originalGet);
  jest.mocked(AsyncStorage.setItem).mockImplementation(originalSet);
  await AsyncStorage.clear();
  jest.mocked(choosePhotos).mockResolvedValue({ canceled: true, assets: null });
  jest.mocked(importPhotos).mockResolvedValue([photo]);
});
afterEach(async () => {
  jest.restoreAllMocks();
  await cleanup();
});

// The first router mount loads every route on a fresh checkout, before this full CRUD journey.
it("creates a text memory, confirms edits and deletion, and retains another memory", async () => {
  const service = await start();
  await press("Ajouter un souvenir");
  await at("/memory-edit");
  await fill("Titre · facultatif", "Notre dimanche");
  await press("Ajouter à nos souvenirs");
  expect(
    screen.getByText(
      "Ajoute une photo, une date ou quelques mots pour garder ce moment.",
    ),
  ).toBeTruthy();
  await fill("Quelques mots", "Une promenade à deux.");
  await press("Ajouter à nos souvenirs");
  await waitFor(() =>
    expect(screen).toHavePathname(expect.stringContaining("/memory/")),
  );
  expect((await service.snapshot()).memories).toHaveLength(3);
  await press("Gérer ce souvenir");
  await press("Modifier le souvenir");
  await fill("Quelques mots", "Version abandonnée");
  await press("Revenir");
  await press("Continuer à écrire");
  await press("Revenir");
  await press("Quitter sans enregistrer");
  expect(screen.getByText("Une promenade à deux.")).toBeTruthy();
  await press("Gérer ce souvenir");
  await press("Modifier le souvenir");
  await fill("Quelques mots", "Un moment encore plus doux.");
  await press("Enregistrer les modifications");
  await waitFor(() =>
    expect(screen.getByText("Un moment encore plus doux.")).toBeTruthy(),
  );
  await press("Gérer ce souvenir");
  await press("Supprimer le souvenir");
  await press("Garder le souvenir");
  expect((await service.snapshot()).memories).toHaveLength(3);
  await press("Gérer ce souvenir");
  await press("Supprimer le souvenir");
  await press("Supprimer le souvenir");
  await at("/memories");
  expect((await service.snapshot()).memories).toHaveLength(2);
}, 20_000);
it("edits and removes only the current actor’s contribution and preserves Sam’s words", async () => {
  const service = await start();
  await press("Un après-midi à nous");
  await press("Ajouter un détail");
  await press("Ajouter mon détail");
  expect(
    screen.getByText("Quelques mots sont nécessaires pour ajouter ton détail."),
  ).toBeTruthy();
  await fill("Ton anecdote", "La lumière sur les fleurs");
  await press("Fermer");
  await press("Continuer à écrire");
  await press("Ajouter mon détail");
  await at("/memory/afternoon");
  expect((await service.snapshot()).memories[0].details).toHaveLength(2);
  await press("Modifier mon détail");
  await fill("Ton anecdote", "Notre sourire");
  await press("Enregistrer mon détail");
  await at("/memory/afternoon");
  await press("Retirer mon détail");
  await press("Garder mon détail");
  expect(screen.getByText("Notre sourire")).toBeTruthy();
  await press("Retirer mon détail");
  await press("Retirer mon détail");
  await at("/memory/afternoon");
  expect(
    (await service.snapshot()).memories[0].details.map((d) => d.author),
  ).toEqual(["partner"]);
  expect(
    screen.getByText("Je n’avais pas envie que la promenade se termine."),
  ).toBeTruthy();
});
it("opens and closes the full photo and allows past dates or no precise date", async () => {
  const service = await start();
  await press("Un après-midi à nous");
  await press("Ouvrir la photo 1");
  await at("/memory-photo");
  await press("Fermer la photo");
  await at("/memory/afternoon");
  await press("Gérer ce souvenir");
  await press("Modifier le souvenir");
  await press("Date du moment");
  await press("Mois précédent");
  await press("10 juin 2026");
  await press("Choisir cette date");
  expect(screen.getByText("10 juin 2026")).toBeTruthy();
  await press("Date du moment");
  await press("Sans date précise");
  await press("Enregistrer les modifications");
  await at("/memory/afternoon");
  expect((await service.snapshot()).memories[0].date).toBeNull();
});
it("retains the form when photo access is refused or the picker is cancelled", async () => {
  const service = await start("memories-empty");
  await press("Commencer");
  await fill("Quelques mots", "Toujours présent");
  await press("Choisir des photos");
  jest
    .mocked(choosePhotos)
    .mockRejectedValueOnce(new MemoryError("permission", "denied"));
  await press("Choisir des photos");
  await waitFor(() =>
    expect(screen.getByText("Les photos attendront un peu")).toBeTruthy(),
  );
  await press("Continuer sans ajouter");
  expect(screen.getByDisplayValue("Toujours présent")).toBeTruthy();
  await press("Choisir des photos");
  await press("Choisir des photos");
  await at("/memory-edit");
  expect(screen.getByDisplayValue("Toujours présent")).toBeTruthy();
  expect(importPhotos).not.toHaveBeenCalled();
  await press("Ajouter à nos souvenirs");
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Ajouter un détail" }),
    ).toBeTruthy(),
  );
  expect((await service.snapshot()).memories[0].body).toBe("Toujours présent");
});
it("confirms selected photos, restores the draft after reopening, and does not duplicate a failed save", async () => {
  const service = await start("memories-empty");
  await press("Commencer");
  await fill("Titre · facultatif", "Les fleurs");
  await press("Choisir des photos");
  jest
    .mocked(choosePhotos)
    .mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: "selected.jpg", width: 100, height: 200 }],
    });
  await press("Choisir des photos");
  await waitFor(() =>
    expect(screen.getByText("Les images de ce moment")).toBeTruthy(),
  );
  await press("Ajouter la photo");
  await at("/memory-edit");
  await waitFor(async () =>
    expect((await service.snapshot()).draft?.photos).toEqual([photo]),
  );
  await cleanup();
  await start("memories-empty", false);
  await press("Reprendre ton souvenir");
  await waitFor(() =>
    expect(screen.getByDisplayValue("Les fleurs")).toBeTruthy(),
  );
  let failed = false;
  jest.mocked(AsyncStorage.setItem).mockImplementation(async (key, value) => {
    if (
      !failed &&
      key === memoriesKey(email) &&
      JSON.parse(value).memories.length
    ) {
      failed = true;
      throw Error("disk full");
    }
    return originalSet(key, value);
  });
  await press("Ajouter à nos souvenirs");
  await waitFor(() =>
    expect(screen.getByText("La connexion fait une pause")).toBeTruthy(),
  );
  expect((await service.snapshot()).memories).toHaveLength(0);
  await press("Réessayer");
  await waitFor(async () =>
    expect((await service.snapshot()).memories).toHaveLength(1),
  );
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Ajouter un détail" }),
    ).toBeTruthy(),
  );
  expect((await service.snapshot()).draft).toBeNull();
  expect(removePhotos).not.toHaveBeenCalledWith(
    expect.arrayContaining([photo]),
  );
});
it("confirms multiple photos, browses both directions and removes only the chosen copy", async () => {
  const service = await start("memories-empty");
  const second = { ...photo, id: "second", file: "second.jpg" };
  await press("Commencer");
  await press("Choisir des photos");
  jest.mocked(choosePhotos).mockResolvedValueOnce({
    canceled: false,
    assets: [
      { uri: "first.jpg", width: 100, height: 200 },
      { uri: "second.jpg", width: 100, height: 200 },
    ],
  });
  jest.mocked(importPhotos).mockResolvedValueOnce([photo, second]);
  await press("Choisir des photos");
  expect(await screen.findByText("2 photos sélectionnées")).toBeTruthy();
  await press("Ajouter les photos");
  await at("/memory-edit");
  await press("Ajouter à nos souvenirs");
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Ouvrir la photo 2" }),
    ).toBeTruthy(),
  );
  const memoryId = (await service.snapshot()).memories[0].id;
  await press("Ouvrir la photo 2");
  await at("/memory-photo");
  expect(screen.getByText("2 / 2")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Suivante" })).toBeDisabled();
  await press("Précédente");
  expect(screen.getByText("1 / 2")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Précédente" })).toBeDisabled();
  await press("Suivante");
  expect(screen.getByText("2 / 2")).toBeTruthy();
  await press("Fermer la photo");
  await press("Gérer ce souvenir");
  await press("Modifier le souvenir");
  await press("Retirer la photo 1");
  await press("Enregistrer les modifications");
  await at(`/memory/${memoryId}`);
  expect((await service.snapshot()).memories[0].photos).toEqual([second]);
  expect(removePhotos).toHaveBeenCalledWith(expect.arrayContaining([photo]));
  expect(removePhotos).not.toHaveBeenCalledWith(
    expect.arrayContaining([second]),
  );
});
it("cancels a selected photo without erasing the form or retaining an unused copy", async () => {
  const service = await start("memories-empty");
  await press("Commencer");
  await fill("Quelques mots", "Keep this text");
  await press("Choisir des photos");
  jest
    .mocked(choosePhotos)
    .mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: "selected.jpg", width: 100, height: 200 }],
    });
  await press("Choisir des photos");
  await waitFor(() =>
    expect(screen.getByText("Les images de ce moment")).toBeTruthy(),
  );
  await press("Fermer");
  await at("/memory-edit");
  expect(screen.getByDisplayValue("Keep this text")).toBeTruthy();
  expect((await service.snapshot()).draft?.pendingPhotos).toEqual([]);
  expect(removePhotos).toHaveBeenCalledWith([photo]);
});
it("keeps an existing draft when opening another memory’s editor", async () => {
  const service = await start();
  const existing = { ...makeDraft("unfinished"), body: "Unfinished words" };
  await service.persistDraft(existing);
  await cleanup();
  await start("memories", false);
  await press("Un après-midi à nous");
  await press("Gérer ce souvenir");
  await press("Modifier le souvenir");
  await waitFor(() =>
    expect(screen.getByText("Garder tes changements ?")).toBeTruthy(),
  );
  await press("Reprendre ton souvenir");
  expect(await screen.findByDisplayValue("Unfinished words")).toBeTruthy();
});
(Platform.OS === "android" ? it : it.skip)(
  "recovers the selected images when Android recreates the activity",
  async () => {
    const service = createMemoriesService(AsyncStorage, email);
    await service.persistDraft({
      ...makeDraft("recover"),
      body: "Avant le sélecteur",
      pickerPending: true,
    });
    jest
      .mocked(pendingPhotos)
      .mockResolvedValueOnce({
        canceled: false,
        assets: [{ uri: "selected.jpg", width: 100, height: 200 }],
      });
    await start("memories-empty", false);
    await press("Reprendre ton souvenir");
    await waitFor(() =>
      expect(screen.getByText("Les images de ce moment")).toBeTruthy(),
    );
    await press("Ajouter la photo");
    await at("/memory-edit");
    expect(screen.getByDisplayValue("Avant le sélecteur")).toBeTruthy();
    expect((await service.snapshot()).draft?.photos).toEqual([photo]);
  },
);
(Platform.OS === "android" ? it : it.skip)(
  "asks before discarding memory edits through Android Back",
  async () => {
    const listeners: Parameters<typeof BackHandler.addEventListener>[1][] = [];
    jest
      .spyOn(BackHandler, "addEventListener")
      .mockImplementation((_, handler) => {
        listeners.push(handler);
        return {
          remove: () => {
            const at = listeners.indexOf(handler);
            if (at >= 0) listeners.splice(at, 1);
          },
        };
      });
    await start("memories-empty");
    await press("Commencer");
    await fill("Quelques mots", "Ne pas perdre");
    await act(() => {
      listeners[listeners.length - 1]({
        type: "hardwareBackPress",
        timeStamp: Date.now(),
      });
    });
    expect(screen.getByText("Garder tes changements ?")).toBeTruthy();
    await press("Continuer à écrire");
    expect(screen.getByDisplayValue("Ne pas perdre")).toBeTruthy();
  },
);
