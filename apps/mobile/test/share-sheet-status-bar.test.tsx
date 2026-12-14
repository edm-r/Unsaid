import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { StatusBar } from 'expo-status-bar';
import { Platform } from 'react-native';
import { ShareSheet, type ShareSheetProps } from '../src/features/notes/share-sheet';
import * as theme from '../src/theme';

const now = '2026-11-05T12:00:00Z';
const props = (): ShareSheetProps => ({ visible: true, onClose: jest.fn(), onShare: jest.fn(), onSchedule: jest.fn(), serverNow: now, timeZone: 'Europe/Paris' });
let frames: Map<number, FrameRequestCallback>;
let nextFrame: number;
let useTheme: jest.SpiedFunction<typeof theme.useUnsaidTheme>;
let setStyle: jest.SpiedFunction<typeof StatusBar.setStyle>;
const originalOS = Platform.OS;
const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));
const flushFrames = () => act(async () => {
  const pending = [...frames.values()]; frames.clear();
  for (const callback of pending) callback(0);
});

beforeEach(() => {
  jest.useFakeTimers(); jest.setSystemTime(new Date(now));
  Object.defineProperty(Platform, 'OS', { configurable: true, value: 'ios' });
  frames = new Map(); nextFrame = 0;
  jest.spyOn(global, 'requestAnimationFrame').mockImplementation((callback) => { const id = ++nextFrame; frames.set(id, callback); return id; });
  jest.spyOn(global, 'cancelAnimationFrame').mockImplementation((id) => { if (typeof id === 'number') frames.delete(id); });
  useTheme = jest.spyOn(theme, 'useUnsaidTheme').mockReturnValue({ colors: theme.lightColors, scheme: 'light' });
  setStyle = jest.spyOn(StatusBar, 'setStyle').mockImplementation(() => {});
});
afterEach(() => { Object.defineProperty(Platform, 'OS', { configurable: true, value: originalOS }); jest.restoreAllMocks(); jest.useRealTimers(); });

test('theme changes reapply the current iOS style while preserving the open picker and its unsubmitted selection', async () => {
  const p = props(); const view = await render(<ShareSheet {...p} />);
  await flushFrames(); expect(setStyle).toHaveBeenLastCalledWith('dark', false);
  await press('Programmer le partage'); await press('Mois suivant'); await press('10 décembre 2026'); await press('Heure, 14:00');
  await fireEvent.press(screen.getByRole('radio', { name: '19 heures' }));
  await fireEvent.press(screen.getByRole('radio', { name: '37 minutes' }));

  useTheme.mockReturnValue({ colors: theme.darkColors, scheme: 'dark' });
  await view.rerender(<ShareSheet {...p} />); await flushFrames();
  expect(setStyle).toHaveBeenLastCalledWith('light', false);
  expect(screen.getByRole('radio', { name: '19 heures', checked: true })).toBeOnTheScreen();
  expect(screen.getByRole('radio', { name: '37 minutes', checked: true })).toBeOnTheScreen();

  useTheme.mockReturnValue({ colors: theme.lightColors, scheme: 'light' });
  await view.rerender(<ShareSheet {...p} />); await flushFrames();
  expect(setStyle).toHaveBeenLastCalledWith('dark', false);
  await press('Choisir cette heure');
  expect(screen.getByRole('button', { name: 'Heure, 19:37' })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: '10 décembre 2026', selected: true })).toBeOnTheScreen();
  expect(p.onClose).not.toHaveBeenCalled(); expect(p.onShare).not.toHaveBeenCalled(); expect(p.onSchedule).not.toHaveBeenCalled();
});

test('onShow reapplies the latest theme and a replaced frame cannot apply an obsolete style', async () => {
  const p = props(); const view = await render(<ShareSheet {...p} />);
  const staleFrame = [...frames.values()][0];
  useTheme.mockReturnValue({ colors: theme.darkColors, scheme: 'dark' });
  await view.rerender(<ShareSheet {...p} />);
  await act(async () => staleFrame(0));
  expect(setStyle).not.toHaveBeenCalled();
  await flushFrames(); expect(setStyle).toHaveBeenCalledWith('light', false);
  setStyle.mockClear();
  expect(screen.root?.props.onShow).toEqual(expect.any(Function));
  await fireEvent(screen.root!, 'show');
  expect(setStyle).not.toHaveBeenCalled();
  await flushFrames(); expect(setStyle).toHaveBeenCalledTimes(1); expect(setStyle).toHaveBeenCalledWith('light', false);
});

test('closing the sheet cancels its frame and ignores even an already-dispatched late callback', async () => {
  const p = props(); const view = await render(<ShareSheet {...p} />);
  const lateFrame = [...frames.values()][0];
  await view.rerender(<ShareSheet {...p} visible={false} />);
  expect(cancelAnimationFrame).toHaveBeenCalled(); expect(frames.size).toBe(0);
  await act(async () => lateFrame(0));
  expect(setStyle).not.toHaveBeenCalled();
});

test('Android does not schedule the iOS-specific status bar update', async () => {
  Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
  await render(<ShareSheet {...props()} />);
  await fireEvent(screen.root!, 'show');
  expect(requestAnimationFrame).not.toHaveBeenCalled(); expect(setStyle).not.toHaveBeenCalled();
});
