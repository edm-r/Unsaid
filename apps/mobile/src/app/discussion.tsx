import { Redirect, router, useIsFocused, useLocalSearchParams, usePreventRemove } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, FlatList, View, useWindowDimensions } from 'react-native';
import { z } from 'zod';
import { ApiFailure, isTemporaryFailure } from '@/api/client';
import { useAuth, useBootstrap } from '@/auth/provider';
import { Button, Copy, ErrorNotice, IconButton } from '@/components/unsaid/ui';
import { MessageComposer } from '@/features/discussions/composer';
import { useDiscussionClosure } from '@/features/discussions/closure';
import { ClosureAction, ClosurePending, ClosureSheet } from '@/features/discussions/closure-sheet';
import { messageKey, pendingWithoutAcknowledged } from '@/features/discussions/data';
import { MessageBubble } from '@/features/discussions/message-bubble';
import { MicrophoneSheet } from '@/features/discussions/microphone-sheet';
import { useVoicePlayer } from '@/features/discussions/player';
import { useMessages } from '@/features/discussions/queries';
import { createVoiceCapture } from '@/features/discussions/voice-capture';
import { useProtection } from '@/features/protection/provider';
import { getVoicePermissionAsync, requestVoicePermissionAsync, removeVoiceAsync } from '@/features/discussions/voice-native';
import type { DurableVoice, VoiceCaptureController, VoiceCaptureState, VoiceErrorCode } from '@/features/discussions/voice-types';
import { NotesFrame } from '@/features/notes/chrome';
import { useDiscussionDateLabel } from '@/features/notes/discussion-date';
import { useDiscussion, useNoteScope } from '@/features/notes/queries';
import { useOutbox } from '@/features/outbox/provider';
import { initialOf } from '@/features/onboarding/identity';
import { useUnsaidTheme } from '@/theme';

function DayLabel({ date }: { date: string }) {
  const label = useDiscussionDateLabel(date);
  return <Copy variant="caption" muted style={{ textAlign: 'center' }}>{label}</Copy>;
}
const captureIdle: VoiceCaptureState = { phase: 'idle', durationMs: 0, metering: 0 };
function voiceError(code: VoiceErrorCode) {
  if (code === 'VOICE_EMPTY_RECORDING') return 'Ce vocal est vide. Maintiens le microphone pour enregistrer.';
  if (code === 'VOICE_LOCAL_STORAGE_FAILED') return 'Le vocal n’a pas pu être enregistré sur cet appareil. Libère de l’espace avant de recommencer.';
  if (code === 'VOICE_CAPTURE_INTERRUPTED') return 'L’enregistrement a été interrompu. Aucun vocal n’a été envoyé.';
  if (code === 'VOICE_ACCESS_REVOKED' || code === 'VOICE_INVALID_SCOPE') return 'Cette discussion n’est plus accessible.';
  return 'Le microphone est indisponible. Tu peux continuer à écrire.';
}
export function Discussion({ coupleId, discussionId, partnerName }: { coupleId: string; discussionId: string; partnerName: string }) {
  const query = useDiscussion(coupleId, discussionId);
  const scope = useNoteScope(coupleId);
  const { snapshot, outbox } = useAuth();
  const { canInteract, subscribeLocked } = useProtection();
  const queue = useOutbox();
  const focused = useIsFocused();
  const { colors } = useUnsaidTheme();
  const { fontScale } = useWindowDimensions();
  const avatarSize = 36 * Math.max(1, Math.min(fontScale, 1.5));
  const leave = () => { if (router.canGoBack()) router.back(); else router.replace('/space'); };
  const unavailable = !outbox.allowsDiscussion(discussionId) || query.error instanceof ApiFailure && ['DISCUSSION_UNAVAILABLE', 'COUPLE_ACCESS_REVOKED', 'COUPLE_NOT_READY', 'SESSION_REVOKED'].includes(query.error.code);
  const discussion = unavailable ? undefined : query.data?.discussion;
  const history = useMessages(coupleId, discussionId, !!discussion);
  const closure = useDiscussionClosure(coupleId, discussionId, !!discussion);
  const player = useVoicePlayer(coupleId, discussionId);
  const stopPlayer = useRef(player.stop);
  useLayoutEffect(() => { stopPlayer.current = player.stop; });
  const [showClosure, setShowClosure] = useState(false);
  const closed = outbox.discussionWasClosed(discussionId);
  const checkingClosure = outbox.checkingDiscussionClosure(discussionId);
  const closureState = closure.data?.closure;
  const closedNavigation = useRef(false);
  const [draft, setDraft] = useState('');
  const draftRevision = useRef(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [capture, setCapture] = useState(captureIdle);
  const [permission, setPermission] = useState<{ permanent: boolean } | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [retainedVoice, setRetainedVoice] = useState(false);
  const retainedVoiceRef = useRef<{ operationId: string; discussionId: string } | null>(null);
  const captureRef = useRef<VoiceCaptureController | null>(null);
  const held = useRef(false);
  const gesture = useRef(0);
  const alive = useRef(true);
  const savingRef = useRef(false);
  const textOperation = useRef<{ content: string; operationId: string } | null>(null);
  const nearBottom = useRef(true);
  const userScrolling = useRef(false);
  const list = useRef<FlatList>(null);
  const listSize = useRef({ content: 0, viewport: 0 });
  const scrollFrame = useRef<number | null>(null);
  const scrollToLatest = useCallback(() => {
    if (!nearBottom.current) return;
    if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current);
    scrollFrame.current = requestAnimationFrame(() => {
      scrollFrame.current = null;
      const { content, viewport } = listSize.current;
      if (!nearBottom.current || !content || !viewport) return;
      // scrollToEnd estimates unmeasured rows. Actual content/viewport sizes
      // also include the padding and composer/keyboard layout changes.
      list.current?.scrollToOffset({ offset: Math.max(0, content - viewport), animated: false });
    });
  }, []);
  useEffect(() => () => { if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current); }, []);
  const latest = useRef({ scope, snapshot, discussion, queue });
  useLayoutEffect(() => { latest.current = { scope, snapshot, discussion, queue }; });
  const active = () => alive.current && latest.current.scope.isCurrent() && !!latest.current.discussion && outbox.allowsDiscussion(discussionId);
  const canSend = () => active() && canInteract() && latest.current.queue.ready && retainedVoiceRef.current === null;
  const resolveRetained = async (operationId: string, recovered = false) => {
    if (!active() || retainedVoiceRef.current?.operationId !== operationId) return;
    const state = await outbox.operationState(operationId).catch(() => null);
    if (!active() || retainedVoiceRef.current?.operationId !== operationId) return;
    if (state === null) return;
    if (state || recovered && outbox.snapshot().ready) {
      retainedVoiceRef.current = null; setRetainedVoice(false);
      setError(state === 'PENDING' || state === 'SENDING' || state === 'ACKNOWLEDGED' ? null : state === 'FAILED'
        ? 'Ce vocal ne peut plus être envoyé.' : voiceError('VOICE_LOCAL_STORAGE_FAILED'));
    }
  };
  const recoverVoice = async (operationId: string) => {
    if (!active()) return;
    retainedVoiceRef.current = { operationId, discussionId };
    setRetainedVoice(true); setError('Ton vocal est conservé sur cet appareil. Libère de l’espace ; son envoi reprendra automatiquement.');
    await outbox.scopeChanged().catch(() => undefined);
    await resolveRetained(operationId, true);
  };
  const saveVoice = async (voice: DurableVoice) => {
    if (!active() || voice.accountId !== latest.current.snapshot.accountId || voice.coupleId !== coupleId || voice.discussionId !== discussionId) throw new Error('VOICE_ACCESS_REVOKED');
    try {
      await outbox.enqueueVoice(discussionId, voice, voice.operationId);
      if (active()) { nearBottom.current = true; scrollToLatest(); }
    }
    catch {
      // Navigation can finish while SQLite commits. The next scoped recovery
      // owns this explicit send; an inactive screen must never discard it.
      if (!active()) return;
      if (active()) {
        let state: Awaited<ReturnType<typeof outbox.operationState>>;
        try { state = await outbox.operationState(voice.operationId); }
        catch { await recoverVoice(voice.operationId); return; }
        if (!active()) return;
        if (state === 'PENDING' || state === 'SENDING' || state === 'ACKNOWLEDGED') {
          // A lost SQLite COMMIT response is not evidence that the send failed.
          // Keep its only encrypted file and reconcile the original operation.
          nearBottom.current = true; scrollToLatest(); await outbox.scopeChanged(); return;
        }
      }
      // A definite SQL failure must not later resend a vocal the UI told the
      // user to record again. Native removal installs a durable token tombstone.
      try { await removeVoiceAsync(voice, voice.token); }
      catch {
        // If even removal cannot be confirmed, retain the explicit send intent
        // and block later sends until scoped recovery preserves their order.
        if (active()) void recoverVoice(voice.operationId);
        return;
      }
      if (active()) setError(voiceError('VOICE_LOCAL_STORAGE_FAILED'));
      throw new Error('VOICE_LOCAL_STORAGE_FAILED');
    }
  };
  const handlers = useRef({ saveVoice, recoverVoice, resolveRetained });
  useLayoutEffect(() => { handlers.current = { saveVoice, recoverVoice, resolveRetained }; });
  const controller = () => captureRef.current ??= createVoiceCapture({
    onState: state => { if (alive.current) setCapture(state); },
    onCommitted: voice => handlers.current.saveVoice(voice),
    onError: (code, operationId) => {
      if (!active()) return;
      if (code === 'VOICE_DURABLE_RECOVERY_REQUIRED' && operationId) void handlers.current.recoverVoice(operationId);
      else setError(voiceError(code));
    },
  });
  const cancel = async () => { held.current = false; gesture.current++; await captureRef.current?.cancel(); };
  useEffect(() => {
    if (!unavailable) return;
    held.current = false; gesture.current++;
    void captureRef.current?.cancel().catch(() => undefined);
    void stopPlayer.current();
    if (!closed) return;
    textOperation.current = null; retainedVoiceRef.current = null;
    // A retained background thread must not replace the screen above it.
    if (!focused || closedNavigation.current) return;
    closedNavigation.current = true;
    // Closure bypasses draft-abandonment prompts and has no final user alert.
    router.replace('/space');
  }, [closed, focused, unavailable]);
  const openClosure = () => { closure.clearConfirmationError(); setShowClosure(true); };
  const confirmClosure = async () => {
    try { await closure.confirm(); if (alive.current && scope.isCurrent()) setShowClosure(false); }
    catch { /* The sheet retains the actual scoped error and original operation UUID. */ }
  };
  const pressIn = async () => {
    if (!canSend() || savingRef.current || draft.length || capture.phase !== 'idle') return;
    held.current = true; const currentGesture = ++gesture.current; setError(null);
    try {
      await player.stop();
      const permission = await getVoicePermissionAsync();
      if (!canSend() || !held.current || gesture.current !== currentGesture) return;
      if (permission.status !== 'granted') { held.current = false; setPermission({ permanent: !permission.canAskAgain }); return; }
      await controller().pressIn({ accountId: latest.current.snapshot.accountId!, coupleId, discussionId });
    } catch { if (active()) setError(voiceError('VOICE_CAPTURE_UNAVAILABLE')); }
  };
  const release = async () => { held.current = false; gesture.current++; if (!canInteract()) { await captureRef.current?.cancel(); return; } await captureRef.current?.release(); };
  const sendText = async () => {
    if (!canSend() || savingRef.current || !draft.trim()) return;
    savingRef.current = true; setSaving(true); setError(null);
    const content = draft;
    const sentRevision = draftRevision.current;
    if (textOperation.current?.content !== content) textOperation.current = { content, operationId: randomUUID() };
    try {
      await outbox.enqueueText(discussionId, content, textOperation.current.operationId);
      if (active()) {
        textOperation.current = null; setDraft(current => draftRevision.current === sentRevision && current === content ? '' : current); nearBottom.current = true;
        // The outbox may have published the pending row or ACK before this
        // promise resolves, with no further row-count change to trigger a scroll.
        scrollToLatest();
      }
    } catch {
      if (active()) setError('L’enregistrement de ton message n’a pas pu être confirmé sur cet appareil. Libère de l’espace ou réessaie. Ton texte est encore ici.');
    } finally { savingRef.current = false; if (alive.current) setSaving(false); }
  };
  usePreventRemove(scope.allowed && !unavailable && !leaving && (!!draft || capture.phase !== 'idle'), ({ repeat }) => {
    if (savingRef.current || capture.phase === 'committing') { Alert.alert('Enregistrement en cours', 'Patiente un instant avant de quitter la discussion.'); return; }
    Alert.alert('Abandonner ce message ?', 'Ce qui n’a pas été envoyé ne sera pas conservé.', [
      { text: 'Continuer', style: 'cancel' },
      { text: 'Abandonner', style: 'destructive', onPress: () => { void cancel().then(() => { if (alive.current) { setDraft(''); setLeaving(true); repeat(); } }); } },
    ]);
  });
  useEffect(() => {
    alive.current = true;
    const app = AppState.addEventListener('change', state => { if (state !== 'active') void cancel(); });
    const locked = subscribeLocked(() => { void cancel(); });
    const captures = captureRef;
    return () => { alive.current = false; held.current = false; app.remove(); locked(); void captures.current?.dispose(); };
    // A route instance owns its memory-only draft and capture controller.
  }, [coupleId, discussionId, subscribeLocked]);
  useEffect(() => outbox.subscribe(() => {
    const voice = retainedVoiceRef.current;
    if (alive.current && voice && outbox.snapshot().pendingMessages.some(message => message.operationId === voice.operationId && message.discussionId === voice.discussionId)) {
      retainedVoiceRef.current = null; setRetainedVoice(false); setError(null);
    } else if (alive.current && voice && outbox.snapshot().ready) void handlers.current.resolveRetained(voice.operationId);
  }), [outbox]);
  const pending = pendingWithoutAcknowledged(queue.pendingMessages, history.data, discussionId);
  const rows = [...(history.data?.items ?? []).map(message => ({ key: messageKey(message), pending: false as const, message })),
    ...pending.map(message => ({ key: `operation:${message.operationId}`, pending: true as const, message }))];
  const rowCount = rows.length;
  useEffect(() => {
    if (discussion) scrollToLatest();
  }, [rowCount, discussion, scrollToLatest]);
  return <NotesFrame>
    <View style={{ minHeight: Math.max(64, avatarSize + 16), paddingHorizontal: 24, gap: 12, flexDirection: 'row', alignItems: 'center' }}>
      <IconButton name="back" label="Retour" onPress={leave} />
      <View style={{ width: avatarSize, height: avatarSize, borderRadius: avatarSize / 2, backgroundColor: colors.blush, alignItems: 'center', justifyContent: 'center' }}><Copy variant="h3" maxFontSizeMultiplier={1.5} style={{ color: colors.primary }}>{initialOf(partnerName)}</Copy></View>
      <View style={{ flex: 1, gap: 2 }}><Copy variant="h3">{partnerName}</Copy><Copy variant="caption" muted>Texte et vocaux</Copy></View>
      <ClosureAction disabled={!discussion || !queue.online || closureState?.state === 'PENDING' || closed || saving || capture.phase !== 'idle' || retainedVoice} onPress={openClosure} />
    </View>
    {discussion && <ClosurePending state={closureState} disabled={saving || capture.phase !== 'idle' || retainedVoice} onReview={openClosure} />}
    {discussion ? <FlatList ref={list} testID="discussion-content" data={rows} keyExtractor={row => row.key} style={{ flex: 1 }}
      keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ paddingHorizontal: 24, paddingTop: 12, paddingBottom: 24 }}
      onScrollBeginDrag={() => { userScrolling.current = true; nearBottom.current = false; }}
      onScrollEndDrag={() => { userScrolling.current = false; }}
      onMomentumScrollBegin={() => { userScrolling.current = true; }}
      onMomentumScrollEnd={() => { userScrolling.current = false; }}
      onScroll={({ nativeEvent }) => {
        const atBottom = nativeEvent.contentOffset.y + nativeEvent.layoutMeasurement.height >= nativeEvent.contentSize.height - 80;
        // A passive resize/content event has an old offset; it is not an
        // instruction to stop following the message the user just sent.
        if (userScrolling.current || atBottom) nearBottom.current = atBottom;
      }} scrollEventThrottle={100}
      onLayout={({ nativeEvent }) => { listSize.current.viewport = nativeEvent.layout.height; scrollToLatest(); }}
      onContentSizeChange={(_width, height) => { listSize.current.content = height; scrollToLatest(); }}
      maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
      ListHeaderComponent={<View style={{ gap: 20, marginBottom: 20 }}>
        <DayLabel date={discussion.openedAt} />
        <MessageBubble id="origin-note" originNote kind="TEXT" content={discussion.note.content} own={discussion.note.ownership === 'AUTHOR'} partnerName={partnerName} createdAt={discussion.openedAt} />
        {history.data?.nextBefore && <Button label="Voir les messages précédents" secondary busy={history.loadingOlder} onPress={() => { nearBottom.current = false; void history.loadOlder(); }} />}
        {history.isPending && queue.online && <ActivityIndicator color={colors.primary} accessibilityLabel="Chargement des messages" />}
        <ErrorNotice error={history.olderError ?? (isTemporaryFailure(history.error) ? null : history.error)} />
      </View>}
      ItemSeparatorComponent={() => <View style={{ height: 20 }} />}
      renderItem={({ item, index }) => {
        const message = item.message;
        const id = item.pending ? item.message.operationId : item.message.id;
        const previousDate = index ? rows[index - 1].message.createdAt : discussion.openedAt;
        const dateChanged = new Date(message.createdAt).toDateString() !== new Date(previousDate).toDateString();
        const common = { id, own: item.pending || 'ownership' in message && message.ownership === 'AUTHOR', partnerName, createdAt: message.createdAt, pending: item.pending };
        const source = message.kind === 'VOICE' ? 'token' in message.voice ? { type: 'local' as const, token: message.voice.token }
          : { type: 'remote' as const, messageId: id, byteSize: message.voice.byteSize, sha256: message.voice.sha256, durationMs: message.voice.durationMs } : null;
        return <View>{dateChanged && <View style={{ marginBottom: 20 }}><DayLabel date={message.createdAt} /></View>}{message.kind === 'TEXT' ? <MessageBubble {...common} kind="TEXT" content={message.content} /> : source && <MessageBubble {...common} kind="VOICE" durationMs={message.voice.durationMs}
          playback={player.messageId === item.key ? player.state : null} onPlay={() => { void player.play(item.key, source); }} onStop={() => { void player.stop(); }} onSeek={position => { void player.seek(item.key, source, position); }} />}</View>;
      }}
    /> : <View style={{ flex: 1, padding: 24, gap: 20 }}>
      {query.isPending && !unavailable ? <ActivityIndicator color={colors.primary} accessibilityLabel="Ouverture de la discussion" /> : null}
      {query.error && !checkingClosure && !closed && (isTemporaryFailure(query.error) ? !discussion && <Copy variant="small" muted>Cette discussion est disponible en ligne.</Copy> : <><ErrorNotice error={query.error} /><Button label={unavailable ? 'Revenir aux notes' : 'Réessayer'} secondary onPress={unavailable ? leave : () => { void query.refetch(); }} busy={!unavailable && query.isFetching} /></>)}
      {checkingClosure && <ActivityIndicator color={colors.primary} accessibilityLabel="Vérification de la discussion" />}
      {checkingClosure && <Button label="Revenir aux notes" secondary onPress={leave} />}
      {unavailable && !query.error && !checkingClosure && !closed && <><Copy variant="small" muted>Cette discussion n’est plus accessible.</Copy><Button label="Revenir aux notes" secondary onPress={leave} /></>}
    </View>}
    {discussion && <MessageComposer text={draft} onChangeText={value => { draftRevision.current++; setDraft(value); setError(null); }} onSendText={() => { void sendText(); }}
      onVoicePressIn={() => { void pressIn(); }} onVoiceRelease={() => { void release(); }} onVoiceCancel={() => { void cancel(); }} capture={capture} disabled={!scope.allowed || !queue.ready || retainedVoice} saving={saving} error={error ?? player.error ?? queue.failure} />}
    <MicrophoneSheet visible={permission !== null} permanentDenial={permission?.permanent ?? false} onClose={() => setPermission(null)} onAuthorize={async () => { await requestVoicePermissionAsync(); }} />
    <ClosureSheet visible={showClosure && !unavailable && !(closureState?.state === 'PENDING' && closureState.ownConsent)} review={closureState?.state === 'PENDING' && !closureState.ownConsent} busy={closure.busy} online={queue.online} error={closure.confirmationError} onConfirm={() => { void confirmClosure(); }} onClose={() => setShowClosure(false)} />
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
