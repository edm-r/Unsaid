import { View } from 'react-native';
import { Button, Card, Copy, ErrorNotice, Header, Icon, IconButton, LinkBadge, Screen } from '@/components/unsaid/ui';

export interface NewCycleViewProps {
  realServerCode: string;
  copyBusy: boolean;
  copied: boolean;
  error: unknown;
  onCopy: () => void;
  onJoin: () => void;
  onProfile: () => void;
  cleanupPending?: boolean;
  cleanupBusy?: boolean;
  onRetryCleanup?: () => void;
}

export function NewCycleView({ realServerCode, copyBusy, copied, error, onCopy, onJoin, onProfile, cleanupPending = false, cleanupBusy = false, onRetryCleanup }: NewCycleViewProps) {
  return <Screen top={12} header={<View>
    <Header title="Votre lien" />
    <View style={{ position: 'absolute', right: 24, top: 8 }}><IconButton name="settings" label="Ouvrir le profil" onPress={onProfile} /></View>
  </View>} footer={<Button label="J’ai un code partenaire" secondary onPress={onJoin} />}>
    <View style={{ gap: 20 }}>
      <LinkBadge />
      <Copy variant="h1">{'Un nouveau départ,\nà ton rythme.'}</Copy>
      <Copy muted>Votre ancien lien est terminé. Ton nouveau code est prêt, si tu souhaites créer un nouveau lien.</Copy>
      <Card>
        <Copy variant="caption" muted>TON CODE</Copy>
        <Copy variant="h1" selectable style={{ textAlign: 'center', letterSpacing: 6 }}>{realServerCode}</Copy>
        <Button label="Copier le code" secondary busy={copyBusy} onPress={onCopy} />
        {copied && <Copy variant="small" muted accessibilityLiveRegion="polite">Code copié.</Copy>}
        <ErrorNotice error={error} />
        {cleanupPending && <Button label="Réessayer" secondary busy={cleanupBusy} disabled={!onRetryCleanup} onPress={() => onRetryCleanup?.()} />}
      </Card>
      {/* The completed old-space deletion follows stack §16.5, not the older pre-link privacy wording. */}
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}><Icon name="lock" slot={18} darkTone="muted" /><Copy variant="small" muted style={{ flex: 1 }}>{cleanupPending ? 'L’ancien espace n’est plus accessible. Le nettoyage de cet appareil doit encore être terminé.' : 'L’ancien espace a été supprimé définitivement.'}</Copy></View>
      <Copy variant="small" muted>Les nouvelles notes et discussions seront disponibles une fois votre nouveau lien finalisé.</Copy>
    </View>
  </Screen>;
}
