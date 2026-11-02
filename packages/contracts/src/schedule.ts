import { Temporal } from '@js-temporal/polyfill';

export interface ScheduleChoice { revealAt: string; offsetMinutes: number }

/** Explicit choices for a local minute: none in a DST gap, two in a fold. */
export function scheduleChoices(localDateTime: string, timeZone: string): ScheduleChoice[] {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(localDateTime)
    || !/^[A-Za-z][A-Za-z0-9._+-]*(?:\/[A-Za-z0-9._+-]+)*$/.test(timeZone)) return [];
  try {
    const local = Temporal.PlainDateTime.from(localDateTime, { overflow: 'reject' });
    const choices = ['earlier', 'later'].map((disambiguation) => local.toZonedDateTime(timeZone, {
      disambiguation: disambiguation as 'earlier' | 'later',
    })).filter((value) => value.toPlainDateTime().equals(local));
    return [...new Map(choices.map((value) => [value.epochMilliseconds, {
      revealAt: new Date(value.epochMilliseconds).toISOString(), offsetMinutes: value.offsetNanoseconds / 60_000_000_000,
    }])).values()];
  } catch { return []; }
}

export function coherentSchedule(input: ScheduleChoice & { localDateTime: string; timeZone: string }): boolean {
  return scheduleChoices(input.localDateTime, input.timeZone).some((choice) =>
    choice.offsetMinutes === input.offsetMinutes && Date.parse(choice.revealAt) === Date.parse(input.revealAt));
}
