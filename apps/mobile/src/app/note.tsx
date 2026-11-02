import { zodResolver } from '@hookform/resolvers/zod';
import { createNoteSchema, NOTE_CONTENT_MAX_LENGTH, type CreateNoteInput } from '@unsaid/contracts';
import { Redirect, router, useLocalSearchParams, usePreventRemove } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { ActivityIndicator, Alert, ScrollView, TextInput, View } from 'react-native';
import { z } from 'zod';
import { ApiFailure } from '@/api/client';
import { useAuth, useBootstrap } from '@/auth/provider';
import { Button, Copy, ErrorNotice, IconButton } from '@/components/unsaid/ui';
import { NoteFab, NotesFrame } from '@/features/notes/chrome';
import { noteDate } from '@/features/notes/data';
import { useNoteService } from '@/features/notes/queries';
import { useAction } from '@/features/onboarding/use-action';
import { fontFamily, useUnsaidTheme } from '@/theme';

export function NoteEditor({ coupleId, noteId, serverNow }: { coupleId: string; noteId?: string; serverNow: string }) {
  const { colors } = useUnsaidTheme();
  const service = useNoteService(coupleId);
  const serviceRef = useRef(service); serviceRef.current = service;
  const action = useAction();
  const [loaded, setLoaded] = useState(!noteId);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const [original, setOriginal] = useState('');
  const [expectedVersion, setExpectedVersion] = useState<number>();
  const [createdAt, setCreatedAt] = useState(serverNow);
  const [finished, setFinished] = useState(false);
  const form = useForm<CreateNoteInput>({ resolver: zodResolver(createNoteSchema), defaultValues: { content: '' }, mode: 'onChange' });
  const { reset } = form;
  const content = form.watch('content');
  const uncertain = action.error instanceof ApiFailure && (action.error.status === 0 || action.error.status >= 500);
  const unavailable = action.error instanceof ApiFailure && ['NOTE_UNAVAILABLE', 'NOTE_NOT_EDITABLE', 'NOTE_ACTION_FORBIDDEN'].includes(action.error.code);
  const conflict = action.error instanceof ApiFailure && action.error.code === 'NOTE_VERSION_CONFLICT';
  const dirty = content !== original;
  const disablePrevention = usePreventRemove(service.current && !finished && (dirty || uncertain), ({ repeat }) => {
    if (action.busy) { Alert.alert('Enregistrement en cours', 'Patiente un instant avant de quitter cette note.'); return; }
    Alert.alert(uncertain ? 'Revenir à tes notes ?' : 'Abandonner les modifications ?', uncertain ? 'Le dernier envoi a peut-être été enregistré. Tu pourras le vérifier dans votre espace.' : 'Ce que tu viens d’écrire ne sera pas conservé.', [
      { text: 'Continuer à écrire', style: 'cancel' },
      { text: uncertain ? 'Revenir aux notes' : 'Abandonner', style: 'destructive', onPress: () => { setFinished(true); reset({ content: '' }); repeat(); } },
    ]);
  });
  const leave = () => { if (router.canGoBack()) router.back(); else router.replace('/space'); };
  useEffect(() => {
    if (!noteId) return;
    let active = true;
    setLoadError(null); setLoaded(false);
    void serviceRef.current.read(noteId).then((result) => {
      if (!active || !serviceRef.current.isCurrent()) return;
      setOriginal(result.note.content); setExpectedVersion(result.note.version); setCreatedAt(result.note.createdAt);
      reset({ content: result.note.content }); setLoaded(true);
    }).catch((error: unknown) => { if (active && serviceRef.current.isCurrent()) setLoadError(error); });
    return () => { active = false; };
  }, [noteId, attempt, reset]);
  const reload = () => Alert.alert('Recharger cette note ?', 'Tes modifications non enregistrées seront abandonnées.', [
    { text: 'Conserver mon texte', style: 'cancel' },
    { text: 'Recharger', style: 'destructive', onPress: () => { action.clearError(); setAttempt((value) => value + 1); } },
  ]);
  const submit = form.handleSubmit(({ content: text }) => {
    void action.run(JSON.stringify([coupleId, noteId, expectedVersion, text]), (key) => service.save(noteId, text, expectedVersion, key), () => {
      if (!service.isCurrent()) return;
      setFinished(true); reset({ content: '' }); disablePrevention(); leave();
    });
  });
  const showSave = loaded && content.trim().length > 0 && !unavailable && !conflict;
  return <NotesFrame editor>
    <View style={{ height: 64, paddingHorizontal: 24, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}><IconButton name="back" label="Retour" onPress={leave} /><Copy variant="small" muted>{noteId ? 'Ta note' : 'Nouvelle note'}</Copy></View>
    {!loaded ? <View style={{ flex: 1, padding: 24, gap: 20 }}>{loadError ? <><ErrorNotice error={loadError} /><Button label="Réessayer" onPress={() => setAttempt((value) => value + 1)} /></> : <ActivityIndicator color={colors.primary} accessibilityLabel="Chargement de la note" />}</View> : <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" style={{ marginBottom: showSave ? 112 : 0 }} contentContainerStyle={{ flexGrow: 1, paddingTop: 24, paddingHorizontal: 24, paddingBottom: 24, gap: 20 }}>
      <Copy variant="caption" muted>{noteDate(createdAt, true)}</Copy>
      <Controller control={form.control} name="content" render={({ field: { value, onChange, onBlur } }) => <TextInput accessibilityLabel="Texte de ta note" multiline value={value} onChangeText={onChange} onBlur={onBlur} editable={!action.busy && !uncertain && !unavailable} maxLength={NOTE_CONTENT_MAX_LENGTH} placeholder="Écris ce qui te vient…" placeholderTextColor={colors.muted} selectionColor={colors.primary} textAlignVertical="top" scrollEnabled={false} style={{ fontFamily: fontFamily.regular, fontSize: value ? 19 : 22, lineHeight: value ? 31 : 34, color: colors.text, padding: 0, minHeight: 160 }} /> } />
      {content.length >= NOTE_CONTENT_MAX_LENGTH && <Copy variant="small" muted>La limite de 10 000 caractères est atteinte.</Copy>}
      {form.formState.errors.content && content.trim().length > 0 && <Copy variant="small" accessibilityRole="alert" style={{ color: colors.error }}>Ce texte contient un caractère non pris en charge.</Copy>}
      <ErrorNotice error={action.error} />
      {uncertain && <Copy variant="small" muted>Réessaie le même envoi pour vérifier son enregistrement sans créer de doublon.</Copy>}
      {conflict && <Button label="Recharger la note" secondary onPress={reload} />}
    </ScrollView>}
    {showSave && <NoteFab label={uncertain ? 'Réessayer l’enregistrement' : noteId ? 'Enregistrer les modifications' : 'Déposer la note'} icon="noteCheck" busy={action.busy} disabled={!form.formState.isValid || (!dirty && !uncertain)} onPress={() => { void submit(); }} />}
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
