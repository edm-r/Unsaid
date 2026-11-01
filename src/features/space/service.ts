import { type Storage } from "@/features/messages/model";
import { OnboardingError } from "@/features/onboarding/model";
import { type AppearanceChoice } from "@/theme";

export type Preferences = { version: 1; appearance: AppearanceChoice };
export const preferencesKey = (account: string) =>
  `unsaid.demo.preferences.v1.${encodeURIComponent(account.trim().toLowerCase())}`;
export const defaultPreferences = (): Preferences => ({
  version: 1,
  appearance: "system",
});
const validAppearance = (value: unknown): value is AppearanceChoice =>
  value === "system" || value === "light" || value === "dark";

export function createPreferencesService(
  store: Storage,
  account: string,
  options: { fault?: () => void } = {},
) {
  const key = preferencesKey(account);
  return {
    async snapshot(): Promise<Preferences> {
      try {
        const raw = await store.getItem(key);
        if (!raw) return defaultPreferences();
        const data = JSON.parse(raw);
        if (data?.version !== 1 || !validAppearance(data.appearance))
          throw Error("Invalid preferences");
        return { version: 1, appearance: data.appearance };
      } catch {
        throw new OnboardingError(
          "storage",
          "Impossible de retrouver tes préférences. Réessaie sans effacer les données.",
        );
      }
    },
    async setAppearance(appearance: AppearanceChoice): Promise<Preferences> {
      if (!validAppearance(appearance))
        throw new OnboardingError(
          "appearance",
          "Choisis une apparence disponible.",
        );
      const next: Preferences = { version: 1, appearance };
      try {
        options.fault?.();
        await store.setItem(key, JSON.stringify(next));
        return next;
      } catch {
        throw new OnboardingError(
          "storage",
          "Ton choix n’a pas été enregistré. Réessaie.",
        );
      }
    },
  };
}
