import { zodResolver } from '@hookform/resolvers/zod';
import { acceptInvitationSchema, type AcceptInvitationInput, type Bootstrap } from '@unsaid/contracts';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import { Pressable, View } from 'react-native';
import { ApiFailure } from '@/api/client';
import { useApplyBootstrap, useAuth, useBootstrap } from '@/auth/provider';
import { Button, Card, Copy, ErrorNotice, Field, Header, Icon, LinkBadge, Screen } from '@/components/unsaid/ui';
import { CopyInvitation, useCopyInvitation } from '@/features/onboarding/copy-invitation';
import { NicknameSheet } from '@/features/onboarding/nickname-sheet';
import { useAction, useServerCountdown } from '@/features/onboarding/use-action';
import { fontFamily, useUnsaidTheme } from '@/theme';
import { NewCycleView } from '@/features/couples/new-cycle-view';
import { useCoupleSeparation } from '@/features/couples/use-couple-separation';

function ConnectionContent() {
  const { session, snapshot } = useAuth();
  const client = useQueryClient();
  const query = useBootstrap();
  const data = query.data!;
  const apply = useApplyBootstrap();
  const copy = useCopyInvitation(data.invitation?.code ?? '');
  const separation = useCoupleSeparation(data.separation?.coupleId ?? null);
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  const initial = useRef(data.gate);
  const [stage, setStage] = useState<'choose' | 'join' | 'generated' | 'wait'>(mode === 'join' ? 'join' : data.invitation ? 'wait' : 'choose');
  const [previousMode, setPreviousMode] = useState(mode);
  if (previousMode !== mode) {
    setPreviousMode(mode);
    if (mode === 'join') setStage('join');
  }
  const [nickname, setNickname] = useState(false);
  const action = useAction();
  const { colors } = useUnsaidTheme();
  const form = useForm<AcceptInvitationInput>({ resolver: zodResolver(acceptInvitationSchema), defaultValues: { code: '' } });
  const rate = action.error instanceof ApiFailure ? action.error : null;
  const cooldown = useServerCountdown(rate?.retryAt, rate?.serverNow);
  const current = () => {
    const active = session.snapshot();
    const canonical = client.getQueryData<Bootstrap>(['bootstrap', snapshot.generation]);
    return active.status === 'signedIn' && active.generation === snapshot.generation && active.accountId === data.self.id
      && canonical?.self.id === data.self.id && canonical.version === data.version
      && canonical.couple?.id === data.couple?.id && canonical.invitation?.code === data.invitation?.code;
  };
  useEffect(() => { if (initial.current === 'READY' && data.gate === 'READY') router.replace('/space'); }, [data.gate]);
  const generate = () => { void action.run('generate', async (key) => {
    if (!current()) throw new ApiFailure('STALE_SESSION');
    const next = await session.request<Bootstrap>('/couple/invitations', { method: 'POST', body: {}, key });
    if (!current()) throw new ApiFailure('STALE_SESSION');
    apply(next);
  }, () => setStage('generated')); };
  const join = form.handleSubmit(({ code }) => { void action.run(code, async (key) => {
    try {
      if (!current()) throw new ApiFailure('STALE_SESSION');
      const next = await session.request<Bootstrap>('/couple/invitations/accept', { method: 'POST', body: { code }, key });
      if (!current()) throw new ApiFailure('STALE_SESSION');
      apply(next);
    }
    catch (error) { if (error instanceof ApiFailure && error.code === 'ALREADY_LINKED') await query.refetch(); throw error; }
  }); });
  if (data.gate === 'INVITATION' && data.separation && data.invitation && stage !== 'join') {
    return <NewCycleView realServerCode={data.invitation.code} copyBusy={copy.busy} copied={copy.copied} error={copy.error ?? separation.error ?? query.error}
      onCopy={() => { void copy.copy(); }} onJoin={() => { action.clearError(); setStage('join'); }} onProfile={() => router.push('/profile')}
      cleanupPending={separation.pending} cleanupBusy={separation.checking}
      onRetryCleanup={separation.online ? () => { void separation.retryRead().catch(() => undefined); } : undefined} />;
  }
  if (data.gate !== 'INVITATION' || stage === 'wait') {
    const ready = data.gate === 'READY';
    const needsName = data.gate === 'NICKNAME_REQUIRED';
    const pendingName = data.gate === 'WAITING_PARTNER_NICKNAME';
    return <Screen top={12} header={<Header title="Votre lien" settings />} footer={ready ? <Button label="Ouvrir votre espace" onPress={() => router.replace('/space')} /> : needsName ? <Button label="Choisir son surnom" onPress={() => setNickname(true)} /> : pendingName ? <Button label="Modifier son surnom" secondary onPress={() => setNickname(true)} /> : <Button label="J’ai un code partenaire" secondary onPress={() => setStage('join')} />}>
      <View style={{ gap: 20 }}><LinkBadge />
        <Copy variant="h1">{ready ? 'Votre espace\nest prêt.' : needsName || pendingName ? 'Vous êtes reliés.\nUn petit nom à choisir.' : 'Un petit code.\nUn lien à deux.'}</Copy>
        <Copy muted style={{ marginTop: 8 }}>{ready ? 'Vos surnoms sont choisis. Vous pouvez maintenant déposer vos premiers mots.' : needsName || pendingName ? 'Chacun choisit le surnom qu’il souhaite donner à l’autre. Votre espace s’ouvrira quand vous aurez terminé tous les deux.' : 'Partage ton code à ton partenaire. Les notes restent verrouillées jusqu’à votre connexion.'}</Copy>
        {data.invitation && <Card><Copy variant="caption" muted>TON CODE</Copy><Copy variant="h1" selectable style={{ textAlign: 'center', letterSpacing: 6 }}>{data.invitation.code}</Copy><CopyInvitation code={data.invitation.code} /></Card>}
        {needsName && <Card><Icon name="heart" slot={28} /><Copy variant="action">Votre invitation est acceptée.</Copy><Copy variant="small" muted>Choisissez chacun le surnom de l’autre pour ouvrir votre espace.</Copy></Card>}
        {pendingName && <Card><Copy variant="action">Son surnom est choisi.</Copy><Copy variant="small" muted>{`Tu l’appelles ${data.couple?.givenNickname?.value}. Il ne manque plus que le surnom qu’il ou elle te donnera.`}</Copy></Card>}
        {!ready && <View style={{ flexDirection: 'row', gap: 8 }}><Icon name="lock" slot={18} /><Copy variant="small" muted style={{ flex: 1 }}>Tes notes restent privées et inaccessibles avant la fin de la liaison.</Copy></View>}
        <Copy variant="small" muted>{ready ? 'Tout est prêt pour votre espace à deux.' : 'Les notes et messages seront disponibles une fois votre lien finalisé.'}</Copy><ErrorNotice error={query.error} />
      </View>
      <NicknameSheet visible={nickname && !!data.couple} onClose={() => setNickname(false)} bootstrap={data} />
    </Screen>;
  }
  return <Screen header={<Header back={stage !== 'choose' ? () => setStage(data.invitation ? 'wait' : 'choose') : undefined} />} footer={stage === 'join' ? <Button label={cooldown ? `Réessayer dans ${cooldown} s` : 'Rejoindre l’espace'} onPress={() => { void join(); }} busy={action.busy} disabled={cooldown > 0} /> : stage === 'generated' && data.invitation ? <Button label="Attendre mon partenaire" onPress={() => setStage('wait')} /> : undefined}>
    <View style={{ gap: 24 }}><View style={{ gap: 8 }}><Copy variant="h1">{'Votre espace,\nà deux.'}</Copy><Copy variant="small" muted>Reliez vos comptes avec un code.</Copy></View>
      <View accessibilityRole="tablist" style={{ flexDirection: 'row', padding: 4, borderRadius: 999, gap: 4, backgroundColor: colors.soft }}>
        {(['choose', 'join'] as const).map((value) => { const selected = value === 'join' ? stage === value : stage !== 'join'; return <Pressable key={value} accessibilityRole="tab" accessibilityState={{ selected, disabled: action.busy }} disabled={action.busy} onPress={() => { setStage(value === 'choose' && data.invitation ? 'generated' : value); action.clearError(); }} style={{ flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 999, backgroundColor: selected ? colors.primary : 'transparent' }}><Copy variant="small" style={{ color: selected ? colors.onPrimary : colors.text }}>{value === 'choose' ? 'Créer un code' : 'J’ai un code'}</Copy></Pressable>; })}
      </View>
      {stage === 'join' ? <View style={{ gap: 12 }}><Controller control={form.control} name="code" render={({ field }) => <Field label="Code à 6 caractères" testID="invitation-input" value={field.value} onChangeText={(value) => field.onChange(value.replace(/\s/g, '').toUpperCase().slice(0, 6))} onBlur={field.onBlur} editable={!action.busy} maxLength={16} autoCapitalize="characters" autoCorrect={false} autoComplete="off" style={{ textAlign: 'center', letterSpacing: 3 }} onSubmitEditing={() => { void join(); }} error={form.formState.errors.code ? 'Saisis les six lettres ou chiffres du code.' : undefined} />} /><Copy variant="caption" muted>Lettres majuscules et chiffres.</Copy></View> : data.invitation ? <View style={{ gap: 16 }}><Copy variant="small" muted>Votre code</Copy><View style={{ minHeight: 80, paddingHorizontal: 16, paddingVertical: 18, borderRadius: 20, backgroundColor: colors.surface, justifyContent: 'center' }}><Copy selectable style={{ fontFamily: fontFamily.bold, fontSize: 34, lineHeight: 44, letterSpacing: 5, color: colors.primary, textAlign: 'center' }}>{data.invitation.code}</Copy></View><CopyInvitation code={data.invitation.code} generated /><Copy variant="small" muted>Envoie-le à ton partenaire par le moyen de ton choix.</Copy></View> : <View style={{ gap: 16 }}><Copy muted>Génère un code, puis transmets-le à ton partenaire.</Copy><Button label="Générer mon code" onPress={generate} busy={action.busy} disabled={cooldown > 0} /></View>}
      <ErrorNotice error={action.error ?? query.error} />
    </View>
  </Screen>;
}

export default function ConnectionScreen() {
  const { snapshot } = useAuth();
  const { data } = useBootstrap();
  const identity = `${snapshot.generation}:${data?.couple?.id ?? data?.separation?.coupleId ?? 'solo'}`;
  return <ConnectionContent key={identity} />;
}
