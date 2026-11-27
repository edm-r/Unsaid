import { ActivityProvider } from '@/features/activity/provider';
import { PlusJakartaSans_400Regular, PlusJakartaSans_500Medium, PlusJakartaSans_600SemiBold, PlusJakartaSans_700Bold, PlusJakartaSans_800ExtraBold, useFonts } from '@expo-google-fonts/plus-jakarta-sans';
import { router, Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { AppProvider, useAuth, useBootstrap } from '@/auth/provider';
import { Button, Copy, ErrorNotice, Screen } from '@/components/unsaid/ui';
import { useUnsaidTheme } from '@/theme';
import { useAction } from '@/features/onboarding/use-action';
import { useNotesRealtime } from '@/features/notes/realtime';
import { useSeparationPending } from '@/features/couples/use-couple-separation';
import { ProtectionBoundary, ProtectionProvider } from '@/features/protection/provider';
import { LockScreen } from '@/features/protection/lock-screen';

function NotesRealtime({ coupleId }: { coupleId: string }) { useNotesRealtime(coupleId); return null; }

void SplashScreen.preventAutoHideAsync().catch(() => undefined);
function Navigation() {
  const auth = useAuth();
  const bootstrap = useBootstrap();
  const { colors, scheme } = useUnsaidTheme();
  const reconnect = useAction();
  const generation = auth.snapshot.generation;
  const [boundary, setBoundary] = useState<{ generation: number; coupleId: string | null; revision: number; destination: '/space' | '/connection' | null }>({
    generation, coupleId: bootstrap.data?.couple?.id ?? null, revision: 0, destination: null,
  });
  const coupleId = bootstrap.data ? bootstrap.data.couple?.id ?? null : boundary.coupleId;
  if (boundary.generation !== generation) setBoundary({ generation, coupleId, revision: boundary.revision + 1, destination: null });
  else if (bootstrap.data && boundary.coupleId !== coupleId) {
    const endedOrReplaced = !!boundary.coupleId;
    setBoundary({ generation, coupleId, revision: boundary.revision + Number(endedOrReplaced),
      destination: endedOrReplaced ? bootstrap.data.gate === 'READY' ? '/space' : '/connection' : null });
  }
  const separationPending = useSeparationPending(bootstrap.data?.couple?.id ?? null);
  useEffect(() => {
    if (!boundary.destination) return;
    router.dismissAll();
    router.replace(boundary.destination);
  }, [boundary.destination, boundary.revision]);
  if (!auth.initialReady || auth.snapshot.status === 'loading') return <Screen><View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 20 }}><ActivityIndicator color={colors.primary} /><Copy>Ouverture de ton espace…</Copy></View></Screen>;
  if (auth.pendingAccountPurge && !auth.initialError) return <Screen><View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 20 }}><ActivityIndicator color={colors.primary} /><Copy>Déconnexion en cours…</Copy></View></Screen>;
  if (auth.initialError || auth.snapshot.status === 'recovery') return <Screen><View style={{ flex: 1, justifyContent: 'center', gap: 20 }}><Copy variant="h1">Retrouvons ton espace.</Copy><ErrorNotice error={reconnect.error ?? auth.initialError ?? auth.snapshot.error} /><Button label="Réessayer" onPress={auth.retryInitialization} disabled={reconnect.busy} /><Button label="Me reconnecter par e-mail" secondary busy={reconnect.busy} onPress={() => { void reconnect.run('reconnect', () => auth.logout()); }} /></View></Screen>;
  const signedIn = auth.snapshot.status === 'signedIn';
  if (signedIn && !bootstrap.data) return <Screen><View style={{ flex: 1, justifyContent: 'center', gap: 20 }}><Copy variant="h2">Retrouvons votre lien.</Copy>{bootstrap.error ? <><ErrorNotice error={bootstrap.error} /><Button label="Réessayer" onPress={() => { void bootstrap.refetch(); }} busy={bootstrap.isFetching} /></> : <ActivityIndicator color={colors.primary} />}</View></Screen>;
  // SDK 58's implicit protected-route fallback uses filesystem route ordering,
  // not the Screen order below. Select the landing route only when a guard fails.
  const authenticatedEntry = separationPending ? '/profile' : bootstrap.data?.gate === 'READY' ? '/space' : '/connection';
  return <>{signedIn && !separationPending && bootstrap.data?.gate === 'READY' && bootstrap.data.couple && <NotesRealtime key={`${auth.snapshot.generation}:${bootstrap.data.couple.id}`} coupleId={bootstrap.data.couple.id} />}<StatusBar style={scheme === 'dark' ? 'light' : 'dark'} /><Stack key={`${generation}:${boundary.revision}`} screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
    <Stack.Protected guard={!signedIn} redirectTo={authenticatedEntry}><Stack.Screen name="index" /><Stack.Screen name="email" /><Stack.Screen name="otp" /></Stack.Protected>
    <Stack.Protected guard={signedIn} redirectTo="/"><Stack.Screen name="connection" /><Stack.Screen name="profile" /></Stack.Protected>
    <Stack.Protected guard={signedIn && !separationPending && bootstrap.data?.gate === 'READY'} redirectTo={signedIn ? separationPending ? '/profile' : '/connection' : '/'}><Stack.Screen name="space" /><Stack.Screen name="note" /><Stack.Screen name="discussion" /></Stack.Protected>
  </Stack></>;
}
export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({ PlusJakartaSans_400Regular, PlusJakartaSans_500Medium, PlusJakartaSans_600SemiBold, PlusJakartaSans_700Bold, PlusJakartaSans_800ExtraBold });
  useEffect(() => { if (fontsLoaded || fontError) void SplashScreen.hideAsync(); }, [fontsLoaded, fontError]);
  if (!fontsLoaded && !fontError) return null;
  if (fontError) return <Screen><Copy>Les polices n’ont pas pu être chargées. Ferme puis rouvre Unsaid.</Copy></Screen>;
  return <AppProvider><ProtectionProvider><ActivityProvider><ProtectionBoundary publicCover lockedContent={<LockScreen />}><Navigation /></ProtectionBoundary></ActivityProvider></ProtectionProvider></AppProvider>;
}
