import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { useAuth, useBootstrap } from '@/auth/provider';
import { Button, Card, Copy, ErrorNotice, Header, Icon, Screen } from '@/components/unsaid/ui';
import { CopyInvitation } from '@/features/onboarding/copy-invitation';
import { NicknameSheet } from '@/features/onboarding/nickname-sheet';
import { useAction } from '@/features/onboarding/use-action';
import { initialOf } from '@/features/onboarding/identity';
import { useUnsaidTheme } from '@/theme';
import { SeparationSheet } from '@/features/couples/separation-sheet';
import { useCoupleSeparation } from '@/features/couples/use-couple-separation';
import { useProtection } from '@/features/protection/provider';
import { ProtectionSheet } from '@/features/protection/protection-sheet';
import { useActivity } from '@/features/activity/provider';
import { ActivitySheet } from '@/features/activity/activity-sheet';

function ProfileContent() {
  const auth = useAuth();
  const query = useBootstrap();
  const data = query.data!;
  const { colors } = useUnsaidTheme();
  const [nickname, setNickname] = useState(false);
  const [settings, setSettings] = useState<'protection' | 'notifications' | null>(null);
  const protection = useProtection();
  const activity = useActivity();
  const separation = useCoupleSeparation(data.couple?.id ?? data.separation?.coupleId ?? null);
  const [showSeparation, setShowSeparation] = useState(separation.pending);
  const logout = useAction();
  const received = data.couple?.receivedNickname?.value;
  const identity = received ?? 'Ton espace';
  const initial = initialOf(received ?? data.self.email);
  const footer = data.couple ? <View style={{ borderRadius: 999, backgroundColor: colors.surface }}>
    <Button label="Mettre fin à la liaison" plain plainTone="error" onPress={() => { separation.clearError(); setShowSeparation(true); }} />
  </View> : <Button label="Lier un partenaire" onPress={() => router.push('/connection')} />;
  return <Screen top={16} haloHeight={300} header={<Header title="Profil" back={() => router.canGoBack() ? router.back() : router.replace(data.gate === 'READY' ? '/space' : '/connection')} />} footer={footer}>
    <View style={{ gap: 20 }}><Card><View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}><View style={{ width: 64, height: 64, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.blush }}><Copy variant="h1" style={{ color: colors.primary }}>{initial}</Copy></View><View style={{ flex: 1, gap: 6 }}><Copy variant="h2">{identity}</Copy><Copy variant="caption" muted>{data.self.email}</Copy>{data.couple && <View style={{ alignSelf: 'flex-start', backgroundColor: colors.blush, borderRadius: 999, paddingHorizontal: 8, minHeight: 28, flexDirection: 'row', gap: 6, alignItems: 'center' }}><Icon name="link" slot={18} /><Copy variant="label" style={{ color: colors.primary }}>{`${received ? initial : '…'} & ${data.couple.givenNickname ? initialOf(data.couple.givenNickname.value) : '…'}`}</Copy></View>}</View></View></Card>
      {data.invitation && <Card><Copy variant="small" muted>Code d’invitation</Copy><Copy variant="h2" selectable style={{ letterSpacing: 3 }}>{data.invitation.code}</Copy><CopyInvitation code={data.invitation.code} /></Card>}
      <View style={{ gap: 12 }}><Copy variant="h3">Préférences</Copy><View style={{ borderRadius: 24, overflow: 'hidden', backgroundColor: colors.surface }}>
        <PreferenceRow icon="lock" title="Verrouillage de l’app" subtitle={protection.snapshot.policy === 'enabled' ? 'Protection activée' : 'Activer la biométrie'} onPress={() => setSettings('protection')} />
        <View style={{ marginLeft: 64, marginRight: 16, height: 1, backgroundColor: colors.border }} />
        <PreferenceRow icon="bell" title="Notifications" subtitle={activity.preferences.data?.pushEnabled && activity.permission?.permission === 'GRANTED' && activity.registered ? 'Activées' : 'À activer'} count={activity.page?.unreadCount} onPress={() => setSettings('notifications')} />
      </View></View>
      {data.couple && <Card><Copy variant="h3">Votre lien</Copy><Copy variant="small" muted>{received ? `Ton partenaire t’appelle ${received}.` : 'Ton partenaire n’a pas encore choisi ton surnom.'}</Copy><Copy variant="small" muted>{data.couple.givenNickname ? `Tu l’appelles ${data.couple.givenNickname.value}.` : 'Choisis le surnom que tu lui donnes.'}</Copy><Button label={data.couple.givenNickname ? 'Modifier son surnom' : 'Choisir son surnom'} secondary disabled={separation.pending} onPress={() => setNickname(true)} /></Card>}
      <ErrorNotice error={query.error ?? logout.error ?? (!data.couple ? separation.error : null)} />
      {!data.couple && separation.pending && <Button label="Réessayer" secondary busy={separation.checking} disabled={!separation.online} onPress={() => { void separation.retryRead().catch(() => undefined); }} />}
      <Button label="Se déconnecter" plain busy={logout.busy} onPress={() => { void logout.run('logout', auth.logout); }} />
    </View>
    <NicknameSheet visible={nickname && !!data.couple} onClose={() => setNickname(false)} bootstrap={data} />
    <ProtectionSheet visible={settings === 'protection'} onClose={() => setSettings(null)} />
    <ActivitySheet visible={settings === 'notifications'} onClose={() => setSettings(null)} />
    {data.couple && (showSeparation || separation.pending) && <SeparationSheet busy={separation.busy} online={separation.online} error={separation.error}
      pending={separation.pending} checking={separation.checking} onRetry={() => { void separation.retryRead().catch(() => undefined); }}
      onConfirm={() => { void separation.confirm().catch(() => undefined); }} onClose={() => { if (!separation.busy && !separation.pending) setShowSeparation(false); }} />}
  </Screen>;
}

function PreferenceRow({ icon, title, subtitle, count, onPress }: { icon: 'lock' | 'bell'; title: string; subtitle: string; count?: number; onPress: () => void }) {
  const { colors } = useUnsaidTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={`${title}, ${subtitle}${count ? `, ${count} activités non lues` : ''}`} onPress={onPress} style={({ pressed }) => ({ minHeight: 64, paddingHorizontal: 16, paddingVertical: 12, flexDirection: 'row', gap: 16, alignItems: 'center', opacity: pressed ? 0.7 : 1 })}>
    <View style={{ width: 32, height: 32, borderRadius: 12, backgroundColor: colors.soft, alignItems: 'center', justifyContent: 'center' }}><Icon name={icon} slot={18} darkTone="muted" /></View>
    <View style={{ flex: 1, gap: 2 }}><Copy variant="label">{title}</Copy><Copy variant="caption" muted>{subtitle}</Copy></View><Icon name="shareTimeNext" slot={18} darkTone="muted" />
  </Pressable>;
}

export default function ProfileScreen() {
  const { snapshot } = useAuth();
  const { data } = useBootstrap();
  return <ProfileContent key={`${snapshot.generation}:${data?.couple?.id ?? data?.separation?.coupleId ?? 'solo'}`} />;
}
