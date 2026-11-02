import { Image } from 'expo-image';
import { Redirect, router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, useWindowDimensions, View } from 'react-native';
import { useAuth, useBootstrap } from '@/auth/provider';
import { errorMessage } from '@/api/client';
import { Button, Copy, ErrorNotice } from '@/components/unsaid/ui';
import { initialOf } from '@/features/onboarding/identity';
import { NotesFrame, NoteFab } from '@/features/notes/chrome';
import { noteCards } from '@/features/notes/data';
import { NoteCard } from '@/features/notes/note-card';
import { useNoteService, useNotes } from '@/features/notes/queries';
import { fontFamily, useUnsaidTheme } from '@/theme';

function NotesSpace({ coupleId, givenName, receivedName }: { coupleId: string; givenName: string; receivedName: string }) {
  const query = useNotes(coupleId);
  const service = useNoteService(coupleId);
  const bootstrap = useBootstrap();
  const { colors } = useUnsaidTheme();
  const { fontScale } = useWindowDimensions();
  // Initials are profile symbols; their full names remain available in the
  // profile. Grow the circles with the text instead of clipping fixed badges.
  const avatarScale = Math.max(1, Math.min(fontScale, 1.5));
  const avatarSize = 36 * avatarScale;
  const cards = noteCards(query.data);
  const [refreshing, setRefreshing] = useState(false);
  const errors = [...new Map([bootstrap.error, query.error].filter(Boolean).map(error => [errorMessage(error), error])).values()];
  const refresh = async () => {
    setRefreshing(true);
    try { await Promise.allSettled([bootstrap.refetch({ cancelRefetch: false }), query.refetch({ cancelRefetch: false })]); }
    finally { setRefreshing(false); }
  };
  return <NotesFrame>
    <View style={{ height: Math.max(64, avatarSize + 16), paddingHorizontal: 24, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
      <View accessible accessibilityRole="image" accessibilityLabel="Unsaid, votre espace" style={{ flexDirection: 'row', gap: 6.222, alignItems: 'center' }}><Image source={require('../../assets/brand/space-monogram.svg')} contentFit="contain" style={{ width: 33.1852, height: 33.1852 }} /><Copy allowFontScaling={false} style={{ fontFamily: fontFamily.bold, fontSize: 24.888889, lineHeight: 29.037037, letterSpacing: -1.037037, width: 100.59259 }}>unsaid</Copy></View>
      <Pressable accessibilityRole="button" accessibilityLabel="Notre espace, ouvrir le profil" onPress={() => router.push('/profile')} style={{ minWidth: 64, minHeight: 48, flexDirection: 'row', alignItems: 'center' }}>
        {[receivedName, givenName].map((name, index) => <View key={index} style={{ width: avatarSize, height: avatarSize, marginLeft: index ? -12 * avatarScale : 0, borderRadius: avatarSize / 2, backgroundColor: index ? colors.surface : colors.blush, alignItems: 'center', justifyContent: 'center' }}><Copy variant="h3" maxFontSizeMultiplier={1.5} style={{ color: colors.primary }}>{initialOf(name)}</Copy></View>)}
      </Pressable>
    </View>
    <FlatList testID="notes-list" data={cards} keyExtractor={(note) => note.id} contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 24, paddingTop: 12, paddingBottom: 112 }}
      refreshing={refreshing} onRefresh={() => { void refresh(); }}
      onEndReached={() => { if (query.hasNextPage && !query.isFetching) void query.fetchNextPage({ cancelRefetch: false }); }} onEndReachedThreshold={0.3}
      ListHeaderComponent={<View style={{ gap: 20, marginBottom: 20 }}><View style={{ gap: 8 }}><Copy variant="h1">{'Des mots\npour vous deux.'}</Copy><Copy variant="small" muted>Tout ne se dit pas tout de suite.</Copy></View>{errors.length > 0 && <View style={{ gap: 8 }}>{errors.map(error => <ErrorNotice key={errorMessage(error)} error={error} />)}<Button label="Actualiser l’espace" compact plain onPress={() => { void refresh(); }} busy={refreshing} /></View>}</View>}
      ListEmptyComponent={query.isPending ? <ActivityIndicator accessibilityLabel="Chargement des notes" color={colors.primary} /> : undefined}
      ListFooterComponent={query.hasNextPage ? <Button label="Afficher les notes précédentes" compact plain busy={query.isFetchingNextPage} disabled={query.isFetching && !query.isFetchingNextPage} onPress={() => { void query.fetchNextPage({ cancelRefetch: false }); }} /> : undefined}
      renderItem={({ item }) => <NoteCard note={item} coupleId={coupleId} partnerName={givenName} requestShare={service.requestShare} />}
    />
    <NoteFab label="Écrire une note" icon="notePlus" onPress={() => router.push({ pathname: '/note', params: { coupleId } })} />
  </NotesFrame>;
}
export default function SpaceScreen() {
  const query = useBootstrap();
  const { snapshot } = useAuth();
  const couple = query.data?.couple;
  if (query.data?.gate !== 'READY' || !couple) return <Redirect href="/connection" />;
  return <NotesSpace key={`${snapshot.generation}:${couple.id}`} coupleId={couple.id} givenName={couple.givenNickname?.value ?? ''} receivedName={couple.receivedNickname?.value ?? ''} />;
}
