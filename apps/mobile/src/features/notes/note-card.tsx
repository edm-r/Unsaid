import type { NoteCard as CardData } from '@unsaid/contracts';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { isTemporaryFailure } from '@/api/client';
import type { PendingNote } from '@/features/outbox/types';
import { ActivityIndicator, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Copy, ErrorNotice, Icon } from '@/components/unsaid/ui';
import { initialOf } from '@/features/onboarding/identity';
import { useAction } from '@/features/onboarding/use-action';
import { fontFamily, useUnsaidTheme } from '@/theme';
import { noteDate } from './data';

export function NoteCard({ note, coupleId, partnerName, requestShare, online, onShare }: { note: CardData; coupleId: string; partnerName: string; online: boolean; requestShare: (noteId: string, key: string) => Promise<unknown>; onShare?: () => void }) {
  const { colors } = useUnsaidTheme();
  const { fontScale } = useWindowDimensions();
  // The Figma action column is 68pt wide. At larger text sizes, move it below
  // the details so neither the request state nor its action loses characters.
  const expanded = fontScale > 1.2;
  const initialSize = 18 * Math.max(1, Math.min(fontScale, 1.5));
  const action = useAction();
  const own = note.ownership === 'AUTHOR';
  const pending = !!note.shareRequest;
  const shared = note.visibility === 'SHARED';
  const scheduled = note.visibility === 'SCHEDULED';
  const open = () => shared && note.discussionId
    ? router.push({ pathname: '/discussion', params: { coupleId, discussionId: note.discussionId } })
    : router.push({ pathname: '/note', params: { coupleId, noteId: note.id } });
  const identity = <View style={[styles.identity, !own && { height: 64 + initialSize - 18 }]}>
    {!own && <View style={[styles.initial, { left: (44 - initialSize) / 2, width: initialSize, height: initialSize, borderRadius: initialSize / 2, backgroundColor: colors.blush }]}><Copy variant="caption" maxFontSizeMultiplier={1.5} style={{ color: colors.primary, fontFamily: fontFamily.semiBold }}>{initialOf(partnerName)}</Copy></View>}
    <View style={[styles.message, { top: own ? 16 : 25 + initialSize - 18, backgroundColor: colors.blush }]}><Icon name="noteMessage" slot={18} /></View>
  </View>;
  const details = <View style={styles.details}>
    <Copy numberOfLines={expanded ? undefined : 1} style={styles.title}>{own ? note.excerpt : partnerName}</Copy>
    <Copy variant="small" muted numberOfLines={expanded ? undefined : 1}>{shared ? own ? 'Discussion ouverte' : note.excerpt : scheduled ? pending ? own ? `${partnerName} demande le partage` : 'Demande de partage envoyée' : 'Partage programmé' : own ? pending ? `${partnerName} demande le partage` : `Un signal a été envoyé à ${partnerName}.` : pending ? 'Demande de partage envoyée' : 'Note privée · demander le partage'}</Copy>
    <Copy variant="caption" muted numberOfLines={expanded ? undefined : 1}>{noteDate(scheduled && note.revealAt ? note.revealAt : note.createdAt)}</Copy>
  </View>;
  return <View testID={`note-card-${note.id}`} style={{ borderBottomWidth: 1, borderColor: colors.border, paddingVertical: 8 }}>
    <View style={[styles.row, expanded && styles.expandedRow]}>
      {own || shared ? <Pressable testID={`note-open-${note.id}`} accessibilityRole="button" accessibilityLabel={shared ? `Ouvrir la discussion avec ${partnerName}` : `Modifier ta note : ${own ? note.excerpt : ''}${pending ? `, ${partnerName} demande le partage` : ''}`.replace('Modifier', scheduled ? 'Lire' : 'Modifier')} disabled={!online} accessibilityState={{ disabled: !online }} accessibilityHint={online ? undefined : 'Disponible en ligne'} onPress={open} style={[styles.body, expanded && styles.expandedBody]}>{identity}{details}</Pressable> : <View style={[styles.body, expanded && styles.expandedBody]}>{identity}{details}</View>}
      <View style={[styles.action, expanded && styles.expandedAction]}>
        {shared ? <Pressable accessibilityRole="button" accessibilityLabel="Ouvrir la discussion" onPress={open} disabled={!online} accessibilityState={{ disabled: !online }} style={[styles.request, expanded && styles.expandedRequest]}><Icon name="noteShared" slot={20} /></Pressable>
          : own ? <Pressable testID={`note-share-${note.id}`} accessibilityRole="button" accessibilityLabel={scheduled ? 'Consulter la note programmée' : 'Partager ta note'} disabled={!online} accessibilityState={{ disabled: !online }} onPress={scheduled ? open : onShare} style={[styles.request, expanded && styles.expandedRequest]}><Icon name={scheduled ? 'noteScheduled' : 'noteShare'} slot={20} /><Copy variant="caption" style={{ color: online ? colors.primary : colors.muted }}>{scheduled ? 'Prévu' : 'Partager'}</Copy></Pressable>
            : pending ? <Copy testID={`note-pending-${note.id}`} variant="caption" style={{ color: colors.primary, textAlign: 'center' }}>Envoyée</Copy> : <Pressable testID={`note-request-${note.id}`} accessibilityRole="button" accessibilityLabel={`Demander le partage de la note de ${partnerName}`} accessibilityState={{ disabled: action.busy || !online, busy: action.busy }} disabled={action.busy || !online} accessibilityHint={online ? undefined : 'Disponible en ligne'} onPress={() => { if (!online) return; void action.run(note.id, (key) => requestShare(note.id, key)); }} style={[styles.request, expanded && styles.expandedRequest]}>
          {action.busy ? <ActivityIndicator color={colors.primary} /> : <Icon name="noteLock" slot={20} />}
          <Copy variant="caption" style={{ color: online ? colors.primary : colors.muted }}>Demander</Copy>
        </Pressable>}
      </View>
    </View>
    {!online && (own || !pending) && <Copy variant="caption" muted style={{ paddingLeft: 56 }}>{own && !scheduled && !shared ? 'Modification disponible en ligne' : 'Disponible en ligne'}</Copy>}
    <ErrorNotice error={shared || pending || isTemporaryFailure(action.error) ? null : action.error} />
  </View>;
}
/** A durable local deposit is not a server note and has no editing/sharing route. */
export function PendingNoteCard({ note }: { note: PendingNote }) {
  const { colors } = useUnsaidTheme();
  const { fontScale } = useWindowDimensions();
  return <View testID={`pending-note-${note.operationId}`} style={{ borderBottomWidth: 1, borderColor: colors.border, paddingVertical: 8 }}>
    <View style={styles.body}>
      <View style={styles.identity}><View style={[styles.message, { top: 16, backgroundColor: colors.blush }]}><Icon name="noteMessage" slot={18} /></View></View>
      <View style={styles.details}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Copy numberOfLines={fontScale > 1.2 ? undefined : 1} style={[styles.title, { flexShrink: 1 }]}>{note.excerpt}</Copy>
          <Image source={require('../../../assets/icons/lucide/rotate-cw-fading-clock.svg')} contentFit="contain" tintColor={colors.muted} accessible accessibilityRole="image" accessibilityLabel="En attente de connexion" style={{ width: 16, height: 16, flexShrink: 0 }} />
        </View>
        <Copy variant="caption" muted>{noteDate(note.createdAt)}</Copy>
      </View>
    </View>
  </View>;
}
const styles = StyleSheet.create({
  row: { minHeight: 64, flexDirection: 'row', gap: 12, alignItems: 'center' },
  body: { flex: 1, flexDirection: 'row', gap: 12, alignItems: 'center', minHeight: 64 },
  identity: { width: 44, height: 64 },
  initial: { position: 'absolute', left: 13, top: 2, width: 18, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  message: { position: 'absolute', left: 6, width: 32, height: 32, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  details: { flex: 1, gap: 2 },
  title: { fontFamily: fontFamily.semiBold, fontSize: 16, lineHeight: 20, letterSpacing: -0.3 },
  action: { width: 68, minHeight: 56, alignItems: 'center', justifyContent: 'center' },
  request: { width: 68, minHeight: 56, alignItems: 'center', justifyContent: 'center', gap: 2 },
  expandedRow: { flexDirection: 'column', alignItems: 'stretch', gap: 8 },
  expandedBody: { flex: 0, width: '100%', alignItems: 'flex-start' },
  expandedAction: { width: '100%', minHeight: 44 },
  expandedRequest: { width: '100%', minHeight: 44, flexDirection: 'row', gap: 8, paddingVertical: 8 },
});
