import { zodResolver } from '@hookform/resolvers/zod';
import { requestOtpSchema, type ChallengeResponse, type RequestOtpInput } from '@unsaid/contracts';
import { randomUUID } from 'expo-crypto';
import { router } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import { Controller, useForm } from 'react-hook-form';
import { View } from 'react-native';
import { ApiFailure } from '@/api/client';
import { EMAIL_REQUEST_KEY, transport, useAuth } from '@/auth/provider';
import { Button, Copy, ErrorNotice, Field, Header, Screen } from '@/components/unsaid/ui';
import { useAction, useServerCountdown } from '@/features/onboarding/use-action';

export default function EmailScreen() {
  const auth = useAuth();
  const action = useAction();
  const retry = action.error instanceof ApiFailure ? action.error : null;
  const cooldown = useServerCountdown(retry?.retryAt, retry?.serverNow);
  const form = useForm<RequestOtpInput>({ resolver: zodResolver(requestOtpSchema), defaultValues: { email: auth.challenge?.email ?? '' } });
  const submit = form.handleSubmit(({ email }) => { void action.run(email, async (key, isCurrent) => {
    const generation = auth.snapshot.generation;
    const currentAttempt = () => isCurrent() && auth.session.snapshot().generation === generation;
    if (auth.challenge?.email === email && Date.parse(auth.challenge.expiresAt) > Date.now()) return;
    let requestKey = key;
    try {
      const raw = await SecureStore.getItemAsync(EMAIL_REQUEST_KEY);
      if (!currentAttempt()) return;
      const pending = raw ? JSON.parse(raw) as { email: string; key: string } : null;
      if (pending?.email === email && typeof pending.key === 'string') requestKey = pending.key;
      else await SecureStore.setItemAsync(EMAIL_REQUEST_KEY, JSON.stringify({ email, key }), { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
    } catch { throw new ApiFailure('SECURE_STORAGE_UNAVAILABLE'); }
    if (!currentAttempt()) return;
    try {
      const response = await transport<ChallengeResponse>('/auth/otp/challenges', { method: 'POST', body: { email }, key: requestKey });
      if (!currentAttempt()) return;
      await auth.saveChallenge({ ...response, email, verifyKey: randomUUID() });
      if (currentAttempt()) await SecureStore.deleteItemAsync(EMAIL_REQUEST_KEY);
    } catch (error) {
      if (currentAttempt() && error instanceof ApiFailure && error.status >= 400 && error.status < 500) await SecureStore.deleteItemAsync(EMAIL_REQUEST_KEY);
      throw error;
    }
  }, () => { if (auth.session.snapshot().generation === auth.snapshot.generation) router.push('/otp'); }); });
  return <Screen top={56} header={<Header back={() => router.back()} />} footer={<><Button label={cooldown ? `Réessayer dans ${cooldown} s` : 'Recevoir mon code'} onPress={() => { void submit(); }} busy={action.busy} disabled={cooldown > 0} /><Copy variant="caption" muted style={{ textAlign: 'center' }}>Pas de mot de passe à retenir.</Copy></>}>
    <View style={{ gap: 20 }}><View style={{ gap: 8 }}><Copy variant="h1">{'Ton e-mail,\npour commencer.'}</Copy><Copy variant="small" muted>Un code suffit pour entrer dans votre espace.</Copy></View>
      <Controller control={form.control} name="email" render={({ field: { value, onChange, onBlur } }) => <Field label="Adresse e-mail" labelGap={8} testID="email-input" placeholder="nom@exemple.fr" value={value} onChangeText={onChange} onBlur={onBlur} autoCapitalize="none" autoCorrect={false} autoComplete="email" keyboardType="email-address" editable={!action.busy} maxLength={254} onSubmitEditing={() => { void submit(); }} error={form.formState.errors.email ? 'Entre une adresse e-mail valide.' : undefined} />} /><ErrorNotice error={action.error} />
    </View>
  </Screen>;
}
