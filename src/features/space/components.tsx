import { Redirect, router } from "expo-router";
import { type PropsWithChildren } from "react";
import { Keyboard, Pressable } from "react-native";
import { IconButton, Pair, Signature } from "@/components/unsaid/ui";
import { destination } from "@/features/onboarding/model";
import { useOnboarding } from "@/features/onboarding/provider";

export function SpaceGate({ children }: PropsWithChildren) {
  const { session } = useOnboarding();
  return session?.partner ? children : <Redirect href={destination(session)} />;
}
export function HomeHeader() {
  const { session } = useOnboarding();
  return (
    <>
      <Signature />
      <IconButton
        name="bell"
        label="Votre activité"
        onPress={() => router.push("/activity")}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Notre espace"
        onPress={() => router.push("/our-space")}
        style={({ pressed }) => ({
          width: 64,
          minHeight: 48,
          justifyContent: "center",
          alignItems: "center",
          opacity: pressed ? 0.6 : 1,
        })}
      >
        <Pair
          compact
          name={session?.name ?? ""}
          partner={session?.partner?.name ?? ""}
        />
      </Pressable>
    </>
  );
}
export function backToHome() {
  if (router.canGoBack()) router.back();
  else router.replace("/space");
}
export function openSpaceDialog(
  kind: "profile" | "preferences" | "help" | "logout",
) {
  router.push({ pathname: "/space-dialog", params: { kind } });
}
export function closeSpaceDialog() {
  Keyboard.dismiss();
  router.dismissTo("/our-space");
}
