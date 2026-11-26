import { ActivityIndicator, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, Copy, Icon } from '@/components/unsaid/ui';
import { useUnsaidTheme } from '@/theme';
import { useProtection } from './provider';
import { protectionErrorMessage } from './copy';

/** Public presentation; no account, route, message or draft is rendered here. */
export function LockScreen() {
  const { snapshot, unlock, retry } = useProtection();
  const { colors } = useUnsaidTheme();
  const error = protectionErrorMessage(snapshot.error);
  const initializing = snapshot.policy !== 'enabled' || snapshot.error === 'native' || snapshot.error === 'storage';
  return <SafeAreaView testID="protection-lock-screen" style={{ flex: 1, backgroundColor: colors.surface }}>
    <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, gap: 20 }}>
      <Icon name="protectionLock" slot={48} darkTone="primary" />
      <Copy variant="h1" accessibilityRole="header" style={{ textAlign: 'center' }}>Unsaid verrouillé</Copy>
      {initializing && !error ? <ActivityIndicator accessibilityLabel="Vérification de la protection" color={colors.primary} /> : <View style={{ width: '100%', maxWidth: 310 }}>
        <Button label={initializing ? 'Réessayer' : 'Déverrouiller Unsaid'} busy={snapshot.busy} onPress={() => { void (initializing ? retry() : unlock()); }} />
      </View>}
      {error && <Copy variant="small" accessibilityRole="alert" style={{ color: colors.error, textAlign: 'center' }}>{error}</Copy>}
    </View>
  </SafeAreaView>;
}
