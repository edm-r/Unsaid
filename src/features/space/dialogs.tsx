import { useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Keyboard,
  Linking,
  Platform,
} from "react-native";
import { Button, Copy, Field, Notice, Sheet } from "@/components/unsaid/ui";
import { Choice } from "@/features/messages/components";
import { useMemories } from "@/features/memories/provider";
import {
  normalizeName,
  type NotificationChoice,
} from "@/features/onboarding/model";
import {
  readNotificationPermission,
  requestNotificationPermission,
} from "@/features/onboarding/notifications";
import { useOnboarding, useRequest } from "@/features/onboarding/provider";
import { useUnsaidTheme } from "@/theme";
import { closeSpaceDialog, SpaceGate } from "./components";
import { useSpace } from "./provider";

export function SpaceDialogScreen() {
  const { kind } = useLocalSearchParams<{ kind: string }>();
  return (
    <SpaceGate>
      {kind === "profile" ? (
        <Profile />
      ) : kind === "preferences" ? (
        <Preferences />
      ) : kind === "help" ? (
        <Help />
      ) : kind === "logout" ? (
        <Logout />
      ) : (
        <Sheet title="Retrouvons ton espace" onClose={closeSpaceDialog}>
          <Button onPress={closeSpaceDialog}>Revenir</Button>
        </Sheet>
      )}
    </SpaceGate>
  );
}
function Profile() {
  const state = useOnboarding();
  const request = useRequest();
  const [name, setName] = useState(state.session!.name);
  const [error, setError] = useState("");
  const save = () => {
    const normalized = normalizeName(name);
    if (!normalized || normalized.length > 40) {
      setError("Choisis un prénom de 1 à 40 caractères.");
      return;
    }
    setError("");
    void request.run(
      async () => {
        const session = await state.service.saveName(normalized);
        state.setSession(session);
      },
      () => {
        Keyboard.dismiss();
        closeSpaceDialog();
      },
    );
  };
  return (
    <Sheet
      title="Comment t’appeler ?"
      onClose={closeSpaceDialog}
      busy={request.pending}
    >
      <Copy variant="small" muted>
        Ton prénom accompagne tes mots et tes contributions.
      </Copy>
      <Field
        label="Ton prénom"
        placeholder="Alex"
        value={name}
        onChangeText={(value) => {
          setName(value);
          setError("");
        }}
        autoCapitalize="words"
        autoComplete="given-name"
        maxLength={40}
        returnKeyType="done"
        onSubmitEditing={save}
        editable={!request.pending}
        error={error}
      />
      {!!request.error && <Notice error>{request.error}</Notice>}
      <Button busy={request.pending} onPress={save}>
        Enregistrer
      </Button>
    </Sheet>
  );
}
function Preferences() {
  const state = useOnboarding();
  const preferences = useSpace();
  const request = useRequest();
  const { colors } = useUnsaidTheme();
  const [permission, setPermission] = useState<"granted" | "denied" | null>(
    null,
  );
  const [permissionError, setPermissionError] = useState("");
  const [blocked, setBlocked] = useState(false);
  const returning = useRef(false);
  const mounted = useRef(true);
  const check = useCallback(
    () =>
      readNotificationPermission().then(
        (next) => {
          if (mounted.current) {
            setPermission(next);
            setPermissionError("");
          }
          return next;
        },
        () => {
          if (mounted.current)
            setPermissionError(
              "Impossible de lire l’autorisation des notifications. Réessaie.",
            );
          return null;
        },
      ),
    [],
  );
  useEffect(() => {
    mounted.current = true;
    void check();
    return () => {
      mounted.current = false;
    };
  }, [check]);
  const saveNotifications = async (choice: NotificationChoice) => {
    const session = await state.service.saveNotificationChoice(choice);
    state.setSession(session);
  };
  useEffect(() => {
    const sub = AppState.addEventListener("change", (status) => {
      if (status !== "active") return;
      if (returning.current) {
        returning.current = false;
        void request.run(async () => {
          const next = await check();
          if (next) {
            await saveNotifications(next);
            setBlocked(next === "denied");
          }
        });
      } else void check();
    });
    return () => sub.remove();
  });
  const enabled =
    permission === "granted" && state.session?.notifications === "granted";
  const toggle = () =>
    void request.run(async () => {
      if (enabled) {
        await saveNotifications("later");
        setBlocked(false);
        return;
      }
      const next = await requestNotificationPermission();
      setPermission(next);
      await saveNotifications(next);
      setBlocked(next === "denied");
    });
  if (!preferences.data || preferences.error)
    return (
      <Sheet title="À votre rythme" onClose={closeSpaceDialog}>
        {preferences.error ? (
          <>
            <Notice error>{preferences.error}</Notice>
            <Button onPress={() => void preferences.refresh()}>
              Réessayer
            </Button>
          </>
        ) : (
          <ActivityIndicator
            accessibilityLabel="Chargement de tes préférences"
            color={colors.primary}
          />
        )}
      </Sheet>
    );
  const appearance = preferences.data.appearance;
  return (
    <Sheet
      title="À votre rythme"
      onClose={closeSpaceDialog}
      busy={request.pending}
    >
      <Copy variant="small" muted>
        Les signaux utiles, la lumière qui te va.
      </Copy>
      {permissionError ? (
        <>
          <Notice error>{permissionError}</Notice>
          <Button neutral onPress={() => void check()}>
            Réessayer
          </Button>
        </>
      ) : permission === null ? (
        <ActivityIndicator
          accessibilityLabel="Vérification des notifications"
          color={colors.primary}
        />
      ) : (
        <Choice
          icon="bell"
          title={enabled ? "Notifications activées" : "Notifications coupées"}
          subtitle={
            enabled
              ? "Les mots restent invisibles en aperçu."
              : "Retrouve vos contenus dans Unsaid."
          }
          selected={enabled}
          onPress={toggle}
          disabled={request.pending}
        />
      )}
      {blocked && (
        <>
          <Notice>
            {Platform.OS === "web"
              ? "Les notifications se règlent dans l’application mobile."
              : "Les alertes sont bloquées sur ton téléphone. Tu peux les autoriser dans ses réglages."}
          </Notice>
          {Platform.OS !== "web" && (
            <Button
              neutral
              busy={request.pending}
              onPress={() =>
                void request.run(async () => {
                  returning.current = true;
                  try {
                    await Linking.openSettings();
                  } catch (error) {
                    returning.current = false;
                    throw error;
                  }
                })
              }
            >
              Ouvrir les réglages
            </Button>
          )}
        </>
      )}
      <Copy variant="h3">Apparence</Copy>
      <Copy variant="small" style={{ color: colors.primary }}>
        {appearance === "system"
          ? "Selon mon téléphone"
          : appearance === "light"
            ? "Clair"
            : "Sombre"}
      </Copy>
      {(["light", "dark"] as const).map((value) => (
        <Choice
          key={value}
          icon="heart"
          title={value === "light" ? "Clair" : "Sombre"}
          subtitle={
            value === "light"
              ? "Un halo rose et des cartes blanches."
              : "Des nuances prune et rose tendre."
          }
          disabled={request.pending}
          onPress={() =>
            void request.run(async () => {
              preferences.setData(
                await preferences.service.setAppearance(value),
              );
            })
          }
        />
      ))}
      {!!request.error && <Notice error>{request.error}</Notice>}
      <Button disabled={request.pending} onPress={closeSpaceDialog}>
        C’est parfait
      </Button>
    </Sheet>
  );
}
function Help() {
  const { colors } = useUnsaidTheme();
  return (
    <Sheet title="Une place pour chaque chose" onClose={closeSpaceDialog}>
      {[
        [
          "Messages",
          "Un signal annonce le dépôt. Après révélation, un temps pour en parler peut être proposé et accepté. Le scellement garde ses mots et sa date définitifs.",
        ],
        [
          "Journal",
          "Tes pages sont privées. Tu partages une note choisie ; les notes reçues accueillent des emojis.",
        ],
        [
          "Nos souvenirs",
          "Photos, dates et anecdotes composent votre mémoire commune. Chacun y apporte sa voix.",
        ],
      ].map(([title, copy]) => (
        <HelpSection
          key={title}
          title={title}
          copy={copy}
          color={colors.primary}
        />
      ))}
      <Button onPress={closeSpaceDialog}>J’ai compris</Button>
    </Sheet>
  );
}
function HelpSection({
  title,
  copy,
  color,
}: {
  title: string;
  copy: string;
  color: string;
}) {
  return (
    <>
      <Copy variant="h3" style={{ color }}>
        {title}
      </Copy>
      <Copy variant="small" muted>
        {copy}
      </Copy>
    </>
  );
}
function Logout() {
  const state = useOnboarding();
  const memories = useMemories();
  const request = useRequest();
  return (
    <Sheet
      centered
      title="Se déconnecter ?"
      onClose={closeSpaceDialog}
      busy={request.pending}
    >
      <Copy variant="small" muted>
        Ton adresse e-mail te permettra de retrouver ton espace.
      </Copy>
      {!!request.error && <Notice error>{request.error}</Notice>}
      <Button
        busy={request.pending}
        onPress={() =>
          void request.run(async () => {
            await memories.flushDraft();
            await state.service.signOut();
            state.setChallenge(null);
            state.setCandidate(null);
            state.setEmail("");
            state.setSession(null);
            // Account providers reset local state; SpaceGate returns to welcome.
          })
        }
      >
        Me déconnecter
      </Button>
      <Button neutral disabled={request.pending} onPress={closeSpaceDialog}>
        Rester ici
      </Button>
    </Sheet>
  );
}
