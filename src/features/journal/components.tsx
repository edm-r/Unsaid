import { Image } from "expo-image";
import { Redirect, router } from "expo-router";
import { type PropsWithChildren } from "react";
import { ActivityIndicator } from "react-native";
import { Button, Copy, Screen, Signature } from "@/components/unsaid/ui";
import { useOnboarding } from "@/features/onboarding/provider";
import { useUnsaidTheme } from "@/theme";
import { type Reaction } from "./model";
import { useJournal } from "./provider";

export function JournalGate({ children }: PropsWithChildren) {
  const { session } = useOnboarding();
  const { data, error, refresh } = useJournal();
  const { colors } = useUnsaidTheme();
  if (!session?.partner)
    return (
      <Redirect href={session?.name ? "/link" : session ? "/account" : "/"} />
    );
  if (!data || error)
    return (
      <Screen header={<Signature />}>
        <Copy variant="h2">Retrouvons tes pages.</Copy>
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
export const reactionLabels: Record<Reaction, string> = {
  heart: "Cœur",
  tears: "Émotion",
  hug: "Câlin",
  sparkles: "Étincelles",
};
const images = {
  heart: require("@/assets/reactions/heart.svg"),
  tears: require("@/assets/reactions/tears.svg"),
  hug: require("@/assets/reactions/hug.svg"),
  sparkles: require("@/assets/reactions/sparkles.svg"),
};
export function ReactionImage({ reaction }: { reaction: Reaction }) {
  return (
    <Image
      source={images[reaction]}
      style={{ width: 24, height: 24 }}
      contentFit="contain"
      accessible={false}
    />
  );
}
export function goJournal() {
  if (router.canDismiss()) router.dismissAll();
  router.replace("/journal");
}
export function goNote(id: string) {
  if (router.canDismiss()) router.dismissAll();
  router.replace({ pathname: "/note/[id]", params: { id } });
}
export function journalDialog(
  kind: string,
  id?: string,
  extra: Record<string, string> = {},
) {
  router.push({
    pathname: "/journal-dialog",
    params: { kind, ...(id ? { id } : {}), ...extra },
  });
}
