import { useEffect } from 'react';
import { ActivityIndicator, Linking, Pressable, View } from 'react-native';
import { Sheet } from '@/components/unsaid/sheet';
import { Button, Copy, ErrorNotice, Icon } from '@/components/unsaid/ui';
import { useUnsaidTheme } from '@/theme';
import { activityCopy, activityTime } from './data';
import { useActivity } from './provider';

export function ActivitySheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const state = useActivity();
  const { colors } = useUnsaidTheme();
  const enabled = state.preferences.data?.pushEnabled ?? false;
  const granted = state.permission?.permission === 'GRANTED';
  const effective = enabled && granted && state.registered;
  const denied = state.permission?.permission === 'DENIED' && !state.permission.canAskAgain;
  const available = state.preferences.data?.deliveryAvailable ?? false;
  const close = () => { state.cancelOpen(); onClose(); };
  useEffect(() => {
    if (visible) { state.clearError(); void state.activity.refetch(); void state.preferences.refetch(); }
    // Refresh on opening, without restarting on each query state update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);
  return <Sheet visible={visible} title="Notifications" busy={state.busy} onClose={close}>
    <View style={{ borderRadius: 20, padding: 16, gap: 8, backgroundColor: colors.soft }}>
      <Copy variant="label">{effective ? 'Les alertes sont activées.' : 'Reste au courant, même à distance.'}</Copy>
      <Copy variant="small" muted>{denied ? 'Les notifications sont désactivées dans les réglages de ton téléphone. Tes activités restent disponibles ici.'
        : !available && state.preferences.data ? 'Les alertes sont momentanément indisponibles. Tes activités restent disponibles ici.'
          : 'Active les alertes pour les moments clés de votre espace.'}</Copy>
      {denied ? <Button label="Ouvrir les réglages" secondary onPress={() => { void Linking.openSettings().catch(() => undefined); }} />
        : <Button label={effective ? 'Désactiver les notifications' : enabled && granted ? 'Réessayer l’activation' : 'Activer les notifications'} secondary busy={state.busy} disabled={!state.preferences.data || (!effective && !available)} onPress={() => { void state.setPushEnabled(!effective); }} />}
      {enabled && !effective && <Button label="Désactiver les notifications" plain busy={state.busy} onPress={() => { void state.setPushEnabled(false); }} />}
    </View>
    <ErrorNotice error={state.error ?? state.activity.error ?? state.preferences.error} />
    {!!(state.activity.error || state.preferences.error || state.error) && <Button label="Réessayer" secondary busy={state.activity.isFetching} onPress={() => { state.clearError(); void state.activity.refetch(); void state.preferences.refetch(); }} />}
    {state.activity.isPending ? <ActivityIndicator color={colors.primary} accessibilityLabel="Chargement des activités" />
      : !state.activity.error && state.page?.items.length === 0 ? <View style={{ alignItems: 'center', padding: 16, gap: 12 }}>
        <Icon name="activityBell" slot={32} darkTone="primary" /><Copy variant="h3" style={{ textAlign: 'center' }}>Tout est calme.</Copy><Copy variant="small" muted style={{ textAlign: 'center' }}>Les prochaines activités apparaîtront ici.</Copy>
      </View> : state.page?.items.map(item => <Pressable key={item.id} accessibilityRole="button" accessibilityState={{ busy: state.openingId === item.id, disabled: !!state.openingId }} disabled={!!state.openingId} accessibilityLabel={`${activityCopy[item.kind]} ${item.readAt ? 'Lue' : 'Non lue'}`} onPress={() => { void state.openActivity(item.id).then(opened => { if (opened) onClose(); }); }} style={({ pressed }) => ({ minHeight: 76, paddingVertical: 12, flexDirection: 'row', gap: 12, alignItems: 'center', opacity: pressed ? 0.7 : 1 })}>
        <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: colors.blush, justifyContent: 'center', alignItems: 'center' }}><Icon name="bell" slot={18} darkTone="primary" /></View>
        <View style={{ flex: 1, gap: 2 }}><Copy variant="label">Unsaid{item.readAt ? '' : ' ·'}</Copy><Copy variant="caption" muted numberOfLines={1}>{activityCopy[item.kind]}</Copy><Copy variant="caption" muted>{activityTime(item.createdAt, Date.parse(state.page!.serverNow))}</Copy></View>
        {state.openingId === item.id ? <ActivityIndicator color={colors.primary} accessibilityLabel="Ouverture de l’activité" /> : <Icon name="shareTimeNext" slot={18} darkTone="muted" />}
      </Pressable>)}
    {state.page?.nextCursor && <Button label="Voir les activités précédentes" secondary busy={state.loadingMore} onPress={() => { void state.loadMore(); }} />}
    <Copy variant="caption" muted>Le contenu des notes reste privé.</Copy>
  </Sheet>;
}
