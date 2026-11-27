import { ProtectedModal } from '@/features/protection/protected-modal';
import type { ClosureState } from '@unsaid/contracts';
import {  Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Copy, ErrorNotice, Icon } from '@/components/unsaid/ui';
import { palette, useUnsaidTheme } from '@/theme';

export function ClosureAction({ disabled, onPress }: { disabled: boolean; onPress: () => void }) {
  const { colors } = useUnsaidTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel="Clore" accessibilityHint="Proposer la suppression définitive de la note et de cette discussion, après deux accords" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => ({ minHeight: 44, minWidth: 80, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 999, justifyContent: 'center', alignItems: 'center', backgroundColor: disabled ? colors.disabled : colors.soft, opacity: pressed ? 0.8 : 1 })}>
    <Copy variant="action" style={{ color: disabled ? colors.disabledText : colors.text }}>Clore</Copy>
  </Pressable>;
}

export function ClosurePending({ state, disabled, onReview }: { state: ClosureState | undefined; disabled: boolean; onReview: () => void }) {
  const { colors } = useUnsaidTheme();
  if (state?.state !== 'PENDING') return null;
  return <View style={{ marginHorizontal: 24, padding: 16, gap: 8, borderRadius: 20, backgroundColor: colors.blush }}>
    <Copy variant="label" style={{ color: colors.primary }}>{state.ownConsent ? 'Ta demande de clôture attend son accord.' : 'Ton partenaire propose de clore cette discussion.'}</Copy>
    {state.ownConsent ? <Copy variant="small">La discussion reste ouverte jusqu’à l’accord de ton partenaire.</Copy>
      : <Button label="Examiner la demande" secondary disabled={disabled} onPress={onReview} />}
  </View>;
}

export function ClosureSheet({ visible, review, busy, online, error, onConfirm, onClose }: {
  visible: boolean; review: boolean; busy: boolean; online: boolean; error: unknown; onConfirm: () => void; onClose: () => void;
}) {
  const { colors } = useUnsaidTheme();
  const insets = useSafeAreaInsets();
  if (!visible) return null;
  const close = () => { if (!busy) onClose(); };
  return <ProtectedModal visible transparent animationType="slide" statusBarTranslucent onRequestClose={close}>
    <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: `${palette.ink}47` }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Fermer la clôture" disabled={busy} onPress={close} style={{ flex: 1 }} />
      <View accessibilityViewIsModal style={{ maxHeight: '90%', backgroundColor: colors.surface, borderTopLeftRadius: 32, borderTopRightRadius: 32 }}>
        <ScrollView contentContainerStyle={{ padding: 24, paddingBottom: Math.max(24, insets.bottom), gap: 16 }} keyboardShouldPersistTaps="handled">
          <View style={{ height: 8, alignItems: 'center', justifyContent: 'center' }}><View style={{ width: 40, height: 4, borderRadius: 2, backgroundColor: colors.border }} /></View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Copy variant="h2" accessibilityRole="header" style={{ flex: 1 }}>{review ? 'Clore ensemble ?' : 'Clore cette discussion ?'}</Copy>
            <Pressable accessibilityRole="button" accessibilityLabel="Fermer" disabled={busy} accessibilityState={{ disabled: busy }} onPress={close} style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: colors.soft, alignItems: 'center', justifyContent: 'center' }}><Icon name="close" darkTone="text" /></Pressable>
          </View>
          <Copy>{review ? 'Ton partenaire a proposé de clore cette discussion.' : 'Tu proposes de clore. Ton partenaire devra accepter expressément.'}</Copy>
          <Copy variant="small" muted>{review
            ? 'En acceptant, tu confirmes la suppression définitive de la note d’origine, de cette discussion, des messages et des vocaux, pour vous deux.'
            : 'Après votre accord à tous les deux, la note d’origine, la discussion, les messages et les vocaux seront définitivement supprimés pour vous deux.'}</Copy>
          <ErrorNotice error={error} />
          <Button label={review ? 'Accepter et supprimer' : 'Proposer la clôture'} busy={busy} disabled={!online} onPress={onConfirm} />
          <Button label={review ? 'Plus tard' : 'Garder la discussion'} secondary disabled={busy} onPress={close} />
        </ScrollView>
      </View>
    </View>
  </ProtectedModal>;
}
