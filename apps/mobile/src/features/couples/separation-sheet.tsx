import { ProtectedModal } from '@/features/protection/protected-modal';
import {  Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Copy, ErrorNotice, Icon } from '@/components/unsaid/ui';
import { palette, useUnsaidTheme } from '@/theme';

export interface SeparationSheetProps {
  busy: boolean;
  online: boolean;
  error: unknown;
  onConfirm: () => void;
  onClose: () => void;
  pending?: boolean;
  checking?: boolean;
  onRetry?: () => void;
}

/** Mount only while the explicit, unilateral confirmation is open. */
export function SeparationSheet({ busy, online, error, onConfirm, onClose, pending = false, checking = false, onRetry }: SeparationSheetProps) {
  const { colors } = useUnsaidTheme();
  const insets = useSafeAreaInsets();
  const blockedClose = busy || pending;
  const close = () => { if (!blockedClose) onClose(); };
  return <ProtectedModal visible transparent animationType="slide" statusBarTranslucent onRequestClose={close}>
    <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: `${palette.ink}47` }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Fermer la séparation" disabled={blockedClose} onPress={close} style={{ flex: 1 }} />
      <View accessibilityViewIsModal style={{ maxHeight: '90%', backgroundColor: colors.surface, borderTopLeftRadius: 32, borderTopRightRadius: 32 }}>
        <ScrollView contentContainerStyle={{ padding: 24, paddingBottom: Math.max(24, insets.bottom), gap: 16 }} keyboardShouldPersistTaps="handled">
          <View style={{ height: 8, alignItems: 'center', justifyContent: 'center' }}><View style={{ width: 40, height: 4, borderRadius: 2, backgroundColor: colors.border }} /></View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Copy variant="h2" accessibilityRole="header" style={{ flex: 1 }}>Mettre fin à votre lien ?</Copy>
            <Pressable accessibilityRole="button" accessibilityLabel="Fermer" disabled={blockedClose} accessibilityState={{ disabled: blockedClose }} onPress={close} style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: colors.soft, alignItems: 'center', justifyContent: 'center' }}><Icon name="close" darkTone="text" /></Pressable>
          </View>
          <Copy>L’accès aux notes et discussions de votre ancien espace sera immédiatement retiré pour vous deux.</Copy>
          {/* Stack §16.5 deletes the old space at separation, rather than at a future link as the older Figma copy states. */}
          <Copy variant="small" muted>Les notes privées et partagées, discussions, messages et vocaux de l’ancien espace seront supprimés définitivement pour vous deux, y compris les envois en attente. Les anciens codes seront invalidés et chacun recevra un nouveau code.</Copy>
          <ErrorNotice error={error} />
          {pending ? <Button label="Réessayer" secondary busy={checking} disabled={!online || busy || !onRetry} onPress={() => onRetry?.()} />
            : <Button label="Mettre fin à la relation" destructive busy={busy} disabled={!online} onPress={onConfirm} />}
          <Button label="Rester ensemble" secondary disabled={blockedClose} onPress={close} />
        </ScrollView>
      </View>
    </View>
  </ProtectedModal>;
}
