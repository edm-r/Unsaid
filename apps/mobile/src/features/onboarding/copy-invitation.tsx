import type { Bootstrap } from '@unsaid/contracts';
import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';
import { ActivityIndicator, Pressable } from 'react-native';
import { ApiFailure } from '@/api/client';
import { useApplyBootstrap, useAuth } from '@/auth/provider';
import { Button, Copy, ErrorNotice, Icon } from '@/components/unsaid/ui';
import { useUnsaidTheme } from '@/theme';
import { useAction } from './use-action';

export function CopyInvitation({ code, generated = false }: { code: string; generated?: boolean }) {
  const { session } = useAuth();
  const apply = useApplyBootstrap();
  const action = useAction();
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const copied = copiedCode === code;
  const { colors } = useUnsaidTheme();
  const copy = () => { void action.run('copy', async () => {
    const current = await session.request<Bootstrap>('/me/bootstrap');
    apply(current);
    if (!current.invitation || current.invitation.code !== code) throw new ApiFailure('INVITATION_UNAVAILABLE', 404);
    const success = await Clipboard.setStringAsync(current.invitation.code);
    if (!success) throw new ApiFailure('REQUEST_FAILED');
  }, () => setCopiedCode(code)); };
  return <>{generated ? <Pressable accessibilityRole="button" accessibilityLabel="Copier le code" accessibilityState={{ disabled: action.busy, busy: action.busy }} disabled={action.busy} onPress={copy} style={({ pressed }) => ({ minHeight: 52, paddingVertical: 8, paddingHorizontal: 16, borderRadius: 20, backgroundColor: colors.soft, flexDirection: 'row', gap: 12, alignItems: 'center', justifyContent: 'center', opacity: pressed || action.busy ? 0.7 : 1 })}>
    {action.busy ? <ActivityIndicator color={colors.primary} style={{ width: 33.333, height: 33.333 }} /> : <Icon name="copy" slot={33.333} />}
    <Copy variant="action" style={{ color: colors.primary, width: 190, flexShrink: 1, textAlign: 'center' }}>Copier le code</Copy>
  </Pressable> : <Button label="Copier le code" secondary busy={action.busy} onPress={copy} />}{copied && <Copy variant="small" accessibilityLiveRegion="polite" style={{ color: generated ? colors.primary : colors.muted, textAlign: generated ? 'left' : 'center' }}>Code copié.</Copy>}<ErrorNotice error={action.error} /></>;
}
