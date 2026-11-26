import { ProtectedModal } from '@/features/protection/protected-modal';
import { scheduleChoices } from '@unsaid/contracts';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator,  Platform, Pressable, ScrollView, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Copy, ErrorNotice, Icon } from '@/components/unsaid/ui';
import { palette, useUnsaidTheme } from '@/theme';
import { calendarDays, dateLabel, localMinute, monthLabel, monthOf, moveMonth, offsetLabel, resolveShareSchedule, type ShareSchedule } from './schedule-calendar';

export type ShareSheetProps = {
  visible: boolean;
  onClose: () => void;
  onShare: () => Promise<void>;
  onSchedule: (schedule: ShareSchedule) => Promise<void>;
  serverNow?: string;
  timeZone?: string;
};
type Step = 'choice' | 'calendar' | 'time' | 'confirmation';
const pad = (value: number) => String(value).padStart(2, '0');
function deviceTimeZone() { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return ''; } }

export function ShareSheet(props: ShareSheetProps) {
  // Unmount the memory-only selection on dismissal, without resetting it on polling.
  return props.visible ? <ShareSheetContent {...props} /> : null;
}
function ShareSheetContent({ onClose, onShare, onSchedule, serverNow, timeZone = deviceTimeZone() }: ShareSheetProps) {
  const { colors, scheme } = useUnsaidTheme();
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const [anchor] = useState(() => ({ server: Number.isFinite(Date.parse(serverNow ?? '')) ? Date.parse(serverNow!) : Date.now(), local: Date.now() }));
  const now = () => anchor.server + (Date.now() - anchor.local);
  const [clock, setClock] = useState(now);
  const [initial] = useState(() => {
    try { return localMinute(Math.ceil((now() + 3_600_000) / 60_000) * 60_000, timeZone); } catch { return null; }
  });
  const [step, setStep] = useState<Step>('choice');
  const [date, setDate] = useState(initial?.slice(0, 10) ?? '');
  const [time, setTime] = useState(initial?.slice(11) ?? '00:00');
  const [draftTime, setDraftTime] = useState(time);
  const [month, setMonth] = useState(() => monthOf(initial?.slice(0, 10) ?? '2000-01-01'));
  const [offset, setOffset] = useState<number | null>(null);
  const [confirmation, setConfirmation] = useState<ShareSchedule | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const busyRef = useRef(false);
  const alive = useRef(true);
  const statusBarFrame = useRef<number | null>(null);
  const statusBarStyle = useRef<'light' | 'dark'>(scheme === 'dark' ? 'light' : 'dark');
  const refreshStatusBar = useCallback(() => {
    if (Platform.OS !== 'ios' || !alive.current) return;
    if (statusBarFrame.current !== null) cancelAnimationFrame(statusBarFrame.current);
    const frame = requestAnimationFrame(() => {
      if (!alive.current || statusBarFrame.current !== frame) return;
      statusBarFrame.current = null;
      StatusBar.setStyle(statusBarStyle.current, false);
    });
    statusBarFrame.current = frame;
  }, []);
  useEffect(() => {
    alive.current = true;
    const timer = setInterval(() => setClock(now()), 1_000);
    return () => { alive.current = false; clearInterval(timer); };
    // The server clock is anchored on opening; polling never resets the selection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    statusBarStyle.current = scheme === 'dark' ? 'light' : 'dark';
    // UIKit can retain the pre-transition style while a Modal stays presented.
    // Reapply after the frame without remounting the panel or its selection.
    refreshStatusBar();
    return () => {
      if (statusBarFrame.current !== null) cancelAnimationFrame(statusBarFrame.current);
      statusBarFrame.current = null;
    };
  }, [refreshStatusBar, scheme]);
  const close = () => {
    if (busyRef.current) return;
    if (step === 'time') setStep('calendar'); else onClose();
  };
  const run = async (action: () => Promise<void>, done: () => void) => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError(undefined);
    try { await action(); if (alive.current) done(); }
    catch (failure) { if (alive.current) setError(failure); }
    finally { busyRef.current = false; if (alive.current) setBusy(false); }
  };
  const localDateTime = `${date}T${time}`;
  const choices = scheduleChoices(localDateTime, timeZone);
  const resolution = initial ? resolveShareSchedule(localDateTime, timeZone, offset, clock) : { schedule: null, error: 'Le fuseau horaire de cet appareil est indisponible. Vérifie les réglages de date et d’heure.' };
  let today = '';
  try { today = localMinute(clock, timeZone).slice(0, 10); } catch { /* fail closed below */ }
  const previous = moveMonth(month, -1);
  const previousDisabled = !today || previous.year < monthOf(today).year || (previous.year === monthOf(today).year && previous.month < monthOf(today).month);
  const selectDate = (value: string) => { setDate(value); setOffset(null); setError(undefined); };
  const submitSchedule = () => {
    const current = resolveShareSchedule(localDateTime, timeZone, offset, now());
    if (!current.schedule || !initial) { setClock(now()); return; }
    const schedule = current.schedule;
    void run(() => onSchedule(schedule), () => { setConfirmation(schedule); setStep('confirmation'); });
  };
  const title = { choice: 'Partager ta note', calendar: 'Choisir le moment', time: 'Choisir l’heure', confirmation: 'Le partage est programmé' }[step];
  const calendarRowHeight = Math.max(44, 25 * fontScale + 16);
  const timeRowHeight = Math.max(44, 25 * fontScale + 16);
  const changeTime = (part: 0 | 1, value: string) => { const parts = draftTime.split(':'); parts[part] = value; setDraftTime(parts.join(':')); };
  return <ProtectedModal visible transparent animationType="slide" onRequestClose={close} onShow={refreshStatusBar} statusBarTranslucent>
    <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: `${palette.ink}47` }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Fermer le partage" disabled={busy} onPress={close} style={{ flex: 1 }} />
      <View accessibilityViewIsModal style={{ maxHeight: '90%', backgroundColor: colors.surface, borderTopLeftRadius: 32, borderTopRightRadius: 32 }}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 24, paddingBottom: Math.max(24, insets.bottom), gap: 16 }}>
          <View style={{ height: 8, alignItems: 'center' }}><View style={{ width: 40, height: 4, borderRadius: 2, backgroundColor: colors.border }} /></View>
          <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
            <Copy variant="h2" accessibilityRole="header" style={{ flex: 1 }}>{title}</Copy>
            <Pressable accessibilityRole="button" accessibilityLabel="Fermer" accessibilityState={{ disabled: busy }} disabled={busy} onPress={close} style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: colors.soft, alignItems: 'center', justifyContent: 'center' }}><Icon name="close" darkTone="text" /></Pressable>
          </View>
          {step === 'choice' && <>
            <Copy variant="small" muted>Avec ton partenaire, quand tu le choisis.</Copy>
            <Pressable accessibilityRole="button" accessibilityLabel="Partager maintenant" accessibilityHint="Le chat s’ouvre pour vous deux." accessibilityState={{ disabled: busy, busy }} disabled={busy} onPress={() => { void run(onShare, onClose); }} style={{ flexDirection: 'row', gap: 12, alignItems: 'center', padding: 16, minHeight: 88, borderRadius: 20 }}>
              {busy ? <ActivityIndicator color={colors.primary} /> : <Icon name="shareSend" darkTone="text" slot={24} />}
              <View style={{ flex: 1, gap: 4 }}><Copy variant="h3">Partager maintenant</Copy><Copy variant="small" muted>Le chat s’ouvre pour vous deux.</Copy></View>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Programmer le partage" accessibilityHint="Choisis la date et l’heure." accessibilityState={{ disabled: busy }} disabled={busy} onPress={() => { setError(undefined); setStep('calendar'); }} style={{ flexDirection: 'row', gap: 12, alignItems: 'center', padding: 16, minHeight: 88, borderRadius: 20 }}>
              <Icon name="shareCalendar" darkTone="text" slot={24} /><View style={{ flex: 1, gap: 4 }}><Copy variant="h3">Programmer le partage</Copy><Copy variant="small" muted>Choisis la date et l’heure.</Copy></View>
            </Pressable>
          </>}
          {step === 'calendar' && <>
            {initial && <>
              <Copy variant="h3" style={{ color: colors.primary }}>{dateLabel(date)}</Copy>
              <View style={{ gap: 4 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <Pressable accessibilityRole="button" accessibilityLabel="Mois précédent" disabled={previousDisabled || busy} accessibilityState={{ disabled: previousDisabled || busy }} onPress={() => setMonth(previous)} style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center', opacity: previousDisabled ? 0.3 : 1 }}><Icon name="back" darkTone="text" /></Pressable>
                  <Copy variant="h3" style={{ flex: 1, textAlign: 'center' }}>{monthLabel(month)}</Copy>
                  <Pressable accessibilityRole="button" accessibilityLabel="Mois suivant" disabled={busy || (month.year === 9999 && month.month === 12)} onPress={() => setMonth(moveMonth(month, 1))} style={{ width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.soft }}><Icon name="shareNext" darkTone="text" /></Pressable>
                </View>
                <View style={{ flexDirection: 'row' }}>{['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((label, index) => <Copy key={index} variant="small" muted accessible={false} style={{ flex: 1, textAlign: 'center' }}>{label}</Copy>)}</View>
                <View>{Array.from({ length: 6 }, (_, row) => <View key={row} style={{ flexDirection: 'row' }}>{calendarDays(month).slice(row * 7, row * 7 + 7).map((day, column) => {
                  const disabled = !day || day < today || busy;
                  return <View key={column} style={{ flex: 1, minHeight: calendarRowHeight }}>{day && <Pressable accessibilityRole="button" accessibilityLabel={dateLabel(day)} accessibilityState={{ selected: day === date, disabled }} disabled={disabled} onPress={() => selectDate(day)} style={{ flex: 1, width: 44, maxWidth: '100%', alignSelf: 'center', justifyContent: 'center', alignItems: 'center', borderRadius: 12, backgroundColor: day === date ? colors.blush : 'transparent', opacity: day < today ? 0.3 : 1 }}><Copy>{Number(day.slice(-2))}</Copy></Pressable>}</View>;
                })}</View>)}</View>
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel={`Heure, ${time}`} accessibilityHint="Choisir les heures et les minutes" disabled={busy} onPress={() => { setDraftTime(time); setStep('time'); }} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, alignItems: 'center', minHeight: 56, padding: 12, borderRadius: 20, backgroundColor: colors.soft }}>
                <Icon name="shareClock" darkTone="primary" /><Copy variant="small" muted style={{ flex: 1 }}>Heure</Copy><Copy variant="h3">{time}</Copy><Icon name="shareTimeNext" darkTone="muted" slot={18} />
              </Pressable>
              {choices.length > 1 && <View style={{ gap: 8 }}><Copy variant="small">Cette heure a lieu deux fois dans {timeZone}. Choisis le passage souhaité.</Copy>{choices.map((choice, index) => <Pressable key={choice.offsetMinutes} accessibilityRole="radio" accessibilityLabel={`${index === 0 ? 'Premier' : 'Deuxième'} passage, ${offsetLabel(choice.offsetMinutes)}`} accessibilityState={{ checked: offset === choice.offsetMinutes, disabled: busy }} disabled={busy} onPress={() => { setOffset(choice.offsetMinutes); setError(undefined); }} style={{ padding: 12, minHeight: 48, borderRadius: 12, backgroundColor: offset === choice.offsetMinutes ? colors.blush : colors.soft }}><Copy variant="small">{index === 0 ? 'Premier' : 'Deuxième'} passage · {offsetLabel(choice.offsetMinutes)}</Copy></Pressable>)}</View>}
            </>}
            {resolution.error && <Copy variant="small" accessibilityRole="alert" style={{ color: colors.error }}>{resolution.error}</Copy>}
            <Copy variant="caption" muted>La programmation est définitive et ne peut pas être annulée.</Copy>
            <ErrorNotice error={error} />
            <Button label="Programmer le partage" disabled={!resolution.schedule} busy={busy} onPress={submitSchedule} />
          </>}
          {step === 'time' && <>
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', minHeight: 64 }}>
              <View style={{ width: 88, flexShrink: 1 }}><Copy testID="share-time-preview-hour" style={{ fontSize: 38, lineHeight: 48, letterSpacing: -0.8, color: colors.primary, textAlign: 'center' }} variant="h2">{draftTime.split(':')[0]}</Copy></View>
              <View style={{ width: 24 }}><Copy variant="h2" muted style={{ fontSize: 38, lineHeight: 48, textAlign: 'center' }}>:</Copy></View>
              <View style={{ width: 88, flexShrink: 1 }}><Copy testID="share-time-preview-minute" variant="h2" style={{ fontSize: 38, lineHeight: 48, letterSpacing: -0.8, color: colors.primary, textAlign: 'center' }}>{draftTime.split(':')[1]}</Copy></View>
            </View>
            <Copy variant="small" muted>Fais défiler, puis touche la valeur souhaitée.</Copy>
            <View style={{ flexDirection: 'row', gap: 12 }}>{(['Heures', 'Minutes'] as const).map((label, part) => <View key={label} style={{ flex: 1, gap: 8 }}>
              <Copy variant="label" muted style={{ textAlign: 'center' }}>{label}</Copy>
              <ScrollView nestedScrollEnabled contentOffset={{ x: 0, y: Math.max(0, Number(time.split(':')[part]) - 2) * timeRowHeight }} style={{ height: 220, borderRadius: 20, backgroundColor: colors.soft }} accessibilityLabel={label}>
                {Array.from({ length: part === 0 ? 24 : 60 }, (_, value) => <Pressable key={value} accessibilityRole="radio" accessibilityLabel={`${pad(value)} ${part === 0 ? 'heures' : 'minutes'}`} accessibilityState={{ checked: draftTime.split(':')[part] === pad(value) }} onPress={() => changeTime(part as 0 | 1, pad(value))} style={{ minHeight: timeRowHeight, alignItems: 'center', justifyContent: 'center', backgroundColor: draftTime.split(':')[part] === pad(value) ? colors.blush : 'transparent', borderRadius: 12 }}><Copy>{pad(value)}</Copy></Pressable>)}
              </ScrollView>
            </View>)}</View>
            <Button label="Choisir cette heure" onPress={() => { setTime(draftTime); setOffset(null); setError(undefined); setStep('calendar'); }} />
          </>}
          {step === 'confirmation' && confirmation && <>
            <Copy variant="h2" style={{ color: colors.primary }}>{dateLabel(confirmation.localDateTime.slice(0, 10), false)} · {confirmation.localDateTime.slice(11)}</Copy>
            <Copy variant="small" muted>La note sera partagée automatiquement. Cette programmation ne peut pas être annulée.</Copy>
            <Button label="Fermer" onPress={onClose} />
          </>}
          {step === 'choice' && <ErrorNotice error={error} />}
        </ScrollView>
      </View>
    </View>
  </ProtectedModal>;
}
