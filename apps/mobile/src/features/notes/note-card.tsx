import type { NoteCard as CardData } from '@unsaid/contracts';
import { router } from 'expo-router';
import { ActivityIndicator, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Copy, ErrorNotice, Icon } from '@/components/unsaid/ui';
import { initialOf } from '@/features/onboarding/identity';
import { useAction } from '@/features/onboarding/use-action';
import { fontFamily, useUnsaidTheme } from '@/theme';
import { noteDate } from './data';

export function NoteCard({ note, coupleId, partnerName, requestShare }: { note: CardData; coupleId: string; partnerName: string; requestShare: (noteId: string, key: string) => Promise<unknown> }) {
  const { colors } = useUnsaidTheme();
  const { fontScale } = useWindowDimensions();
  // The Figma action column is 68pt wide. At larger text sizes, move it below
  // the details so neither the request state nor its action loses characters.
  const expanded = fontScale > 1.2;
  const initialSize = 18 * Math.max(1, Math.min(fontScale, 1.5));
  const action = useAction();
  const own = note.ownership === 'AUTHOR';
  const pending = !!note.shareRequest;
  const identity = <View style={[styles.identity, !own && { height: 64 + initialSize - 18 }]}>
    {!own && <View style={[styles.initial, { left: (44 - initialSize) / 2, width: initialSize, height: initialSize, borderRadius: initialSize / 2, backgroundColor: colors.blush }]}><Copy variant="caption" maxFontSizeMultiplier={1.5} style={{ color: colors.primary, fontFamily: fontFamily.semiBold }}>{initialOf(partnerName)}</Copy></View>}
    <View style={[styles.message, { top: own ? 16 : 25 + initialSize - 18, backgroundColor: colors.blush }]}><Icon name="noteMessage" slot={18} /></View>
  </View>;
  const details = <View style={styles.details}>
    <Copy numberOfLines={expanded ? undefined : 1} style={styles.title}>{own ? note.excerpt : partnerName}</Copy>
    <Copy variant="small" muted numberOfLines={expanded ? undefined : 1}>{own ? pending ? `${partnerName} demande le partage` : `Un signal a été envoyé à ${partnerName}.` : pending ? 'Demande de partage envoyée' : 'Note privée · demander le partage'}</Copy>
    <Copy variant="caption" muted numberOfLines={expanded ? undefined : 1}>{noteDate(note.createdAt)}</Copy>
  </View>;
  return <View testID={`note-card-${note.id}`} style={{ borderBottomWidth: 1, borderColor: colors.border, paddingVertical: 8 }}>
    <View style={[styles.row, expanded && styles.expandedRow]}>
      {own ? <Pressable testID={`note-open-${note.id}`} accessibilityRole="button" accessibilityLabel={`Modifier ta note : ${note.excerpt}${pending ? `, ${partnerName} demande le partage` : ''}`} onPress={() => router.push({ pathname: '/note', params: { coupleId, noteId: note.id } })} style={[styles.body, expanded && styles.expandedBody]}>{identity}{details}</Pressable> : <View style={[styles.body, expanded && styles.expandedBody]}>{identity}{details}</View>}
      {(!own || !expanded) && <View style={[styles.action, expanded && styles.expandedAction]}>
        {!own && (pending ? <Copy testID={`note-pending-${note.id}`} variant="caption" style={{ color: colors.primary, textAlign: 'center' }}>Envoyée</Copy> : <Pressable testID={`note-request-${note.id}`} accessibilityRole="button" accessibilityLabel={`Demander le partage de la note de ${partnerName}`} accessibilityState={{ disabled: action.busy, busy: action.busy }} disabled={action.busy} onPress={() => { void action.run(note.id, (key) => requestShare(note.id, key)); }} style={[styles.request, expanded && styles.expandedRequest]}>
          {action.busy ? <ActivityIndicator color={colors.primary} /> : <Icon name="noteLock" slot={20} />}
          <Copy variant="caption" style={{ color: colors.primary }}>Demander</Copy>
        </Pressable>)}
      </View>}
    </View>
    <ErrorNotice error={pending ? null : action.error} />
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
