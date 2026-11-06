import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { ActivityIndicator, ScrollView, View, useWindowDimensions } from 'react-native';
import { z } from 'zod';
import { ApiFailure, isTemporaryFailure } from '@/api/client';
import { useAuth, useBootstrap } from '@/auth/provider';
import { Button, Copy, ErrorNotice, IconButton } from '@/components/unsaid/ui';
import { NotesFrame } from '@/features/notes/chrome';
import { useDiscussionDateLabel } from '@/features/notes/discussion-date';
import { useDiscussion } from '@/features/notes/queries';
import { initialOf } from '@/features/onboarding/identity';
import { useUnsaidTheme } from '@/theme';

export function Discussion({ coupleId, discussionId, partnerName }: { coupleId: string; discussionId: string; partnerName: string }) {
  const query = useDiscussion(coupleId, discussionId);
  const { colors } = useUnsaidTheme();
  const { fontScale } = useWindowDimensions();
  const avatarSize = 36 * Math.max(1, Math.min(fontScale, 1.5));
  const leave = () => { if (router.canGoBack()) router.back(); else router.replace('/space'); };
  const unavailable = query.error instanceof ApiFailure && ['DISCUSSION_UNAVAILABLE', 'COUPLE_ACCESS_REVOKED', 'COUPLE_NOT_READY', 'SESSION_REVOKED'].includes(query.error.code);
  const discussion = unavailable ? undefined : query.data?.discussion;
  const dateLabel = useDiscussionDateLabel(discussion?.openedAt);
  const sent = discussion?.note.ownership === 'AUTHOR';
  return <NotesFrame>
    <View style={{ minHeight: Math.max(64, avatarSize + 16), paddingHorizontal: 24, gap: 12, flexDirection: 'row', alignItems: 'center' }}>
      <IconButton name="back" label="Retour" onPress={leave} />
      <View style={{ width: avatarSize, height: avatarSize, borderRadius: avatarSize / 2, backgroundColor: colors.blush, alignItems: 'center', justifyContent: 'center' }}><Copy variant="h3" maxFontSizeMultiplier={1.5} style={{ color: colors.primary }}>{initialOf(partnerName)}</Copy></View>
      <Copy variant="h3" style={{ flex: 1 }}>{partnerName}</Copy>
    </View>
    <ScrollView testID="discussion-content" contentContainerStyle={{ paddingHorizontal: 24, paddingTop: 12, paddingBottom: 24, gap: 20 }}>
      {discussion ? <>
        <Copy variant="caption" muted style={{ textAlign: 'center' }}>{dateLabel}</Copy>
        <View style={{ alignSelf: sent ? 'flex-end' : 'flex-start', width: '86%', borderRadius: 24, padding: 16, gap: 8, backgroundColor: sent ? colors.blush : colors.surface }}>
          <Copy variant="caption" muted>Note partagée · {new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(discussion.openedAt))}</Copy>
          <Copy testID="shared-note-content">{discussion.note.content}</Copy>
        </View>
      </> : query.isPending ? <ActivityIndicator color={colors.primary} accessibilityLabel="Ouverture de la discussion" /> : null}
      {query.error && (isTemporaryFailure(query.error) ? !discussion && <Copy variant="small" muted>Cette discussion est disponible en ligne.</Copy> : <><ErrorNotice error={query.error} /><Button label={unavailable ? 'Revenir aux notes' : 'Réessayer'} secondary onPress={unavailable ? leave : () => { void query.refetch(); }} busy={!unavailable && query.isFetching} /></>)}
    </ScrollView>
  </NotesFrame>;
}

export default function DiscussionRoute() {
  const params = useLocalSearchParams<{ coupleId?: string; discussionId?: string }>();
  const bootstrap = useBootstrap();
  const { snapshot } = useAuth();
  const coupleId = params.coupleId;
  const discussionId = params.discussionId;
  if (typeof coupleId !== 'string' || !z.uuid().safeParse(coupleId).success || typeof discussionId !== 'string' || !z.uuid().safeParse(discussionId).success
    || bootstrap.data?.gate !== 'READY' || bootstrap.data.couple?.id !== coupleId) return <Redirect href="/space" />;
  return <Discussion key={`${snapshot.generation}:${coupleId}:${discussionId}`} coupleId={coupleId} discussionId={discussionId} partnerName={bootstrap.data.couple.givenNickname?.value ?? ''} />;
}
