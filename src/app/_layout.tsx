import {
  PlusJakartaSans_400Regular,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
  PlusJakartaSans_800ExtraBold,
  useFonts,
} from "@expo-google-fonts/plus-jakarta-sans";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { ActivityIndicator, View } from "react-native";

import { Button, Copy, Notice } from "@/components/unsaid/ui";
import {
  OnboardingProvider,
  useOnboarding,
} from "@/features/onboarding/provider";
import { MessagesProvider } from "@/features/messages/provider";
import { JournalProvider } from "@/features/journal/provider";
import { SpaceProvider, useSpace } from "@/features/space/provider";
import { MemoriesProvider } from "@/features/memories/provider";
import { MessagesToast } from "@/features/messages/components";
import { useUnsaidTheme } from "@/theme";

void SplashScreen.preventAutoHideAsync();
export const unstable_settings = { anchor: "index" };

function Routes() {
  const { ready, restoreError, restore } = useOnboarding();
  const { colors, scheme } = useUnsaidTheme();
  const preferences = useSpace();
  useEffect(() => {
    if (ready && (preferences.data || preferences.error))
      void SplashScreen.hideAsync();
  }, [ready, preferences.data, preferences.error]);
  if (!ready)
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: colors.bg,
          justifyContent: "center",
        }}
      >
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  if (restoreError)
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: colors.bg,
          justifyContent: "center",
          padding: 24,
          gap: 20,
        }}
      >
        <Copy variant="h2">Retrouvons ton espace.</Copy>
        <Notice error>{restoreError}</Notice>
        <Button
          onPress={() => {
            void restore();
          }}
        >
          Réessayer
        </Button>
      </View>
    );
  return (
    <>
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.bg },
          gestureEnabled: false,
        }}
      >
        <Stack.Screen name="index" />
        <Stack.Screen name="account" />
        <Stack.Screen name="link" />
        <Stack.Screen name="space" />
        <Stack.Screen name="our-space" />
        <Stack.Screen name="activity" />
        <Stack.Screen name="journal" />
        <Stack.Screen name="journal-edit" />
        <Stack.Screen name="note/[id]" />
        <Stack.Screen name="memories" />
        <Stack.Screen name="memory-edit" />
        <Stack.Screen name="memory/[id]" />
        <Stack.Screen name="memory-photo" />
        <Stack.Screen name="compose" />
        <Stack.Screen name="message/[id]" />
        <Stack.Screen name="conversation/[id]" />
        {[
          "code",
          "name",
          "invitation",
          "confirm",
          "notifications",
          "message-dialog",
          "journal-dialog",
          "memory-dialog",
          "space-dialog",
        ].map((name) => (
          <Stack.Screen
            key={name}
            name={name}
            options={{
              presentation: "transparentModal",
              animation: "fade",
              contentStyle: { backgroundColor: "transparent" },
            }}
          />
        ))}
      </Stack>
      <MessagesToast />
    </>
  );
}

export default function RootLayout() {
  const [loaded, error] = useFonts({
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
    PlusJakartaSans_800ExtraBold,
  });
  useEffect(() => {
    if (error) void SplashScreen.hideAsync();
  }, [error]);
  if (!loaded && !error) return null;
  return (
    <OnboardingProvider>
      <SpaceProvider>
        <MessagesProvider>
          <JournalProvider>
            <MemoriesProvider>
              <Routes />
            </MemoriesProvider>
          </JournalProvider>
        </MessagesProvider>
      </SpaceProvider>
    </OnboardingProvider>
  );
}
