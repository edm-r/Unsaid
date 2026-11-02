import { Image } from 'expo-image';
import { Redirect, router } from 'expo-router';
import { Pressable, View } from 'react-native';
import { useBootstrap } from '@/auth/provider';
import { Copy, ErrorNotice, Screen } from '@/components/unsaid/ui';
import { initialOf } from '@/features/onboarding/identity';
import { fontFamily, useUnsaidTheme } from '@/theme';

/** The first journey ends in the real, authorized space. Note commands arrive in journey 02. */
export default function SpaceScreen() {
  const query = useBootstrap();
  const { colors } = useUnsaidTheme();
  if (query.data?.gate !== 'READY') return <Redirect href="/connection" />;
  return <Screen top={24} header={<View style={{ height: 64, paddingHorizontal: 24, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
    <View accessibilityLabel="Unsaid, votre espace" style={{ flexDirection: 'row', gap: 6.222, alignItems: 'center' }}><Image source={require('../../assets/brand/space-monogram.svg')} contentFit="contain" style={{ width: 33.1852, height: 33.1852 }} /><Copy style={{ fontFamily: fontFamily.bold, fontSize: 24.888889, lineHeight: 29.037037, letterSpacing: -1.037037, width: 100.59259 }}>unsaid</Copy></View>
    <Pressable accessibilityRole="button" accessibilityLabel="Notre espace, ouvrir le profil" onPress={() => router.push('/profile')} style={{ minWidth: 64, minHeight: 48, flexDirection: 'row', alignItems: 'center' }}>
      {[query.data.couple?.receivedNickname?.value, query.data.couple?.givenNickname?.value].map((name, index) => <View key={index} style={{ width: 36, height: 36, marginLeft: index ? -12 : 0, borderRadius: 18, backgroundColor: index ? colors.surface : colors.blush, alignItems: 'center', justifyContent: 'center' }}><Copy variant="h3" style={{ color: colors.primary }}>{initialOf(name ?? '')}</Copy></View>)}
    </Pressable>
  </View>}><ErrorNotice error={query.error} /></Screen>;
}
