import { zodResolver } from '@hookform/resolvers/zod';
import { createNoteSchema, NOTE_CONTENT_MAX_LENGTH, type CreateNoteInput } from '@unsaid/contracts';
import { Redirect, router, useLocalSearchParams, usePreventRemove } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { ActivityIndicator, Alert, ScrollView, TextInput, View } from 'react-native';
import { z } from 'zod';
import { ApiFailure, isTemporaryFailure } from '@/api/client';
import { useAuth, useBootstrap } from '@/auth/provider';
import { Button, Copy, ErrorNotice, IconButton } from '@/components/unsaid/ui';
import { NoteFab, NotesFrame } from '@/features/notes/chrome';
import { noteDate } from '@/features/notes/data';
import { useNoteService } from '@/features/notes/queries';
import { useOutbox } from '@/features/outbox/provider';
import { useAction } from '@/features/onboarding/use-action';
import { fontFamily, useUnsaidTheme } from '@/theme';

export function NoteEditor({ coupleId, noteId, serverNow }: { coupleId: string; noteId?: string; serverNow: string }) {
  const { colors } = useUnsaidTheme();
  const service = useNoteService(coupleId);
  const outbox = useOutbox();
  const serviceRef = useRef(service);
  useEffect(() => { serviceRef.current = service; }, [service]);
  const action = useAction();
  const [loaded, setLoaded] = useState(!noteId);
  const [loadError, setLoadError] = useState<unknown>(null);
  const loadFailures = useRef(0);
  const [attempt, setAttempt] = useState(0);
  const [original, setOriginal] = useState('');
  const [expectedVersion, setExpectedVersion] = useState<number>();
  const [createdAt, setCreatedAt] = useState(serverNow);
  const [finished, setFinished] = useState(false);
  const [frozen, setFrozen] = useState<string | null>(null);
  const form = useForm<CreateNoteInput>({ resolver: zodResolver(createNoteSchema), defaultValues: { content: '' }, mode: 'onChange' });
  const { reset } = form;
  const content = useWatch({ control: form.control, name: 'content' });
  const uncertain = !!noteId && isTemporaryFailure(action.error);
  const unavailable = action.error instanceof ApiFailure && ['NOTE_UNAVAILABLE', 'NOTE_NOT_EDITABLE', 'NOTE_ACTION_FORBIDDEN'].includes(action.error.code);
  const conflict = action.error instanceof ApiFailure && action.error.code === 'NOTE_VERSION_CONFLICT';
  const dirty = content !== original;
  const disablePrevention = usePreventRemove(service.allowed && !finished && (dirty || uncertain), ({ repeat }) => {
    if (action.busy) { Alert.alert('Enregistrement en cours', 'Patiente un instant avant de quitter cette note.'); return; }
    Alert.alert(uncertain ? 'Revenir à tes notes ?' : 'Abandonner les modifications ?', uncertain ? 'Le dernier envoi a peut-être été enregistré. Tu pourras le vérifier dans votre espace.' : 'Ce que tu viens d’écrire ne sera pas conservé.', [
      { text: 'Continuer à écrire', style: 'cancel' },
      { text: uncertain ? 'Revenir aux notes' : 'Abandonner', style: 'destructive', onPress: () => { setFinished(true); reset({ content: '' }); repeat(); } },
    ]);
  });
  const leave = () => { if (router.canGoBack()) router.back(); else router.replace('/space'); };
  useEffect(() => {
    if (!noteId || !outbox.online || loaded) return;
    let active = true;
    void serviceRef.current.read(noteId).then((result) => {
      if (!active || !serviceRef.current.isCurrent()) return;
      loadFailures.current = 0;
      setOriginal(result.note.content); setExpectedVersion(result.note.version); setCreatedAt(result.note.createdAt);
      setFrozen(result.note.visibility === 'PRIVATE' ? null : result.note.visibility === 'SCHEDULED' && result.note.revealAt ? `Partage programmé le ${noteDate(result.note.revealAt, true)}. Le texte et le moment sont définitifs.` : 'Cette note a été partagée et ne peut plus être modifiée.');
      reset({ content: result.note.content }); setLoaded(true);
    }).catch((error: unknown) => { if (active && serviceRef.current.isCurrent()) setLoadError(error); });
    return () => { active = false; };
  }, [noteId, attempt, reset, outbox.online, loaded]);
  useEffect(() => {
    if (!noteId || loaded || !outbox.online || !isTemporaryFailure(loadError)) return;
    // A single failed GET may not change the reachability probe. Retry reads
    // quietly with a bounded delay; never replay an edit or replace a draft.
    const backoff = Math.min(60_000, 5_000 * 2 ** Math.min(loadFailures.current++, 4));
    const deadline = loadError instanceof ApiFailure && loadError.retryAt ? Date.parse(loadError.retryAt) : 0;
    const reference = loadError instanceof ApiFailure && loadError.serverNow ? Date.parse(loadError.serverNow) : Date.now();
    const delay = Math.max(backoff, Number.isFinite(deadline - reference) ? deadline - reference : 0);
    const timer = setTimeout(() => {
      if (!serviceRef.current.isCurrent()) return;
      setLoadError(null); setAttempt((value) => value + 1);
    }, delay);
    return () => clearTimeout(timer);
  }, [noteId, loaded, outbox.online, loadError]);
  const reload = () => Alert.alert('Recharger cette note ?', 'Tes modifications non enregistrées seront abandonnées.', [
    { text: 'Conserver mon texte', style: 'cancel' },
    { text: 'Recharger', style: 'destructive', onPress: () => { action.clearError(); setLoadError(null); setLoaded(false); setAttempt((value) => value + 1); } },
  ]);
  const submit = form.handleSubmit(({ content: text }) => {
    if (!service.isCurrent() || frozen || (!!noteId && !outbox.online)) return;
    void action.run(JSON.stringify([coupleId, noteId, expectedVersion, text]), async (key) => {
      if (noteId) await service.save(noteId, text, expectedVersion, key);
      else await outbox.enqueueNote(text, key);
    }, () => {
      if (!service.isCurrent()) return;
      setFinished(true); reset({ content: '' }); disablePrevention(); leave();
    });
  });
  const showSave = loaded && content.trim().length > 0 && !frozen && !unavailable && !conflict;
  return <NotesFrame editor>
    <View style={{ height: 64, paddingHorizontal: 24, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}><IconButton name="back" label="Retour" onPress={leave} /><Copy variant="small" muted>{noteId ? 'Ta note' : 'Nouvelle note'}</Copy></View>
    {!loaded ? <View style={{ flex: 1, padding: 24, gap: 20 }}>{!outbox.online || isTemporaryFailure(loadError) ? <Copy variant="small" muted>Cette note est disponible en ligne.</Copy> : loadError ? <><ErrorNotice error={loadError} /><Button label="Réessayer" onPress={() => { setLoadError(null); setAttempt((value) => value + 1); }} /></> : <ActivityIndicator color={colors.primary} accessibilityLabel="Chargement de la note" />}</View> : <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" style={{ marginBottom: showSave ? 112 : 0 }} contentContainerStyle={{ flexGrow: 1, paddingTop: 24, paddingHorizontal: 24, paddingBottom: 24, gap: 20 }}>
      <Copy variant="caption" muted>{noteDate(createdAt, true)}</Copy>
      {frozen && <Copy variant="small" muted>{frozen}</Copy>}
      <Controller control={form.control} name="content" render={({ field: { value, onChange, onBlur } }) => <TextInput accessibilityLabel="Texte de ta note" multiline value={value} onChangeText={onChange} onBlur={onBlur} editable={!frozen && !action.busy && !uncertain && !unavailable} maxLength={NOTE_CONTENT_MAX_LENGTH} placeholder="Écris ce qui te vient…" placeholderTextColor={colors.muted} selectionColor={colors.primary} textAlignVertical="top" scrollEnabled={false} style={{ fontFamily: fontFamily.regular, fontSize: value ? 19 : 22, lineHeight: value ? 31 : 34, color: colors.text, padding: 0, minHeight: 160 }} /> } />
      {content.length >= NOTE_CONTENT_MAX_LENGTH && <Copy variant="small" muted>La limite de 10 000 caractères est atteinte.</Copy>}
      {form.formState.errors.content && content.trim().length > 0 && <Copy variant="small" accessibilityRole="alert" style={{ color: colors.error }}>Ce texte contient un caractère non pris en charge.</Copy>}
      <ErrorNotice error={isTemporaryFailure(action.error) ? null : action.error} />
      {noteId && !outbox.online && <Copy variant="small" muted>Modification disponible en ligne.</Copy>}
      {conflict && <Button label="Recharger la note" secondary onPress={reload} />}
    </ScrollView>}
    {showSave && <NoteFab label={noteId ? 'Enregistrer les modifications' : 'Déposer la note'} icon="noteCheck" busy={action.busy} disabled={!form.formState.isValid || (!dirty && !uncertain) || (!!noteId && !outbox.online)} onPress={() => { void submit(); }} />}
  </NotesFrame>;
}

export default function NoteRoute() {
  const params = useLocalSearchParams<{ coupleId?: string; noteId?: string }>();
  const bootstrap = useBootstrap();
  const { snapshot } = useAuth();
  const coupleId = params.coupleId;
  if (typeof coupleId !== 'string' || !z.uuid().safeParse(coupleId).success || bootstrap.data?.gate !== 'READY' || bootstrap.data.couple?.id !== coupleId) return <Redirect href="/space" />;
  if (params.noteId !== undefined && (typeof params.noteId !== 'string' || !z.uuid().safeParse(params.noteId).success)) return <Redirect href="/space" />;
  return <NoteEditor key={`${snapshot.generation}:${coupleId}:${params.noteId ?? 'new'}`} coupleId={coupleId} noteId={params.noteId} serverNow={bootstrap.data.serverNow} />;
}
