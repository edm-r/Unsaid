import { LinearGradient } from 'expo-linear-gradient';
import type { PropsWithChildren } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon } from '@/components/unsaid/ui';
import { halo, palette, shadows, useUnsaidTheme } from '@/theme';

export function NotesFrame({ children, editor = false }: PropsWithChildren<{ editor?: boolean }>) {
  const { colors, scheme } = useUnsaidTheme();
  return <View style={{ flex: 1, backgroundColor: editor ? colors.surface : colors.bg }}>
    {!editor && scheme === 'light' && <LinearGradient colors={halo.colors} locations={halo.locations} pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 360 }} />}
    <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1 }}><KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}><View style={{ flex: 1 }}>{children}</View></KeyboardAvoidingView></SafeAreaView>
  </View>;
}
export function NoteFab({ label, icon, busy = false, disabled = false, onPress }: { label: string; icon: 'notePlus' | 'noteCheck'; busy?: boolean; disabled?: boolean; onPress: () => void }) {
  const { colors } = useUnsaidTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ busy, disabled: disabled || busy }} disabled={disabled || busy} onPress={onPress} style={({ pressed }) => ({ position: 'absolute', bottom: 32, right: 24, width: 56, height: 56, borderRadius: 28, backgroundColor: disabled ? colors.disabled : palette.rose, opacity: pressed ? 0.8 : 1, alignItems: 'center', justifyContent: 'center', boxShadow: shadows.primary })}>
    {busy ? <ActivityIndicator color={palette.white} /> : <Icon name={icon} slot={icon === 'notePlus' ? 24 : 26} />}
  </Pressable>;
}
