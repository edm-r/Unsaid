import { focusManager } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react-native';
import { discussionDateLabel, useDiscussionDateLabel } from '../src/features/notes/discussion-date';

test('the Figma label follows the local calendar day rather than the UTC date', () => {
  expect(discussionDateLabel('2026-11-05T23:30:00Z', Date.parse('2026-11-06T01:00:00Z'), 'Europe/Paris')).toBe('Aujourd’hui');
  expect(discussionDateLabel('2026-11-06T00:30:00Z', Date.parse('2026-11-06T23:30:00Z'), 'Europe/Paris')).toBe('6 novembre 2026');
  expect(discussionDateLabel('2026-11-05T23:00:00Z', Date.parse('2026-11-06T02:00:00Z'), 'America/New_York')).toBe('Aujourd’hui');
  expect(discussionDateLabel('2026-12-31T23:30:00Z', Date.parse('2027-01-01T00:30:00Z'), 'Europe/Paris')).toBe('Aujourd’hui');
});

test('another local day keeps its full French date, including yesterday and a repeated DST hour', () => {
  expect(discussionDateLabel('2026-11-05T12:00:00Z', Date.parse('2026-11-06T12:00:00Z'), 'Europe/Paris')).toBe('5 novembre 2026');
  expect(discussionDateLabel('2026-10-25T00:30:00Z', Date.parse('2026-10-25T01:30:00Z'), 'Europe/Paris')).toBe('Aujourd’hui');
  expect(discussionDateLabel('2026-11-05T22:00:00Z', Date.parse('2026-11-06T00:00:00Z'), 'Asia/Kathmandu')).toBe('Aujourd’hui');
});

describe('a mounted discussion date', () => {
  const beforeMidnight = () => new Date(2026, 10, 6, 23, 59, 59, 900);
  const openedAt = () => new Date(2026, 10, 6, 12).toISOString();
  beforeEach(() => {
    jest.useFakeTimers(); jest.setSystemTime(beforeMidnight()); focusManager.setFocused(true);
  });
  afterEach(() => { focusManager.setFocused(true); jest.useRealTimers(); });

  test('changes from Aujourd’hui exactly at local midnight', async () => {
    const view = await renderHook(() => useDiscussionDateLabel(openedAt()));
    expect(view.result.current).toBe('Aujourd’hui');
    await act(async () => { await jest.advanceTimersByTimeAsync(99); });
    expect(view.result.current).toBe('Aujourd’hui');
    await act(async () => { await jest.advanceTimersByTimeAsync(1); });
    expect(view.result.current).toBe('6 novembre 2026');
    await view.unmount();
  });

  test('recomputes immediately on foreground after the clock advanced while suspended', async () => {
    const view = await renderHook(() => useDiscussionDateLabel(openedAt()));
    await act(async () => { focusManager.setFocused(false); });
    await act(async () => { await jest.advanceTimersByTimeAsync(100); });
    expect(view.result.current).toBe('Aujourd’hui');
    jest.setSystemTime(new Date(2026, 10, 8, 11));
    await act(async () => { focusManager.setFocused(true); });
    expect(view.result.current).toBe('6 novembre 2026');
    await view.unmount();
  });
});
