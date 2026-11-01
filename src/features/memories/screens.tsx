import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useCallback, useState } from "react";
import {
  BackHandler,
  Pressable,
  ScrollView,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  BackHeader,
  Button,
  Copy,
  Icon,
  IconButton,
  Pair,
  Screen,
  Signature,
  Title,
} from "@/components/unsaid/ui";
import { BottomTabs, Card, Choice } from "@/features/messages/components";
import { day } from "@/features/messages/date";
import { newClientId, useMessages } from "@/features/messages/provider";
import { useOnboarding } from "@/features/onboarding/provider";
import { palette, shadows, useUnsaidTheme } from "@/theme";
import {
  goMemories,
  goMemory,
  MemoriesGate,
  memoryDialog,
  MemoryImage,
} from "./components";
import { makeDraft, memoryDate, memoryTitle } from "./model";
import { useMemories } from "./provider";

export function MemoriesScreen() {
  return (
    <MemoriesGate>
      <MemoriesHome />
    </MemoriesGate>
  );
}
function MemoriesHome() {
  const { session } = useOnboarding();
  const { data, draft, updateDraft } = useMemories();
  const { colors } = useUnsaidTheme();
  const partner = session!.partner!.name;
  const start = () => {
    if (!draft)
      void updateDraft(makeDraft(newClientId())).catch(() => undefined);
    router.push("/memory-edit");
  };
  return (
    <Screen
      header={
        <>
          <Signature />
          <IconButton
            name="bell"
            label="Notifications"
            onPress={() =>
              router.push({
                pathname: "/notifications",
                params: { preferences: "1" },
              })
            }
          />
          <View
            style={{
              width: 64,
              height: 48,
              justifyContent: "center",
              alignItems: "center",
            }}
          >
            <Pair compact name={session!.name} partner={partner} />
          </View>
        </>
      }
      actions={<BottomTabs active="Souvenirs" />}
      floating={
        <View
          pointerEvents="box-none"
          style={{
            alignItems: "flex-end",
            paddingHorizontal: 24,
            paddingBottom: 24,
            paddingTop: 4,
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Ajouter un souvenir"
            testID="add-memory"
            onPress={start}
            style={{
              width: 56,
              height: 56,
              borderRadius: 999,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: colors.primary,
              boxShadow: shadows.primary,
            }}
          >
            <Icon name="plus" size={24} color={colors.onPrimary} />
          </Pressable>
        </View>
      }
    >
      <Title subtitle="Votre histoire, un moment à la fois.">
        {"Ce qu’on\ngarde à deux."}
      </Title>
      {draft && (
        <Choice
          icon="edit"
          title="Reprendre ton souvenir"
          subtitle="Tes changements sont restés ici."
          onPress={start}
        />
      )}
      {!data!.memories.length ? (
        <Card centered>
          <Icon name="photo" size={48} />
          <Copy variant="h2" style={{ textAlign: "center" }}>
            Une mémoire à deux.
          </Copy>
          <Copy variant="small" muted style={{ textAlign: "center" }}>
            Une photo, une date ou quelques mots suffisent.
          </Copy>
          <Button style={{ alignSelf: "stretch" }} onPress={start}>
            Commencer
          </Button>
        </Card>
      ) : (
        <View style={{ gap: 16 }}>
          {[...data!.memories]
            .sort((a, b) => b.createdAt - a.createdAt)
            .map((m) => (
              <Pressable
                key={m.id}
                accessibilityRole="button"
                accessibilityLabel={memoryTitle(m)}
                onPress={() =>
                  router.push({
                    pathname: "/memory/[id]",
                    params: { id: m.id },
                  })
                }
                style={{
                  backgroundColor: colors.surface,
                  padding: m.photos.length ? 12 : 20,
                  gap: 12,
                  borderRadius: 28,
                  boxShadow: shadows.card,
                }}
              >
                {m.photos.length ? (
                  <MemoryImage photo={m.photos[0]} height={224} radius={20} />
                ) : (
                  <Icon
                    name={m.date ? "calendar" : "book"}
                    size={28}
                    color={colors.primary}
                  />
                )}
                <Copy variant="h3">{memoryTitle(m)}</Copy>
                {m.date ? (
                  <Copy
                    variant={m.photos.length ? "small" : "h2"}
                    style={{
                      color: m.photos.length ? colors.muted : colors.primary,
                    }}
                  >
                    {memoryDate(m.date)}
                  </Copy>
                ) : (
                  !m.photos.length &&
                  !!m.body && (
                    <Copy variant="small" muted numberOfLines={3}>
                      {m.body}
                    </Copy>
                  )
                )}
                <Copy variant="small" muted>
                  Ajouté par {m.author === "self" ? session!.name : partner}
                </Copy>
              </Pressable>
            ))}
        </View>
      )}
    </Screen>
  );
}
export function MemoryScreen() {
  return (
    <MemoriesGate>
      <MemoryReader />
    </MemoriesGate>
  );
}
function MemoryReader() {
  const { now } = useMessages();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, setDetailDraft } = useMemories();
  const { session } = useOnboarding();
  const { colors } = useUnsaidTheme();
  const m = data!.memories.find((m) => m.id === id);
  if (!m)
    return (
      <Screen header={<BackHeader label="Souvenirs" onBack={goMemories} />}>
        <Copy>Ce souvenir n’est plus disponible.</Copy>
        <Button onPress={goMemories}>Revenir aux souvenirs</Button>
      </Screen>
    );
  const ownDetail = m.details.find((d) => d.author === "self");
  return (
    <Screen
      header={
        <>
          <BackHeader label="À nous deux" onBack={goMemories} />
          <IconButton
            name="settings"
            label="Gérer ce souvenir"
            onPress={() => memoryDialog("options", id)}
          />
        </>
      }
      actions={
        <Button
          onPress={() => {
            setDetailDraft({ id, body: ownDetail?.body ?? "" });
            memoryDialog("detail", id);
          }}
        >
          {ownDetail ? "Modifier mon détail" : "Ajouter un détail"}
        </Button>
      }
    >
      {m.photos.length ? (
        m.photos.map((photo, index) => (
          <Pressable
            key={photo.id}
            accessibilityRole="button"
            accessibilityLabel={`Ouvrir la photo ${index + 1}`}
            onPress={() =>
              router.push({
                pathname: "/memory-photo",
                params: { id, index: String(index) },
              })
            }
          >
            <MemoryImage photo={photo} height={278} radius={28} />
          </Pressable>
        ))
      ) : (
        <View
          style={{
            backgroundColor: colors.blush,
            padding: 16,
            minHeight: 120,
            borderRadius: 28,
            gap: 12,
            justifyContent: "center",
            alignItems: "center",
          }}
        >
          <Icon
            name={m.date ? "calendar" : "book"}
            size={28}
            color={colors.primary}
          />
          <Copy
            variant={m.date ? "h2" : "h3"}
            style={{ color: colors.primary }}
          >
            {m.date ? memoryDate(m.date) : "Un moment à nous"}
          </Copy>
        </View>
      )}
      <View style={{ gap: 12 }}>
        <Copy variant="h1">{memoryTitle(m)}</Copy>
        {!!m.date && (
          <Copy variant="small" style={{ color: colors.primary }}>
            {memoryDate(m.date)}
          </Copy>
        )}
        {!!m.body && <Copy variant="reading">{m.body}</Copy>}
        <Copy variant="small" muted>
          Ajouté par{" "}
          {m.author === "self" ? session!.name : session!.partner!.name}
        </Copy>
      </View>
      {[...m.details]
        .sort(
          (a, b) => Number(a.author === "self") - Number(b.author === "self"),
        )
        .map((d) => (
          <Card
            key={d.author}
            blush={d.author === "self"}
            padding={20}
            gap={12}
          >
            <Copy variant="h3">
              {d.author === "self"
                ? "Ta façon de te souvenir"
                : "Le détail que je garde"}
            </Copy>
            <Copy>{d.body}</Copy>
            <Copy variant="small" muted>
              {d.author === "self" ? session!.name : session!.partner!.name} ·{" "}
              {now - d.updatedAt < 60_000 ? "à l’instant" : day(d.updatedAt)}
            </Copy>
            {d.author === "self" && (
              <Button neutral onPress={() => memoryDialog("remove-detail", id)}>
                Retirer mon détail
              </Button>
            )}
          </Card>
        ))}
    </Screen>
  );
}
export function MemoryPhotoScreen() {
  return (
    <MemoriesGate>
      <MemoryPhoto />
    </MemoriesGate>
  );
}
function MemoryPhoto() {
  const { id, index } = useLocalSearchParams<{ id: string; index?: string }>();
  const { data } = useMemories();
  const { height } = useWindowDimensions();
  const m = data!.memories.find((m) => m.id === id);
  const [page, setPage] = useState(Number(index) || 0);
  const photo = m?.photos[Math.max(0, Math.min(page, m.photos.length - 1))];
  const close = useCallback(() => {
    if (router.canGoBack()) router.back();
    else goMemory(id);
  }, [id]);
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        close();
        return true;
      });
      return () => sub.remove();
    }, [close]),
  );
  if (!m || !photo)
    return (
      <Screen
        header={
          <BackHeader label="Votre souvenir" onBack={() => goMemory(id)} />
        }
      >
        <Copy>Cette photo n’est plus disponible.</Copy>
      </Screen>
    );
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: palette.night }}>
      <StatusBar style="light" />
      <View
        style={{
          paddingHorizontal: 24,
          paddingTop: 12,
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Fermer la photo"
          onPress={close}
          style={{
            width: 48,
            height: 48,
            justifyContent: "center",
            alignItems: "center",
          }}
        >
          <Icon name="close" size={24} color={palette.white} />
        </Pressable>
        <Copy variant="small" style={{ color: palette.white }}>
          Votre souvenir
        </Copy>
      </View>
      <ScrollView
        contentContainerStyle={{ paddingTop: 16, paddingBottom: 24, gap: 16 }}
      >
        <MemoryImage
          photo={photo}
          height={Math.min(520, height * 0.66)}
          radius={0}
          contain
        />
        <View style={{ paddingHorizontal: 24, gap: 8 }}>
          <Copy
            variant="h3"
            style={{ color: palette.white, textAlign: "center" }}
          >
            {memoryTitle(m)}
          </Copy>
          {!!m.date && (
            <Copy
              variant="small"
              style={{ color: palette.white, textAlign: "center" }}
            >
              {memoryDate(m.date)}
            </Copy>
          )}
          {m.photos.length > 1 && (
            <View
              style={{ flexDirection: "row", alignItems: "center", gap: 12 }}
            >
              <Button
                compact
                neutral
                disabled={page <= 0}
                onPress={() => setPage((p) => p - 1)}
              >
                Précédente
              </Button>
              <Copy
                variant="small"
                style={{ flex: 1, color: palette.white, textAlign: "center" }}
              >
                {page + 1} / {m.photos.length}
              </Copy>
              <Button
                compact
                neutral
                disabled={page >= m.photos.length - 1}
                onPress={() => setPage((p) => p + 1)}
              >
                Suivante
              </Button>
            </View>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
