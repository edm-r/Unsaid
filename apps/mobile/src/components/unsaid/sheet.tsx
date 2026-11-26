import type { PropsWithChildren } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ProtectedModal } from '@/features/protection/protected-modal';
import { useUnsaidTheme } from '@/theme';
import { Copy, Icon } from './ui';

export function Sheet({ visible, title, children, busy = false, onClose }: PropsWithChildren<{ visible: boolean; title: string; busy?: boolean; onClose: () => void }>) {
  const { colors } = useUnsaidTheme();
  const insets = useSafeAreaInsets();
  const close = () => { if (!busy) onClose(); };
  return <ProtectedModal visible={visible} transparent animationType="slide" onRequestClose={close} statusBarTranslucent>
    <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(41,25,40,0.28)' }}>
      <Pressable accessibilityRole="button" accessibilityLabel={`Fermer ${title}`} onPress={close} disabled={busy} style={{ flex: 1 }} />
      <View accessibilityViewIsModal style={{ maxHeight: '88%', backgroundColor: colors.surface, borderTopLeftRadius: 32, borderTopRightRadius: 32 }}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 24, paddingBottom: Math.max(24, insets.bottom), gap: 16 }}>
          <View style={{ height: 8, alignItems: 'center' }}><View style={{ width: 40, height: 4, borderRadius: 2, backgroundColor: colors.border }} /></View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Copy variant="h2" accessibilityRole="header" style={{ flex: 1 }}>{title}</Copy>
            <Pressable accessibilityRole="button" accessibilityLabel={`Fermer ${title}`} disabled={busy} onPress={close} style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: colors.soft, justifyContent: 'center', alignItems: 'center' }}><Icon name="close" darkTone="text" /></Pressable>
          </View>
          {children}
        </ScrollView>
      </View>
    </View>
  </ProtectedModal>;
}
