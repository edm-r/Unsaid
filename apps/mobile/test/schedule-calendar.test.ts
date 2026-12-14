import { calendarDays, localMinute, monthLabel, monthOf, moveMonth, offsetLabel, resolveShareSchedule } from '../src/features/notes/schedule-calendar';

test('calendar is Monday-first, six rows, with correct leap days and year transitions', () => {
  const november = calendarDays({ year: 2026, month: 11 });
  expect(november).toHaveLength(42);
  expect(november.slice(0, 7)).toEqual([null, null, null, null, null, null, '2026-11-01']);
  expect(november.filter(Boolean)).toHaveLength(30);
  expect(calendarDays({ year: 2028, month: 2 }).filter(Boolean)).toHaveLength(29);
  expect(calendarDays({ year: 2027, month: 2 }).filter(Boolean)).toHaveLength(28);
  expect(moveMonth({ year: 2026, month: 12 }, 1)).toEqual({ year: 2027, month: 1 });
  expect(moveMonth({ year: 2027, month: 1 }, -1)).toEqual({ year: 2026, month: 12 });
  expect(monthOf('2026-11-05')).toEqual({ year: 2026, month: 11 });
  expect(monthLabel({ year: 2026, month: 11 })).toBe('Novembre 2026');
});
test('local date follows the declared timezone including midnight and fractional offsets', () => {
  expect(localMinute(Date.parse('2026-11-05T23:30:00Z'), 'Europe/Paris')).toBe('2026-11-06T00:30');
  expect(localMinute(Date.parse('2026-11-05T00:00:00Z'), 'Asia/Kathmandu')).toBe('2026-11-05T05:45');
  expect(offsetLabel(345)).toBe('UTC+05:45');
  expect(offsetLabel(-210)).toBe('UTC−03:30');
});
test('future normal time resolves coherently and current/past instants are rejected', () => {
  const now = Date.parse('2026-11-05T19:00:00Z');
  expect(resolveShareSchedule('2026-11-05T20:00', 'Europe/Paris', null, now).schedule).toBeNull();
  expect(resolveShareSchedule('2026-11-05T19:59', 'Europe/Paris', null, now).schedule).toBeNull();
  expect(resolveShareSchedule('2026-11-05T20:01', 'Europe/Paris', null, now).schedule).toEqual({ localDateTime: '2026-11-05T20:01', timeZone: 'Europe/Paris', offsetMinutes: 60, revealAt: '2026-11-05T19:01:00.000Z' });
});
test('DST gap and invalid calendar/fuseau never silently normalize to a different time', () => {
  const now = Date.parse('2027-01-01T00:00:00Z');
  for (const [local, zone] of [['2027-03-28T02:30', 'Europe/Paris'], ['2027-02-29T20:00', 'Europe/Paris'], ['2027-03-28T20:00', 'Invalid/Zone']]) {
    expect(resolveShareSchedule(local, zone, null, now).schedule).toBeNull();
  }
});
test('DST fold requires an explicit passage and preserves its offset/instant', () => {
  const now = Date.parse('2027-10-01T00:00:00Z');
  expect(resolveShareSchedule('2027-10-31T02:30', 'Europe/Paris', null, now).schedule).toBeNull();
  expect(resolveShareSchedule('2027-10-31T02:30', 'Europe/Paris', 120, now).schedule?.revealAt).toBe('2027-10-31T00:30:00.000Z');
  expect(resolveShareSchedule('2027-10-31T02:30', 'Europe/Paris', 60, now).schedule?.revealAt).toBe('2027-10-31T01:30:00.000Z');
  expect(resolveShareSchedule('2027-10-31T02:30', 'Europe/Paris', 0, now).schedule).toBeNull();
});
