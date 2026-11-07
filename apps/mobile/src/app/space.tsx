import { Image } from 'expo-image';
import { randomUUID } from 'expo-crypto';
import type { AuthorNoteCard, ScheduleNoteInput } from '@unsaid/contracts';
import { Redirect, router } from 'expo-router';
import { useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, useWindowDimensions, View } from 'react-native';
import { useAuth, useBootstrap } from '@/auth/provider';
import { ApiFailure, errorMessage, isTemporaryFailure } from '@/api/client';
import { Button, Copy, ErrorNotice } from '@/components/unsaid/ui';
import { initialOf } from '@/features/onboarding/identity';
import { NotesFrame, NoteFab } from '@/features/notes/chrome';
import { noteCards } from '@/features/notes/data';
import { NoteCard, PendingNoteCard } from '@/features/notes/note-card';
import { useOutbox } from '@/features/outbox/provider';
import { useNoteService, useNotes } from '@/features/notes/queries';
import { ShareSheet } from '@/features/notes/share-sheet';
import { useKnownDiscussions } from '@/features/discussions/known';
import { withKnownDiscussions } from '@/features/discussions/data';
import { fontFamily, useUnsaidTheme } from '@/theme';

function NotesSpace({ coupleId, givenName, receivedName }: { coupleId: string; givenName: string; receivedName: string }) {
  const { outbox: coordinator } = useAuth();
  const query = useNotes(coupleId);
  const service = useNoteService(coupleId);
  const bootstrap = useBootstrap();
  const outbox = useOutbox();
  const cachedFallback = !outbox.online || isTemporaryFailure(query.error);
  const known = useKnownDiscussions(coupleId, cachedFallback);
  const { colors } = useUnsaidTheme();
  const { fontScale } = useWindowDimensions();
  // Initials are profile symbols; their full names remain available in the
  // profile. Grow the circles with the text instead of clipping fixed badges.
  const avatarScale = Math.max(1, Math.min(fontScale, 1.5));
  const avatarSize = 36 * avatarScale;
  const serverCards = withKnownDiscussions(noteCards(query.data), cachedFallback ? known.data?.pages.flatMap(page => page.items) ?? [] : [])
    .filter(note => !note.discussionId || coordinator.allowsDiscussion(note.discussionId));
  const accepted = new Set(serverCards.filter(note => note.ownership === 'AUTHOR').map(note => note.operationId));
  const cards = [
    ...outbox.pendingNotes.filter(note => !accepted.has(note.operationId)).map(note => ({ kind: 'local' as const, note })),
    ...serverCards.map(note => ({ kind: 'server' as const, note })),
  ];
  const [refreshing, setRefreshing] = useState(false);
  const [sharing, setSharing] = useState<AuthorNoteCard | null>(null);
  const operation = useRef<{ fingerprint: string; key: string } | null>(null);
  const share = async (schedule?: Omit<ScheduleNoteInput, 'expectedVersion'>) => {
    if (!sharing || !service.isCurrent()) throw new ApiFailure('STALE_SESSION');
    if (!outbox.online) throw new ApiFailure('NETWORK_UNAVAILABLE');
    const fingerprint = JSON.stringify([sharing.id, sharing.version, schedule ?? null]);
    if (operation.current?.fingerprint !== fingerprint) operation.current = { fingerprint, key: randomUUID() };
    try {
      const response = schedule
        ? await service.schedule(sharing.id, { ...schedule, expectedVersion: sharing.version }, operation.current.key)
        : await service.share(sharing.id, sharing.version, operation.current.key);
      if (!service.isCurrent()) throw new ApiFailure('STALE_SESSION');
      operation.current = null;
      if (response.note.visibility === 'SHARED' && response.note.discussionId) {
        setSharing(null);
        router.push({ pathname: '/discussion', params: { coupleId, discussionId: response.note.discussionId } });
      }
    } catch (error) {
      if (error instanceof ApiFailure && error.status >= 400 && error.status < 500) operation.current = null;
      throw error;
    }
  };
  const errors = [...new Map([bootstrap.error, query.error].filter(error => !!error && !isTemporaryFailure(error)).map(error => [errorMessage(error), error])).values()];
  const refresh = async () => {
    setRefreshing(true);
    try { await Promise.allSettled(outbox.online
      ? [bootstrap.refetch({ cancelRefetch: false }), query.refetch({ cancelRefetch: false }), ...(cachedFallback ? [known.refetch({ cancelRefetch: false })] : [])]
      : [known.refetch({ cancelRefetch: false })]); }
    finally { setRefreshing(false); }
  };
  return <NotesFrame>
    <View style={{ height: Math.max(64, avatarSize + 16), paddingHorizontal: 24, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
      <View accessible accessibilityRole="image" accessibilityLabel="Unsaid, votre espace" style={{ flexDirection: 'row', gap: 6.222, alignItems: 'center' }}><Image source={require('../../assets/brand/space-monogram.svg')} contentFit="contain" style={{ width: 33.1852, height: 33.1852 }} /><Copy allowFontScaling={false} style={{ fontFamily: fontFamily.bold, fontSize: 24.888889, lineHeight: 29.037037, letterSpacing: -1.037037, width: 100.59259 }}>unsaid</Copy></View>
      <Pressable accessibilityRole="button" accessibilityLabel="Notre espace, ouvrir le profil" onPress={() => router.push('/profile')} style={{ minWidth: 64, minHeight: 48, flexDirection: 'row', alignItems: 'center' }}>
        {[receivedName, givenName].map((name, index) => <View key={index} style={{ width: avatarSize, height: avatarSize, marginLeft: index ? -12 * avatarScale : 0, borderRadius: avatarSize / 2, backgroundColor: index ? colors.surface : colors.blush, alignItems: 'center', justifyContent: 'center' }}><Copy variant="h3" maxFontSizeMultiplier={1.5} style={{ color: colors.primary }}>{initialOf(name)}</Copy></View>)}
      </Pressable>
    </View>
    <FlatList testID="notes-list" data={cards} keyExtractor={(item) => item.kind === 'local' ? `local:${item.note.operationId}` : `server:${item.note.id}`} contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 24, paddingTop: 12, paddingBottom: 112 }}
      refreshing={refreshing} onRefresh={() => { void refresh(); }}
      onEndReached={() => { if (cachedFallback) { if (known.hasNextPage && !known.isFetching) void known.fetchNextPage({ cancelRefetch: false }); } else if (query.hasNextPage && !query.isFetching) void query.fetchNextPage({ cancelRefetch: false }); }} onEndReachedThreshold={0.3}
      ListHeaderComponent={<View style={{ gap: 20, marginBottom: 20 }}><View style={{ gap: 8 }}><Copy variant="h1">{'Des mots\npour vous deux.'}</Copy><Copy variant="small" muted>Tout ne se dit pas tout de suite.</Copy></View>{outbox.failure && <Copy variant="small" accessibilityRole="alert" style={{ color: colors.error }}>{outbox.failure}</Copy>}{errors.length > 0 && <View style={{ gap: 8 }}>{errors.map(error => <ErrorNotice key={errorMessage(error)} error={error} />)}<Button label="Actualiser l’espace" compact plain onPress={() => { void refresh(); }} busy={refreshing} /></View>}</View>}
      ListEmptyComponent={query.isPending && outbox.online ? <ActivityIndicator accessibilityLabel="Chargement des notes" color={colors.primary} /> : undefined}
      ListFooterComponent={cachedFallback ? known.hasNextPage ? <Button label="Afficher les discussions précédentes" compact plain busy={known.isFetchingNextPage} disabled={known.isFetching && !known.isFetchingNextPage} onPress={() => { void known.fetchNextPage({ cancelRefetch: false }); }} /> : undefined
        : query.hasNextPage ? <Button label="Afficher les notes précédentes" compact plain busy={query.isFetchingNextPage} disabled={query.isFetching && !query.isFetchingNextPage} onPress={() => { void query.fetchNextPage({ cancelRefetch: false }); }} /> : undefined}
      renderItem={({ item }) => item.kind === 'local' ? <PendingNoteCard note={item.note} /> : <NoteCard note={item.note} coupleId={coupleId} partnerName={givenName} online={outbox.online} requestShare={service.requestShare} onShare={() => { if (item.note.ownership === 'AUTHOR' && item.note.visibility === 'PRIVATE') setSharing(item.note); }} />}
    />
    <NoteFab label="Écrire une note" icon="notePlus" onPress={() => router.push({ pathname: '/note', params: { coupleId } })} />
    {sharing && <ShareSheet visible onClose={() => setSharing(null)} serverNow={query.data?.pages[0]?.serverNow ?? bootstrap.data?.serverNow} onShare={() => share()} onSchedule={share} />}
  </NotesFrame>;
}
export default function SpaceScreen() {
  const query = useBootstrap();
  const { snapshot } = useAuth();
  const couple = query.data?.couple;
  if (query.data?.gate !== 'READY' || !couple) return <Redirect href="/connection" />;
  return <NotesSpace key={`${snapshot.generation}:${couple.id}`} coupleId={couple.id} givenName={couple.givenNickname?.value ?? ''} receivedName={couple.receivedNickname?.value ?? ''} />;
}
