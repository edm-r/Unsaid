import { Image } from "expo-image";
import { Redirect, router } from "expo-router";
import { type PropsWithChildren, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { Button, Copy, Icon, Screen, Signature } from "@/components/unsaid/ui";
import { useOnboarding } from "@/features/onboarding/provider";
import { palette, useUnsaidTheme } from "@/theme";
import { type Photo } from "./model";
import { photoSource } from "./photos";
import { useMemories } from "./provider";
export function MemoriesGate({ children }: PropsWithChildren) {
  const { session } = useOnboarding();
  const { data, error, refresh } = useMemories();
  const { colors } = useUnsaidTheme();
  if (!session?.partner)
    return (
      <Redirect href={session?.name ? "/link" : session ? "/account" : "/"} />
    );
  if (!data || error)
    return (
      <Screen header={<Signature />}>
        <Copy variant="h2">Retrouvons vos souvenirs.</Copy>
        {error ? (
          <>
            <Copy>{error}</Copy>
            <Button onPress={() => void refresh()}>Réessayer</Button>
          </>
        ) : (
          <ActivityIndicator color={colors.primary} />
        )}
      </Screen>
    );
  return children;
}
export function goMemories() {
  if (router.canDismiss()) router.dismissAll();
  router.replace("/memories");
}
export function goMemory(id: string) {
  if (router.canDismiss()) router.dismissAll();
  router.replace({ pathname: "/memory/[id]", params: { id } });
}
export function memoryDialog(kind: string, id?: string) {
  router.push({
    pathname: "/memory-dialog",
    params: { kind, ...(id ? { id } : {}) },
  });
}
export function MemoryImage({
  photo,
  height,
  radius = 24,
  contain = false,
}: {
  photo: Photo;
  height: number;
  radius?: number;
  contain?: boolean;
}) {
  const { colors } = useUnsaidTheme();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  return (
    <View
      style={{
        height,
        width: "100%",
        borderRadius: radius,
        overflow: "hidden",
        backgroundColor: contain ? palette.night : colors.soft,
      }}
    >
      {failed ? (
        <View
          style={{
            flex: 1,
            padding: 16,
            gap: 8,
            justifyContent: "center",
            alignItems: "center",
          }}
        >
          <Icon name="photo" />
          <Copy variant="small">Cette photo n’a pas pu être affichée.</Copy>
          <Button
            compact
            neutral
            onPress={() => {
              setAttempt((a) => a + 1);
              setFailed(false);
            }}
          >
            Réessayer
          </Button>
        </View>
      ) : (
        <Image
          key={`${photo.id}-${attempt}`}
          source={photoSource(photo)}
          style={{ width: "100%", height: "100%" }}
          contentFit={contain ? "contain" : "cover"}
          onError={() => setFailed(true)}
          accessibilityLabel="Photo de votre souvenir"
        />
      )}
    </View>
  );
}
