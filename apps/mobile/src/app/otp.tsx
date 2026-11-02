import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { verifyOtpSchema, type ChallengeResponse, type ChallengeStatus, type VerifyOtpInput, type VerifyResponse } from '@unsaid/contracts';
import { randomUUID } from 'expo-crypto';
import { Redirect, router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { View } from 'react-native';
import { ApiFailure } from '@/api/client';
import { transport, useAuth } from '@/auth/provider';
import { Button, Copy, ErrorNotice, Header, OtpField, Screen } from '@/components/unsaid/ui';
import { useAction, useServerCountdown } from '@/features/onboarding/use-action';

export default function OtpScreen() {
  const auth = useAuth();
  const challenge = auth.challenge;
  const verify = useAction();
  const resend = useAction();
  const [resent, setResent] = useState(false);
  useEffect(() => () => { void auth.session.cancelSignIn(); }, [auth.session]);
  const form = useForm<VerifyOtpInput>({ resolver: zodResolver(verifyOtpSchema), defaultValues: { code: '' } });
  const code = useWatch({ control: form.control, name: 'code' });
  const status = useQuery({ queryKey: ['challenge', challenge?.challengeId], queryFn: () => transport<ChallengeStatus>(`/auth/otp/challenges/${challenge!.challengeId}`), enabled: !!challenge, refetchInterval: (query) => query.state.data?.delivery === 'QUEUED' ? 2_000 : false, retry: false });
  const delivery = status.data?.delivery ?? challenge?.delivery;
  const rateError = resend.error instanceof ApiFailure ? resend.error : verify.error instanceof ApiFailure ? verify.error : null;
  const remaining = useServerCountdown(rateError?.retryAt ?? status.data?.resendAvailableAt ?? challenge?.resendAvailableAt, rateError?.serverNow ?? status.data?.serverNow ?? challenge?.serverNow);
  const expiry = useServerCountdown(status.data?.expiresAt ?? challenge?.expiresAt, status.data?.serverNow ?? challenge?.serverNow);
  const verifyRate = verify.error instanceof ApiFailure ? verify.error : null;
  const verifyCooldown = useServerCountdown(verifyRate?.retryAt, verifyRate?.serverNow);
  if (!challenge) return <Redirect href="/email" />;
  const busy = verify.busy || resend.busy;
  const submit = form.handleSubmit(({ code }) => { void verify.run('verify', async (_key, isCurrent) => {
    const generation = auth.snapshot.generation;
    const currentAttempt = () => isCurrent() && auth.session.snapshot().generation === generation;
    try {
      const result = await transport<VerifyResponse>(`/auth/otp/challenges/${challenge.challengeId}/verify`, { method: 'POST', body: { code }, key: challenge.verifyKey });
      if (!currentAttempt()) return;
      await auth.session.accept(result, generation, result.bootstrap.self.id);
      await auth.saveChallenge(null);
    } catch (error) {
      if (currentAttempt() && error instanceof ApiFailure && error.status >= 400 && error.status < 500) await auth.saveChallenge({ ...challenge, verifyKey: randomUUID() });
      throw error;
    }
  }); });
  const sendAgain = () => { void resend.run('resend', async (key, isCurrent) => {
    const generation = auth.snapshot.generation;
    const currentAttempt = () => isCurrent() && auth.session.snapshot().generation === generation;
    const saved = { ...challenge, resendKey: challenge.resendKey ?? key };
    await auth.saveChallenge(saved);
    if (!currentAttempt()) return;
    try {
      const result = await transport<ChallengeResponse>(`/auth/otp/challenges/${challenge.challengeId}/resend`, { method: 'POST', body: {}, key: saved.resendKey });
      if (!currentAttempt()) return;
      await auth.saveChallenge({ ...result, email: challenge.email, verifyKey: randomUUID() });
    } catch (error) {
      if (currentAttempt() && error instanceof ApiFailure && error.status >= 400 && error.status < 500) await auth.saveChallenge({ ...challenge, resendKey: undefined });
      throw error;
    }
  }, () => {
    if (auth.session.snapshot().generation !== auth.snapshot.generation) return;
    form.reset({ code: '' }); setResent(true); verify.clearError();
  }); };
  return <Screen top={56} header={<Header back={() => router.replace('/email')} />} footer={<Button label={verifyCooldown ? `Réessayer dans ${verifyCooldown} s` : 'Continuer'} onPress={() => { void submit(); }} busy={verify.busy} disabled={resend.busy || code.length !== 6 || expiry === 0 || verifyCooldown > 0} />}>
    <View style={{ gap: 24 }}><View style={{ gap: 16 }}><Copy variant="h1">Entre le code.</Copy><Copy variant="small" muted>{delivery === 'ACCEPTED' ? `Envoyé à ${challenge.email}.` : `Ton code de connexion pour ${challenge.email}.`}</Copy></View>
      <Controller control={form.control} name="code" render={({ field }) => <OtpField value={field.value} onChange={field.onChange} editable={!busy} />} />
      <Button label={remaining ? `Renvoyer un code dans ${remaining} s` : 'Renvoyer un code'} plain onPress={sendAgain} disabled={busy || remaining > 0} busy={resend.busy} />
      {delivery === 'QUEUED' && <Copy variant="small" muted>Ton code est en cours d’envoi. Il peut prendre un instant pour arriver.</Copy>}
      {delivery === 'FAILED' && <Copy variant="small" accessibilityRole="alert">L’envoi n’a pas abouti. Tu peux demander un nouveau code.</Copy>}
      {delivery === 'CLOSED' && <Copy variant="small" muted>Ce code n’est plus disponible. Demande un nouveau code.</Copy>}
      {expiry === 0 && <Copy variant="small" muted>Ce code a expiré. Demande un nouveau code.</Copy>}
      {resent && delivery === 'ACCEPTED' && <Copy variant="small" muted accessibilityLiveRegion="polite">Un nouveau code a été envoyé.</Copy>}
      {form.formState.errors.code && <Copy variant="small">Saisis les six chiffres du code.</Copy>}
      <ErrorNotice error={verify.error ?? resend.error ?? status.error} />
    </View>
  </Screen>;
}
