import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { useAuth, useBootstrap } from '@/auth/provider';
import { Button, Card, Copy, ErrorNotice, Header, Icon, Screen } from '@/components/unsaid/ui';
import { CopyInvitation } from '@/features/onboarding/copy-invitation';
import { NicknameSheet } from '@/features/onboarding/nickname-sheet';
import { useAction } from '@/features/onboarding/use-action';
import { initialOf } from '@/features/onboarding/identity';
import { useUnsaidTheme } from '@/theme';
import { SeparationSheet } from '@/features/couples/separation-sheet';
import { useCoupleSeparation } from '@/features/couples/use-couple-separation';

function ProfileContent() {
  const auth = useAuth();
  const query = useBootstrap();
  const data = query.data!;
  const { colors } = useUnsaidTheme();
  const [nickname, setNickname] = useState(false);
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
      {data.couple && <Card><Copy variant="h3">Votre lien</Copy><Copy variant="small" muted>{received ? `Ton partenaire t’appelle ${received}.` : 'Ton partenaire n’a pas encore choisi ton surnom.'}</Copy><Copy variant="small" muted>{data.couple.givenNickname ? `Tu l’appelles ${data.couple.givenNickname.value}.` : 'Choisis le surnom que tu lui donnes.'}</Copy><Button label={data.couple.givenNickname ? 'Modifier son surnom' : 'Choisir son surnom'} secondary disabled={separation.pending} onPress={() => setNickname(true)} /></Card>}
      <ErrorNotice error={query.error ?? logout.error ?? (!data.couple ? separation.error : null)} />
      {!data.couple && separation.pending && <Button label="Réessayer" secondary busy={separation.checking} disabled={!separation.online} onPress={() => { void separation.retryRead().catch(() => undefined); }} />}
      <Button label="Se déconnecter" plain busy={logout.busy} onPress={() => { void logout.run('logout', auth.logout); }} />
    </View>
    <NicknameSheet visible={nickname && !!data.couple} onClose={() => setNickname(false)} bootstrap={data} />
    {data.couple && (showSeparation || separation.pending) && <SeparationSheet busy={separation.busy} online={separation.online} error={separation.error}
      pending={separation.pending} checking={separation.checking} onRetry={() => { void separation.retryRead().catch(() => undefined); }}
      onConfirm={() => { void separation.confirm().catch(() => undefined); }} onClose={() => { if (!separation.busy && !separation.pending) setShowSeparation(false); }} />}
  </Screen>;
}

export default function ProfileScreen() {
  const { snapshot } = useAuth();
  const { data } = useBootstrap();
  return <ProfileContent key={`${snapshot.generation}:${data?.couple?.id ?? data?.separation?.coupleId ?? 'solo'}`} />;
}
