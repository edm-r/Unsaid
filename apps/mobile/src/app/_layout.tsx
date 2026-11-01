import { PlusJakartaSans_400Regular, PlusJakartaSans_500Medium, PlusJakartaSans_600SemiBold, PlusJakartaSans_700Bold, PlusJakartaSans_800ExtraBold, useFonts } from '@expo-google-fonts/plus-jakarta-sans';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { AppProvider, useAuth, useBootstrap } from '@/auth/provider';
import { Button, Copy, ErrorNotice, Screen } from '@/components/unsaid/ui';
import { useUnsaidTheme } from '@/theme';
import { useAction } from '@/features/onboarding/use-action';

void SplashScreen.preventAutoHideAsync().catch(() => undefined);
function Navigation() {
  const auth = useAuth();
  const bootstrap = useBootstrap();
  const { colors, scheme } = useUnsaidTheme();
  const reconnect = useAction();
  if (!auth.initialReady || auth.snapshot.status === 'loading') return <Screen><View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 20 }}><ActivityIndicator color={colors.primary} /><Copy>Ouverture de ton espace…</Copy></View></Screen>;
  if (auth.initialError || auth.snapshot.status === 'recovery') return <Screen><View style={{ flex: 1, justifyContent: 'center', gap: 20 }}><Copy variant="h1">Retrouvons ton espace.</Copy><ErrorNotice error={reconnect.error ?? auth.initialError ?? auth.snapshot.error} /><Button label="Réessayer" onPress={auth.retryInitialization} disabled={reconnect.busy} /><Button label="Me reconnecter par e-mail" secondary busy={reconnect.busy} onPress={() => { void reconnect.run('reconnect', () => auth.logout()); }} /></View></Screen>;
  const signedIn = auth.snapshot.status === 'signedIn';
  if (signedIn && !bootstrap.data) return <Screen><View style={{ flex: 1, justifyContent: 'center', gap: 20 }}><Copy variant="h2">Retrouvons votre lien.</Copy>{bootstrap.error ? <><ErrorNotice error={bootstrap.error} /><Button label="Réessayer" onPress={() => { void bootstrap.refetch(); }} busy={bootstrap.isFetching} /></> : <ActivityIndicator color={colors.primary} />}</View></Screen>;
  return <><StatusBar style={scheme === 'dark' ? 'light' : 'dark'} /><Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
    <Stack.Protected guard={!signedIn}><Stack.Screen name="index" /><Stack.Screen name="email" /><Stack.Screen name="otp" /></Stack.Protected>
    <Stack.Protected guard={signedIn}><Stack.Screen name="connection" /><Stack.Screen name="profile" /></Stack.Protected>
    <Stack.Protected guard={signedIn && bootstrap.data?.gate === 'READY'}><Stack.Screen name="space" /></Stack.Protected>
  </Stack></>;
}
export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({ PlusJakartaSans_400Regular, PlusJakartaSans_500Medium, PlusJakartaSans_600SemiBold, PlusJakartaSans_700Bold, PlusJakartaSans_800ExtraBold });
  useEffect(() => { if (fontsLoaded || fontError) void SplashScreen.hideAsync(); }, [fontsLoaded, fontError]);
  if (!fontsLoaded && !fontError) return null;
  if (fontError) return <Screen><Copy>Les polices n’ont pas pu être chargées. Ferme puis rouvre Unsaid.</Copy></Screen>;
  return <AppProvider><Navigation /></AppProvider>;
}
