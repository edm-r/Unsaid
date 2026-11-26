import type { Bootstrap } from '@unsaid/contracts';
import { useQueryClient } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable } from 'react-native';
import { ApiFailure } from '@/api/client';
import { useAuth, useBootstrap } from '@/auth/provider';
import { Button, Copy, ErrorNotice, Icon } from '@/components/unsaid/ui';
import { useUnsaidTheme } from '@/theme';

export function useCopyInvitation(code: string) {
  const { session, snapshot, outbox } = useAuth();
  const { data } = useBootstrap();
  const client = useQueryClient();
  const generation = snapshot.generation;
  const accountId = data?.self.id;
  const version = data?.version;
  const coupleId = data?.couple?.id;
  const identity = `${generation}:${accountId ?? ''}:${version ?? ''}:${coupleId ?? ''}:${code}`;
  const action = useRef({ identity, busy: false });
  useLayoutEffect(() => {
    if (action.current.identity !== identity) action.current = { identity, busy: false };
  }, [identity]);
  const mounted = useRef(true);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [state, setState] = useState<{ identity: string; copied: boolean; busy: boolean; error?: unknown }>({ identity, copied: false, busy: false });
  const current = (owned = action.current) => {
    const active = session.snapshot();
    const canonical = client.getQueryData<Bootstrap>(['bootstrap', generation]);
    if (!canonical) return false;
    return mounted.current && action.current === owned && owned.identity === identity
      && active.status === 'signedIn' && active.generation === generation && active.accountId === accountId
      && canonical.self.id === accountId && canonical.version === version && canonical.couple?.id === coupleId
      && canonical.invitation?.code === code;
  };
  async function copy() {
    const owned = action.current;
    if (owned.busy) return;
    owned.busy = true; setState({ identity, busy: true, copied: false });
    try {
      if (!current(owned)) throw new ApiFailure('STALE_SESSION');
      const next = await session.request<Bootstrap>('/me/bootstrap');
      if (!current(owned)) throw new ApiFailure('STALE_SESSION');
      if (next.self.id !== accountId) throw new ApiFailure('INVALID_RESPONSE');
      await outbox.acceptBootstrap(next, generation);
      // The authenticated read may itself observe separation or a new code.
      if (!current(owned) || next.version !== version || next.couple?.id !== coupleId || next.invitation?.code !== code) throw new ApiFailure('INVITATION_UNAVAILABLE', 404);
      const success = await Clipboard.setStringAsync(code);
      if (!success) throw new ApiFailure('REQUEST_FAILED');
      if (current(owned)) setState({ identity, busy: true, copied: true });
    } catch (error) {
      if (current(owned)) setState({ identity, busy: true, copied: false, error });
    } finally {
      owned.busy = false;
      if (current(owned)) setState(previous => previous.identity === identity ? { ...previous, busy: false } : previous);
    }
  }
  return { copy, copied: state.identity === identity && state.copied,
    busy: state.identity === identity && state.busy, error: state.identity === identity ? state.error : undefined };
}

export function CopyInvitation({ code, generated = false }: { code: string; generated?: boolean }) {
  const action = useCopyInvitation(code);
  const { colors } = useUnsaidTheme();
  const copy = () => { void action.copy(); };
  return <>{generated ? <Pressable accessibilityRole="button" accessibilityLabel="Copier le code" accessibilityState={{ disabled: action.busy, busy: action.busy }} disabled={action.busy} onPress={copy} style={({ pressed }) => ({ minHeight: 52, paddingVertical: 8, paddingHorizontal: 16, borderRadius: 20, backgroundColor: colors.soft, flexDirection: 'row', gap: 12, alignItems: 'center', justifyContent: 'center', opacity: pressed || action.busy ? 0.7 : 1 })}>
    {action.busy ? <ActivityIndicator color={colors.primary} style={{ width: 33.333, height: 33.333 }} /> : <Icon name="copy" slot={33.333} />}
    <Copy variant="action" style={{ color: colors.primary, width: 190, flexShrink: 1, textAlign: 'center' }}>Copier le code</Copy>
  </Pressable> : <Button label="Copier le code" secondary busy={action.busy} onPress={copy} />}{action.copied && <Copy variant="small" accessibilityLiveRegion="polite" style={{ color: generated ? colors.primary : colors.muted, textAlign: generated ? 'left' : 'center' }}>Code copié.</Copy>}<ErrorNotice error={action.error} /></>;
}
