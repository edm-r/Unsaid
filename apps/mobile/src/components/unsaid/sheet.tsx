import { useEffect, useLayoutEffect, useRef, type ComponentRef, type PropsWithChildren } from 'react';
import { AccessibilityInfo, BackHandler, Keyboard, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useIsFocused } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ProtectedModal } from '@/features/protection/protected-modal';
import { useProtection } from '@/features/protection/provider';
import { useUnsaidTheme } from '@/theme';
import { Copy, Icon } from './ui';

export function Sheet({ visible, title, children, busy = false, onClose }: PropsWithChildren<{ visible: boolean; title: string; busy?: boolean; onClose: () => void }>) {
  const { colors } = useUnsaidTheme();
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const { snapshot } = useProtection();
  const latestClose = useRef(onClose);
  useLayoutEffect(() => { latestClose.current = onClose; }, [onClose]);
  const heading = useRef<ComponentRef<typeof View>>(null);
  const android = Platform.OS === 'android';
  const open = visible && focused;
  const close = () => { if (!busy && (!android || snapshot.access === 'open')) { if (android) Keyboard.dismiss(); onClose(); } };
  useEffect(() => {
    if (!android || !open) return;
    Keyboard.dismiss();
  }, [android, open]);
  useEffect(() => {
    if (!android || !open) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!busy && snapshot.access === 'open') { Keyboard.dismiss(); latestClose.current(); }
      return true;
    });
    return () => subscription.remove();
  }, [android, busy, open, snapshot.access]);
  useEffect(() => {
    if (android && visible && !focused) latestClose.current();
  }, [android, focused, visible]);
  useEffect(() => {
    if (!android || !open || snapshot.access !== 'open') return;
    const frame = requestAnimationFrame(() => { if (heading.current) AccessibilityInfo.sendAccessibilityEvent(heading.current, 'focus'); });
    return () => cancelAnimationFrame(frame);
  }, [android, open, snapshot.access, title]);
  const content = (
    <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(41,25,40,0.28)' }}>
      <Pressable accessible={android ? false : undefined} importantForAccessibility={android ? 'no' : undefined}
        accessibilityRole="button" accessibilityLabel={`Fermer ${title}`} onPress={close} disabled={busy} style={{ flex: 1 }} />
      <View accessibilityViewIsModal style={{ maxHeight: '88%', backgroundColor: colors.surface, borderTopLeftRadius: 32, borderTopRightRadius: 32 }}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 24, paddingBottom: Math.max(24, insets.bottom), gap: 16 }}>
          <View style={{ height: 8, alignItems: 'center' }}><View style={{ width: 40, height: 4, borderRadius: 2, backgroundColor: colors.border }} /></View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            {android ? <View ref={heading} accessible accessibilityRole="header" accessibilityLabel={title} style={{ flex: 1 }}><Copy variant="h2">{title}</Copy></View>
              : <Copy variant="h2" accessibilityRole="header" style={{ flex: 1 }}>{title}</Copy>}
            <Pressable accessibilityRole="button" accessibilityLabel={`Fermer ${title}`} disabled={busy} onPress={close} style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: colors.soft, justifyContent: 'center', alignItems: 'center' }}><Icon name="close" darkTone="text" /></Pressable>
          </View>
          {children}
        </ScrollView>
      </View>
    </View>
  );
  if (android) return open ? <View testID="profile-preferences-sheet" style={StyleSheet.absoluteFill}>{content}</View> : null;
  return <ProtectedModal visible={visible} transparent animationType="slide" onRequestClose={close} statusBarTranslucent>{content}</ProtectedModal>;
}
