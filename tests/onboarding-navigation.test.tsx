import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  act,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react-native";
import * as Clipboard from "expo-clipboard";
import { router } from "expo-router";
import { renderRouter, screen } from "expo-router/testing-library";
import { BackHandler, Platform } from "react-native";

import { requestNotificationPermission } from "@/features/onboarding/notifications";
import { createMockOnboardingService } from "@/features/onboarding/mock-service";

jest.mock("@expo-google-fonts/plus-jakarta-sans", () => ({
  useFonts: () => [true, null],
}));

const press = async (name: string) =>
  fireEvent.press(screen.getByRole("button", { name }));
const fill = async (label: string, value: string) =>
  fireEvent.changeText(screen.getByLabelText(label), value);
const at = async (path: string) =>
  waitFor(() => expect(screen).toHavePathname(path), { timeout: 4000 });

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.mocked(requestNotificationPermission).mockResolvedValue("granted");
});

afterEach(async () => {
  await cleanup();
});

(Platform.OS === "android" ? it : it.skip)(
  "uses Android Back to close a panel before leaving the unpaired account",
  async () => {
    const listeners: Parameters<typeof BackHandler.addEventListener>[1][] = [];
    const subscription = jest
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
        for (const listener of [...listeners].reverse()) {
          if (listener({ type: "hardwareBackPress", timeStamp: Date.now() })) return;
        }
      });
    try {
      const service = createMockOnboardingService(AsyncStorage, { delay: 0 });
      const challenge = await service.requestCode(
        "retour@example.com",
        "return",
      );
      await service.verifyCode(challenge, "148926");
      await renderRouter("./src/app", { initialUrl: "/link" });
      await at("/link");
      await press("J’ai reçu un code");
      await at("/invitation");
      await back();
      await at("/link");
      expect((await service.restore())?.name).toBe("Alex");
      await back();
      await at("/");
      expect(await service.restore()).toBeNull();
      expect(
        screen.getByRole("button", { name: "Créer notre espace" }),
      ).toBeTruthy();
    } finally {
      await cleanup();
      subscription.mockRestore();
    }
  },
);

it("completes creation, error correction, cancellation, invitation, pairing and notification refusal", async () => {
  jest.mocked(requestNotificationPermission).mockResolvedValue("denied");
  await renderRouter("./src/app", { initialUrl: "/" });
  await press("Créer notre espace");
  await at("/account");
  await fill("Ton adresse e-mail", "incorrect");
  await press("Recevoir un code");
  expect(
    screen.getByText("Vérifie ton adresse e-mail pour recevoir le code."),
  ).toBeTruthy();
  await fill("Ton adresse e-mail", "alex@example.com");
  await press("Recevoir un code");
  await at("/code");
  await fill("Code de connexion à 6 chiffres", "000000");
  await press("Continuer");
  await waitFor(() =>
    expect(
      screen.getByText(
        "Ce code n’est pas valide. Vérifie les chiffres ou demande un nouveau code.",
      ),
    ).toBeTruthy(),
  );
  await fill("Code de connexion à 6 chiffres", "148926");
  await press("Continuer");
  await at("/name");
  await press("Continuer");
  await waitFor(() =>
    expect(
      screen.getByText("Indique ton prénom (40 caractères maximum)."),
    ).toBeTruthy(),
  );
  await fill("Ton prénom", "Alex");
  await press("Continuer");
  await at("/link");
  await press("J’ai reçu un code");
  await at("/invitation");
  await fill("Code d’invitation", "ERREUR");
  await press("Vérifier le code");
  await waitFor(() =>
    expect(
      screen.getByText(/Ce code ne correspond à aucune invitation/),
    ).toBeTruthy(),
  );
  await fill("Code d’invitation", "S0LEIL");
  await press("Vérifier le code");
  await at("/confirm");
  await press("Revenir");
  await at("/link");
  await press("Inviter mon partenaire");
  await at("/invitation");
  await press("Copier le code");
  await waitFor(() =>
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith("S0LEIL"),
  );
  await waitFor(() =>
    expect(
      screen.getByText("Le code est copié. Ton invitation reste disponible."),
    ).toBeTruthy(),
  );
  await press("Fermer");
  await at("/link");
  await press("Vérifier notre lien Retrouver sa demande de connexion.");
  await at("/confirm");
  await press("Relier nos espaces");
  await at("/notifications");
  await press("Autoriser les notifications");
  await waitFor(() =>
    expect(
      screen.getByText(
        "Les alertes sont bloquées sur ton téléphone. Tu peux les autoriser dans ses réglages.",
      ),
    ).toBeTruthy(),
  );
  await press("Plus tard");
  await at("/space");
  expect(screen.getByText("Une place pour vos mots.")).toBeTruthy();
  await cleanup();
  await renderRouter("./src/app", { initialUrl: "/" });
  await at("/space");
  expect(requestNotificationPermission).toHaveBeenCalledTimes(1);
}, 30_000);

it("returns to an unpaired existing account and retains the email when the code panel is dismissed", async () => {
  await renderRouter("./src/app", { initialUrl: "/" });
  await press("Déjà un compte ? Se connecter");
  await at("/account");
  await fill("Ton adresse e-mail", "retour@example.com");
  await press("Recevoir un code");
  await at("/code");
  await press("Fermer");
  await at("/account");
  expect(screen.getByLabelText("Ton adresse e-mail")).toHaveDisplayValue(
    "retour@example.com",
  );
  await press("Recevoir un code");
  await at("/code");
  await fill("Code de connexion à 6 chiffres", "148926");
  await press("Retrouver mon espace");
  await at("/link");
  expect(screen.getByText("Alex + Sam")).toBeTruthy();
}, 15_000);

it("guards a direct URL to pairing confirmation before authentication", async () => {
  await renderRouter("./src/app", { initialUrl: "/confirm" });
  await at("/");
  expect(screen.queryByText("Relier nos espaces")).toBeNull();
  await act(() => router.push("/space"));
  await at("/");
});
