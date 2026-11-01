import { router, useFocusEffect } from "expo-router";
import { useCallback, useMemo } from "react";
import { ActivityIndicator, View } from "react-native";
import {
  BackHeader,
  Button,
  Copy,
  Icon,
  Notice,
  Screen,
  Title,
} from "@/components/unsaid/ui";
import { Card, Choice } from "@/features/messages/components";
import { useMessages } from "@/features/messages/provider";
import { useJournal } from "@/features/journal/provider";
import { useMemories } from "@/features/memories/provider";
import { useOnboarding } from "@/features/onboarding/provider";
import { useUnsaidTheme } from "@/theme";
import { activitySignals, signalGroups, type Signal } from "./activity";
import { backToHome, openSpaceDialog, SpaceGate } from "./components";

export function OurSpaceScreen() {
  const { session } = useOnboarding();
  const { colors } = useUnsaidTheme();
  return (
    <SpaceGate>
      <Screen
        header={<BackHeader label="Unsaid" onBack={backToHome} />}
        actions={<View style={{ height: 24 }} />}
      >
        <Title subtitle="Votre espace à deux.">
          {session?.name} + {session?.partner?.name}
        </Title>
        <Card blush>
          <View
            style={{ flexDirection: "row", gap: 8 }}
            accessible
            accessibilityLabel={`${session?.name} et ${session?.partner?.name}`}
          >
            {[session?.name, session?.partner?.name].map((name, i) => (
              <View
                key={i}
                style={{
                  width: 56,
                  height: 56,
                  borderRadius: 28,
                  backgroundColor: i ? colors.primary : colors.surface,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Copy
                  variant="h3"
                  style={{ color: i ? colors.onPrimary : colors.primary }}
                >
                  {Array.from(name ?? "")[0]?.toLocaleUpperCase("fr-FR")}
                </Copy>
              </View>
            ))}
          </View>
          <Copy variant="h3">
            {"Une place pour chacun.\nUne histoire commune."}
          </Copy>
        </Card>
        <Choice
          title="Mon profil"
          subtitle="Ton prénom et ton compte."
          icon="users"
          onPress={() => openSpaceDialog("profile")}
        />
        <Choice
          title="À ton rythme"
          subtitle="Notifications et apparence."
          icon="settings"
          onPress={() => openSpaceDialog("preferences")}
        />
        <Choice
          title="Comprendre Unsaid"
          subtitle="Les repères de vos trois espaces."
          icon="book"
          onPress={() => openSpaceDialog("help")}
        />
        <Choice
          title="Se déconnecter"
          subtitle="Tu pourras retrouver ton espace."
          icon="back"
          onPress={() => openSpaceDialog("logout")}
        />
      </Screen>
    </SpaceGate>
  );
}
export function ActivityScreen() {
  return (
    <SpaceGate>
      <Activity />
    </SpaceGate>
  );
}
function Activity() {
  const { session } = useOnboarding();
  const messages = useMessages();
  const journal = useJournal();
  const memories = useMemories();
  const { colors } = useUnsaidTheme();
  const { refresh: refreshMessages } = messages;
  const { refresh: refreshJournal } = journal;
  const { refresh: refreshMemories } = memories;
  const refresh = useCallback(
    () =>
      Promise.allSettled([
        refreshMessages(),
        refreshJournal(),
        refreshMemories(),
      ]),
    [refreshMessages, refreshJournal, refreshMemories],
  );
  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );
  const ready = messages.data && journal.data && memories.data;
  const error = messages.error || journal.error || memories.error;
  const signals = useMemo(
    () =>
      messages.data && journal.data && memories.data
        ? activitySignals(
            messages.data,
            journal.data,
            memories.data,
            session!.partner!.name,
            messages.now,
          )
        : [],
    [messages.data, messages.now, journal.data, memories.data, session],
  );
  const open = (signal: Signal) => {
    const { kind, id } = signal.target;
    router.push({
      pathname:
        kind === "message"
          ? "/message/[id]"
          : kind === "note"
            ? "/note/[id]"
            : "/memory/[id]",
      params: { id },
    });
  };
  return (
    <Screen
      header={<BackHeader label="Unsaid" onBack={backToHome} />}
      actions={<View style={{ height: 40 }} />}
    >
      <Title subtitle="Les nouveautés de votre espace, au même endroit.">
        {"Vos petits\nsignaux."}
      </Title>
      {error ? (
        <>
          <Notice error>{error}</Notice>
          <Button onPress={() => void refresh()}>Réessayer</Button>
        </>
      ) : !ready ? (
        <ActivityIndicator
          accessibilityLabel="Chargement de votre activité"
          color={colors.primary}
        />
      ) : signals.length ? (
        signalGroups(signals, messages.now).map((group) => (
          <View key={group.title} style={{ gap: 14 }}>
            <Copy variant="label" style={{ color: colors.primary }}>
              {group.title}
            </Copy>
            {group.signals.map((signal) => (
              <Choice
                key={signal.id}
                title={signal.title}
                subtitle={signal.subtitle}
                icon={signal.icon}
                onPress={() => open(signal)}
              />
            ))}
          </View>
        ))
      ) : (
        <Card>
          <Icon name="bell" size={32} />
          <Copy variant="h2">Vos petits signaux commencent ici.</Copy>
          <Copy variant="small" muted>
            Les nouveautés de Messages, du Journal et de vos souvenirs se
            retrouveront dans cette activité.
          </Copy>
        </Card>
      )}
    </Screen>
  );
}
