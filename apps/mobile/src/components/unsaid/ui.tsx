import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useRef, type ComponentRef, type PropsWithChildren, type ReactNode } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type StyleProp, type TextInputProps, type TextProps, type TextStyle, type ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { errorMessage } from '@/api/client';
import { fontFamily, halo, palette, shadows, type, useUnsaidTheme, type TypeVariant } from '@/theme';

const icons = {
  back: { source: require('../../../assets/icons/icon-back.svg'), width: 15.125, height: 15.125 },
  settings: { source: require('../../../assets/icons/icon-settings.svg'), width: 22.4583, height: 22.4583 },
  users: { source: require('../../../assets/icons/icon-users.svg'), width: 40.8333, height: 34.1667 },
  usersSmall: { source: require('../../../assets/icons/icon-users-small.svg'), width: 18.375, height: 15.375 },
  lock: { source: require('../../../assets/icons/icon-lock.svg'), width: 15.3, height: 16.8 },
  profileLock: { source: require('../../../assets/icons/icon-profile-lock.svg'), width: 15.3, height: 16.8 },
  protectionLock: { source: require('../../../assets/icons/icon-protection-lock.svg'), width: 40.8, height: 44.8 },
  bell: { source: require('../../../assets/icons/icon-profile-bell.svg'), width: 15.0751, height: 16.5723 },
  activityBell: { source: require('../../../assets/icons/icon-activity-bell.svg'), width: 26.8002, height: 29.4619 },
  close: { source: require('../../../assets/icons/icon-close.svg'), width: 13.2917, height: 13.2917 },
  copy: { source: require('../../../assets/icons/icon-copy.svg'), width: 30.6944, height: 30.6944 },
  heart: { source: require('../../../assets/icons/icon-heart.svg'), width: 27.187, height: 24.0705 },
  link: { source: require('../../../assets/icons/icon-link.svg'), width: 18, height: 18 },
  notePlus: { source: require('../../../assets/icons/icon-note-plus.svg'), width: 16.5, height: 16.5 },
  noteCheck: { source: require('../../../assets/icons/icon-note-check.svg'), width: 24.375, height: 24.375 },
  noteMessage: { source: require('../../../assets/icons/icon-note-message.svg'), width: 15.3, height: 15.3 },
  noteLock: { source: require('../../../assets/icons/icon-note-lock.svg'), width: 17, height: 18.6667 },
  shareSend: { source: require('../../../assets/icons/icon-share-send.svg'), width: 22, height: 22 },
  shareCalendar: { source: require('../../../assets/icons/icon-share-calendar.svg'), width: 20.5, height: 22.5 },
  shareClock: { source: require('../../../assets/icons/icon-share-clock.svg'), width: 20.2583, height: 20.2583 },
  shareNext: { source: require('../../../assets/icons/icon-share-next.svg'), width: 15.125, height: 15.125 },
  shareTimeNext: { source: require('../../../assets/icons/icon-share-time-next.svg'), width: 12.375, height: 12.375 },
  noteScheduled: { source: require('../../../assets/icons/icon-note-scheduled.svg'), width: 18.4167, height: 18.4167 },
  noteShared: { source: require('../../../assets/icons/icon-note-shared.svg'), width: 13.75, height: 13.75 },
  noteShare: { source: require('../../../assets/icons/icon-note-share.svg'), width: 15.5556, height: 15.5556 },
} as const;
export function Icon({ name, slot = 22, darkTone }: { name: keyof typeof icons; slot?: number; darkTone?: 'text' | 'primary' | 'muted' }) {
  const { colors, scheme } = useUnsaidTheme();
  const icon = icons[name];
  return <View accessible={false} style={{ width: slot, height: slot, alignItems: 'center', justifyContent: 'center' }}><Image source={icon.source} style={{ width: icon.width, height: icon.height }} contentFit="contain" tintColor={scheme === 'dark' && darkTone ? colors[darkTone] : null} /></View>;
}
export function Copy({ variant = 'body', muted, style, ...props }: TextProps & { variant?: TypeVariant; muted?: boolean }) {
  const { colors } = useUnsaidTheme();
  return <Text {...props} style={[type[variant], { color: muted ? colors.muted : colors.text }, style]} />;
}
export function Button({ label, onPress, secondary, destructive, plain, plainTone = 'primary', compact, disabled, busy, testID }: { label: string; onPress: () => void; secondary?: boolean; destructive?: boolean; plain?: boolean; plainTone?: 'primary' | 'text' | 'error'; compact?: boolean; disabled?: boolean; busy?: boolean; testID?: string }) {
  const { colors } = useUnsaidTheme();
  const blocked = disabled || busy;
  const color = blocked ? colors.disabledText : plain ? colors[plainTone] : secondary ? colors.text : colors.onPrimary;
  return <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!blocked, busy: !!busy }} disabled={blocked} onPress={onPress} style={({ pressed }) => [styles.button, compact && { minHeight: 36, paddingVertical: 8 }, { backgroundColor: plain ? 'transparent' : blocked ? colors.disabled : secondary ? colors.soft : destructive ? colors.error : colors.primary, opacity: pressed ? 0.8 : 1 }, !secondary && !plain && !blocked && { boxShadow: shadows.primary }]}>
    {busy && <ActivityIndicator size="small" color={color} />}
    <Copy variant={compact ? 'small' : 'action'} style={{ color, textAlign: 'center' }}>{label}</Copy>
  </Pressable>;
}
export function IconButton({ name, label, onPress }: { name: 'back' | 'settings' | 'close'; label: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [styles.iconButton, { backgroundColor: palette.white, opacity: pressed ? 0.7 : 1 }]}><Icon name={name} /></Pressable>;
}
export function Header({ back, title, settings }: { back?: () => void; title?: string; settings?: boolean }) {
  return <View style={styles.header}>
    {back ? <IconButton name="back" label="Retour" onPress={back} /> : <View style={{ width: 48 }} />}
    <Copy variant={title === 'Profil' ? 'h3' : 'small'} muted={title !== 'Profil'}>{title ?? 'Unsaid'}</Copy>
    {settings ? <IconButton name="settings" label="Ouvrir le profil" onPress={() => router.push('/profile')} /> : title ? <View style={{ width: 48 }} /> : null}
  </View>;
}
export function Screen({ children, header, footer, top = 36, haloHeight = 360, contentStyle, overlay, obscured = false }: PropsWithChildren<{ header?: ReactNode; footer?: ReactNode; top?: number; haloHeight?: number; contentStyle?: StyleProp<ViewStyle>; overlay?: ReactNode; obscured?: boolean }>) {
  const { colors, scheme } = useUnsaidTheme();
  return <View style={{ flex: 1, backgroundColor: colors.bg }}>
    {scheme === 'light' && <LinearGradient colors={halo.colors} locations={halo.locations} pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: haloHeight }} />}
    <SafeAreaView style={{ flex: 1 }} edges={['top', 'bottom']} pointerEvents={obscured ? 'none' : 'auto'}
      accessibilityElementsHidden={obscured} importantForAccessibility={obscured ? 'no-hide-descendants' : 'auto'}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        {header}
        <ScrollView style={{ flex: 1 }} contentContainerStyle={[{ flexGrow: 1, paddingHorizontal: 24, paddingTop: top, paddingBottom: 24 }, contentStyle]} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          {children}
        </ScrollView>
        {footer && <View style={styles.footer}>{footer}</View>}
      </KeyboardAvoidingView>
    </SafeAreaView>
    {overlay}
  </View>;
}
export function Field({ label, labelGap = 12, error, style, ...props }: TextInputProps & { label?: string; labelGap?: 8 | 12; error?: string; style?: StyleProp<TextStyle> }) {
  const { colors } = useUnsaidTheme();
  return <View style={{ gap: 12 }}>
    <View style={{ gap: labelGap }}>
      {label && <Copy variant="small" muted>{label}</Copy>}
      <TextInput {...props} accessibilityLabel={props.accessibilityLabel ?? label} accessibilityHint={error ?? props.accessibilityHint} placeholderTextColor={colors.muted} selectionColor={colors.primary} style={[styles.input, { color: colors.text, backgroundColor: colors.surface, borderColor: error ? colors.error : colors.border }, style]} />
    </View>
    {error && <Copy variant="small" accessibilityRole="alert" style={{ color: colors.error }}>{error}</Copy>}
  </View>;
}
export function OtpField({ value, onChange, editable }: { value: string; onChange: (value: string) => void; editable: boolean }) {
  const { colors } = useUnsaidTheme();
  const ref = useRef<ComponentRef<typeof TextInput>>(null);
  return <Pressable accessible={false} onPress={() => ref.current?.focus()} style={{ height: 64, position: 'relative', maxWidth: 342 }}>
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ flexDirection: 'row', gap: 8 }}>
      {Array.from({ length: 6 }, (_, index) => <View key={index} style={{ width: 48, maxWidth: '15%', height: 64, borderRadius: 12, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' }}><Copy variant="h2">{value[index] ?? ''}</Copy></View>)}
    </View>
    <TextInput ref={ref} testID="otp-input" accessibilityLabel="Code de connexion à six chiffres" value={value} editable={editable} onChangeText={(text) => onChange(text.replace(/\D/g, '').slice(0, 6))} autoComplete="one-time-code" keyboardType="number-pad" maxLength={32} caretHidden selectionColor="transparent" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, opacity: 0.02, color: 'transparent' }} />
  </Pressable>;
}
export function ErrorNotice({ error }: { error?: unknown }) {
  const { colors } = useUnsaidTheme();
  return error ? <Copy variant="small" accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ color: colors.error }}>{errorMessage(error)}</Copy> : null;
}
export function Card({ children, style }: PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  const { colors } = useUnsaidTheme();
  return <View style={[{ backgroundColor: colors.surface, padding: 20, gap: 12, borderRadius: 24, boxShadow: shadows.card }, style]}>{children}</View>;
}
export function LinkBadge() {
  const { colors } = useUnsaidTheme();
  return <View style={{ width: 88, height: 88, borderRadius: 44, backgroundColor: colors.blush, alignItems: 'center', justifyContent: 'center' }}><Icon name="users" slot={40} /></View>;
}
export const styles = StyleSheet.create({
  header: { height: 64, paddingHorizontal: 24, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  footer: { paddingHorizontal: 24, paddingVertical: 8, gap: 12 },
  button: { minHeight: 56, paddingHorizontal: 20, paddingVertical: 12, borderRadius: 999, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8 },
  iconButton: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  input: { minHeight: 52, paddingHorizontal: 16, paddingVertical: 12, borderRadius: 20, borderWidth: 1, fontFamily: fontFamily.regular, fontSize: 16, lineHeight: 25 },
  stack: { gap: 20 },
});
