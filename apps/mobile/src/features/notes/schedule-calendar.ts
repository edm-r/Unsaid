import { scheduleChoices, type ScheduleNoteInput } from '@unsaid/contracts';

export type ShareSchedule = Omit<ScheduleNoteInput, 'expectedVersion'>;
export type CalendarMonth = { year: number; month: number };
const pad = (value: number) => String(value).padStart(2, '0');

export function localMinute(instant: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(instant);
  const part = (name: string) => parts.find((value) => value.type === name)!.value;
  return `${part('year')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}`;
}
export function monthOf(date: string): CalendarMonth {
  return { year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)) };
}
export function moveMonth(value: CalendarMonth, amount: number): CalendarMonth {
  const date = new Date(Date.UTC(value.year, value.month - 1 + amount, 1));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1 };
}
/** Six Monday-first rows, including blank cells, preserve the Figma calendar geometry. */
export function calendarDays({ year, month }: CalendarMonth): (string | null)[] {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const leading = (first.getUTCDay() + 6) % 7;
  const count = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return Array.from({ length: 42 }, (_, index) => index >= leading && index < leading + count ? `${year}-${pad(month)}-${pad(index - leading + 1)}` : null);
}
export function dateLabel(date: string, withYear = true): string {
  return new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', day: 'numeric', month: 'long', ...(withYear ? { year: 'numeric' } : {}) }).format(new Date(`${date}T12:00:00Z`));
}
export function monthLabel(month: CalendarMonth): string {
  const label = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(Date.UTC(month.year, month.month - 1, 1)));
  return label[0].toUpperCase() + label.slice(1);
}
export function offsetLabel(minutes: number): string {
  const absolute = Math.abs(minutes);
  return `UTC${minutes < 0 ? '−' : '+'}${pad(Math.floor(absolute / 60))}:${pad(absolute % 60)}`;
}
export function resolveShareSchedule(localDateTime: string, timeZone: string, offsetMinutes: number | null, now: number): { schedule: ShareSchedule | null; error: string | null } {
  const choices = scheduleChoices(localDateTime, timeZone);
  if (!choices.length) return { schedule: null, error: 'Cette heure n’existe pas dans ton fuseau horaire. Choisis une autre heure.' };
  if (choices.length > 1 && offsetMinutes === null) return { schedule: null, error: 'Cette heure a lieu deux fois. Choisis le passage souhaité.' };
  const choice = choices.length === 1 ? choices[0] : choices.find((item) => item.offsetMinutes === offsetMinutes);
  if (!choice) return { schedule: null, error: 'Choisis le passage souhaité pour cette heure.' };
  if (Date.parse(choice.revealAt) <= now) return { schedule: null, error: 'Choisis une date et une heure à venir.' };
  return { schedule: { localDateTime, timeZone, ...choice }, error: null };
}
