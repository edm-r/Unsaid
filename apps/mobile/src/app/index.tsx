import { Image } from 'expo-image';
import { router } from 'expo-router';
import { View } from 'react-native';
import { useAuth } from '@/auth/provider';
import { Button, Copy, Screen } from '@/components/unsaid/ui';
import { fontFamily, palette } from '@/theme';

export default function WelcomeScreen() {
  const { challenge } = useAuth();
  const enter = () => router.push(challenge ? '/otp' : '/email');
  return <Screen top={0} haloHeight={640} contentStyle={{ paddingBottom: 16 }} header={<View style={{ height: 64, paddingHorizontal: 24, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
    <View accessibilityLabel="Unsaid" style={{ flexDirection: 'row', alignItems: 'center', gap: 6.222 }}><Image source={require('../../assets/brand/welcome-monogram.svg')} style={{ width: 33.1852, height: 33.1852 }} contentFit="contain" /><Copy style={{ fontFamily: fontFamily.bold, fontSize: 24.888889, lineHeight: 29.037037, letterSpacing: -1.037037, width: 100.59259 }}>unsaid</Copy></View>
    <View style={{ backgroundColor: palette.white, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 5 }}><Copy variant="label" style={{ color: palette.rose }}>Rien que vous</Copy></View>
  </View>} footer={<><Button label="Créer notre espace" onPress={enter} /><Button label="Déjà un compte ? Se connecter" plain plainTone="text" compact onPress={enter} /></>}>
    <Image accessibilityLabel="Un couple enlacé" source={require('../../assets/illustrations/welcome-couple.png')} contentFit="contain" style={{ width: '100%', height: 320 }} />
    <View style={{ marginTop: 16, gap: 16 }}><Copy variant="welcome">{'Un peu plus\nprès de toi.'}</Copy><Copy muted>Les mots qu’on garde. Les moments qu’on partage. Un espace rien qu’à vous.</Copy></View>
  </Screen>;
}
