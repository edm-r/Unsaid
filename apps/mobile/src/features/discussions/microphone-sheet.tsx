import { ProtectedModal } from '@/features/protection/protected-modal';
import { useState } from 'react';
import { Linking,  Pressable, ScrollView, View } from 'react-native';
import { Button, Copy, Icon } from '@/components/unsaid/ui';
import { palette, useUnsaidTheme } from '@/theme';

export function MicrophoneSheet({ visible, permanentDenial, onAuthorize, onClose }: { visible: boolean; permanentDenial: boolean; onAuthorize: () => Promise<void>; onClose: () => void }) {
  return visible ? <MicrophoneSheetContent permanentDenial={permanentDenial} onAuthorize={onAuthorize} onClose={onClose} /> : null;
}
function MicrophoneSheetContent({ permanentDenial, onAuthorize, onClose }: { permanentDenial: boolean; onAuthorize: () => Promise<void>; onClose: () => void }) {
  const { colors } = useUnsaidTheme();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const authorize = async () => {
    if (busy) return;
    setBusy(true); setError(false);
    try { if (permanentDenial) await Linking.openSettings(); else await onAuthorize(); onClose(); }
    catch { setError(true); }
    finally { setBusy(false); }
  };
  return <ProtectedModal visible transparent animationType="fade" onRequestClose={() => { if (!busy) onClose(); }}>
    <View style={{ flex: 1, padding: 24, justifyContent: 'center', backgroundColor: `${palette.ink}52` }}>
      <View accessibilityViewIsModal style={{ borderRadius: 32, backgroundColor: colors.surface, maxHeight: '90%' }}>
        <ScrollView contentContainerStyle={{ padding: 24, gap: 16 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Copy variant="h2" accessibilityRole="header" style={{ flex: 1 }}>Autoriser le microphone ?</Copy>
            <Pressable accessibilityRole="button" accessibilityLabel="Fermer" disabled={busy} onPress={onClose} style={{ width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.soft }}><Icon name="close" darkTone="text" /></Pressable>
          </View>
          <Copy>Pour enregistrer et envoyer des messages vocaux à ton partenaire.</Copy>
          {permanentDenial && <Copy variant="small" muted>Autorise le microphone pour Unsaid dans les réglages de ton appareil.</Copy>}
          <Button label={permanentDenial ? 'Ouvrir les réglages' : 'Autoriser'} onPress={() => { void authorize(); }} busy={busy} />
          <Button label="Pas maintenant" secondary onPress={onClose} disabled={busy} />
          {error && <Copy variant="small" accessibilityRole="alert" style={{ color: colors.error }}>Le microphone est indisponible. Tu peux continuer à écrire.</Copy>}
        </ScrollView>
      </View>
    </View>
  </ProtectedModal>;
}
