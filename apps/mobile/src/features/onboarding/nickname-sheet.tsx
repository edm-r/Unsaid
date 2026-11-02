import { zodResolver } from '@hookform/resolvers/zod';
import { setPartnerNicknameSchema, type Bootstrap, type SetPartnerNicknameInput } from '@unsaid/contracts';
import { useEffect } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApiFailure } from '@/api/client';
import { useApplyBootstrap, useAuth, useBootstrap } from '@/auth/provider';
import { Button, Copy, ErrorNotice, Field, Icon, IconButton } from '@/components/unsaid/ui';
import { useUnsaidTheme } from '@/theme';
import { useAction } from './use-action';

export function NicknameSheet({ visible, onClose, bootstrap }: { visible: boolean; onClose: () => void; bootstrap: Bootstrap }) {
  const { session } = useAuth();
  const current = useBootstrap();
  const apply = useApplyBootstrap();
  const action = useAction();
  const { colors } = useUnsaidTheme();
  const insets = useSafeAreaInsets();
  const form = useForm<SetPartnerNicknameInput>({ resolver: zodResolver(setPartnerNicknameSchema), mode: 'onChange', defaultValues: { nickname: '', expectedVersion: 0 } });
  useEffect(() => {
    if (visible) { form.reset({ nickname: bootstrap.couple?.givenNickname?.value ?? '', expectedVersion: bootstrap.couple?.givenNickname?.version ?? 0 }); action.clearError(); }
    // Reset on opening only, so a background refresh does not erase the user's draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);
  const close = () => { if (!action.busy) onClose(); };
  const submit = form.handleSubmit(({ nickname, expectedVersion }) => { void action.run(JSON.stringify({ nickname, expectedVersion }), async (key) => {
    try {
      const next = await session.request<Bootstrap>('/couple/partner-nickname', { method: 'PUT', body: { nickname, expectedVersion }, key });
      apply(next);
    } catch (error) {
      if (error instanceof ApiFailure && ['NICKNAME_VERSION_CONFLICT', 'COUPLE_ACCESS_REVOKED'].includes(error.code)) {
        const latest = await current.refetch();
        if (latest.data) form.setValue('expectedVersion', latest.data.couple?.givenNickname?.version ?? 0);
      }
      throw error;
    }
  }, onClose); });
  return <Modal visible={visible} transparent animationType="slide" onRequestClose={close} statusBarTranslucent>
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(41,25,40,0.28)' }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Fermer le choix du surnom" onPress={close} style={{ flex: 1 }} />
      <View accessibilityViewIsModal style={{ maxHeight: '88%', backgroundColor: colors.surface, borderTopLeftRadius: 32, borderTopRightRadius: 32 }}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 24, paddingBottom: Math.max(24, insets.bottom), gap: 16 }}>
          <View style={{ height: 8, alignItems: 'center' }}><View style={{ width: 40, height: 4, borderRadius: 2, backgroundColor: colors.border }} /></View>
          <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}><Copy variant="h2" style={{ flex: 1 }}>Comment l’appelles-tu ?</Copy><IconButton name="close" label="Fermer" onPress={close} /></View>
          <Copy muted>Choisis le surnom que tu souhaites donner à ton partenaire. Il ou elle choisira le tien.</Copy>
          <Controller control={form.control} name="nickname" render={({ field }) => <Field testID="nickname-input" accessibilityLabel="Son surnom" placeholder="Son surnom" value={field.value} onChangeText={field.onChange} onBlur={field.onBlur} editable={!action.busy} maxLength={240} autoCorrect={false} autoCapitalize="words" onSubmitEditing={() => { void submit(); }} error={form.formState.errors.nickname ? 'Un seul mot de 1 à 30 lettres, avec accents, sans chiffre ni ponctuation.' : undefined} />} />
          <Copy variant="small" muted>Le surnom que tu lui donnes. Un seul mot.</Copy>
          <View style={{ flexDirection: 'row', gap: 8 }}><Icon name="usersSmall" slot={18} /><Copy variant="small" muted style={{ flex: 1 }}>Son initiale viendra de la première lettre de ce surnom.</Copy></View>
          {action.error instanceof ApiFailure && action.error.code === 'NICKNAME_VERSION_CONFLICT' && <Copy variant="small">{`Surnom actuel : ${bootstrap.couple?.givenNickname?.value ?? 'pas encore choisi'}.`}</Copy>}
          <ErrorNotice error={action.error} />
          <Button label="Valider le surnom" onPress={() => { void submit(); }} disabled={!form.formState.isValid} busy={action.busy} />
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  </Modal>;
}
