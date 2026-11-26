import { useState } from 'react';
import { View } from 'react-native';
import { Sheet } from '@/components/unsaid/sheet';
import { Button, Copy, Icon } from '@/components/unsaid/ui';
import { useUnsaidTheme } from '@/theme';
import { useProtection } from './provider';
import { protectionErrorMessage } from './copy';

export function ProtectionSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const protection = useProtection();
  const { snapshot } = protection;
  const [enrollment, setEnrollment] = useState(false);
  const { colors } = useUnsaidTheme();
  const enabled = snapshot.policy === 'enabled';
  const close = () => { setEnrollment(false); onClose(); };
  const error = protectionErrorMessage(snapshot.error);
  return <Sheet visible={visible} title={enrollment ? 'Sécuriser votre espace' : 'Verrouillage de l’app'} busy={snapshot.busy} onClose={close}>
    {enrollment ? <>
      <Icon name="protectionLock" slot={48} darkTone="primary" />
      <Copy>Déverrouille Unsaid avec la biométrie de ton téléphone. Son code reste disponible si nécessaire.</Copy>
      <Copy variant="small" muted>Ton visage et tes empreintes restent gérés par ton appareil.</Copy>
      <Button label="Activer la biométrie" busy={snapshot.busy} onPress={() => { void protection.enable().then(success => { if (success) setEnrollment(false); }); }} />
      <Button label="Vérifier avec mon téléphone" secondary disabled={snapshot.busy} onPress={() => { void protection.enable().then(success => { if (success) setEnrollment(false); }); }} />
    </> : <>
      <View style={{ flexDirection: 'row', gap: 8 }}><Icon name="lock" slot={18} darkTone="muted" /><Copy variant="small" muted style={{ flex: 1 }}>Unsaid n’accède jamais à ton visage ou à tes empreintes.</Copy></View>
      <View style={{ borderRadius: 20, padding: 16, gap: 8, backgroundColor: colors.soft }}><Copy variant="label">Déverrouillage</Copy><Copy>{enabled ? 'Protection activée' : 'Activer la biométrie'}</Copy></View>
      <Copy variant="small" muted>La biométrie est proposée à l’ouverture. En cas d’indisponibilité, ton téléphone utilise son code.</Copy>
      {!enabled && <Button label="Activer la biométrie" disabled={snapshot.policy === 'unknown'} onPress={() => setEnrollment(true)} />}
      <Button label="Verrouiller maintenant" secondary disabled={!enabled || snapshot.busy} onPress={() => { close(); void protection.lockNow(); }} />
      {enabled && <Button label="Désactiver la protection" plain busy={snapshot.busy} onPress={() => { void protection.disable(); }} />}
    </>}
    {error && <Copy variant="small" accessibilityRole="alert" style={{ color: colors.error }}>{error}</Copy>}
  </Sheet>;
}
