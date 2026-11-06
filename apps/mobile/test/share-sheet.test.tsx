import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { ApiFailure } from '../src/api/client';
import { ShareSheet, type ShareSheetProps } from '../src/features/notes/share-sheet';

const now = '2026-11-05T12:00:00Z';
const props = (extra: Partial<ShareSheetProps> = {}): ShareSheetProps => ({ visible: true, onClose: jest.fn(), onShare: jest.fn().mockResolvedValue(undefined), onSchedule: jest.fn().mockResolvedValue(undefined), serverNow: now, timeZone: 'Europe/Paris', ...extra });
beforeEach(() => { jest.useFakeTimers(); jest.setSystemTime(new Date(now)); });
afterEach(() => { jest.useRealTimers(); });
const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));
const chooseTime = async (hour: string, minute: string, previous = '14:00') => {
  await press(`Heure, ${previous}`);
  await fireEvent.press(screen.getByRole('radio', { name: `${hour} heures` }));
  await fireEvent.press(screen.getByRole('radio', { name: `${minute} minutes` }));
  await press('Choisir cette heure');
};

test('immediate sharing waits for success, blocks repeat/close and retains a network error for explicit retry', async () => {
  let reject!: (error: unknown) => void;
  const p = props({ onShare: jest.fn().mockImplementationOnce(() => new Promise<void>((_, no) => { reject = no; })).mockResolvedValue(undefined) });
  await render(<ShareSheet {...p} />);
  await press('Partager maintenant'); await press('Partager maintenant'); await press('Fermer');
  expect(p.onShare).toHaveBeenCalledTimes(1); expect(p.onClose).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Programmer le partage' })).toBeDisabled();
  await act(async () => reject(new ApiFailure('NETWORK_UNAVAILABLE')));
  expect(screen.getByRole('alert')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Partager maintenant' })).toBeEnabled();
  await press('Partager maintenant');
  expect(p.onShare).toHaveBeenCalledTimes(2); expect(p.onClose).toHaveBeenCalledTimes(1);
});
test('calendar and time selection submit the exact local time, zone and offset; confirmation follows success only', async () => {
  let resolve!: () => void;
  const p = props({ onSchedule: jest.fn(() => new Promise<void>((yes) => { resolve = yes; })) });
  await render(<ShareSheet {...p} />); await press('Programmer le partage');
  expect(screen.getByRole('button', { name: '4 novembre 2026' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Mois précédent' })).toBeDisabled();
  await chooseTime('20', '00'); await press('Programmer le partage');
  expect(p.onSchedule).toHaveBeenCalledWith({ localDateTime: '2026-11-05T20:00', timeZone: 'Europe/Paris', offsetMinutes: 60, revealAt: '2026-11-05T19:00:00.000Z' });
  expect(screen.queryByText('Le partage est programmé')).not.toBeOnTheScreen();
  await press('Fermer'); expect(p.onClose).not.toHaveBeenCalled();
  await act(async () => resolve());
  expect(screen.getByText('Le partage est programmé')).toBeOnTheScreen();
  expect(screen.getByText('5 novembre · 20:00')).toBeOnTheScreen();
  expect(p.onClose).not.toHaveBeenCalled();
  await fireEvent.press(screen.getAllByRole('button', { name: 'Fermer' }).at(-1)!);
  expect(p.onClose).toHaveBeenCalledTimes(1);
});
test('schedule error preserves date/time and retries the same explicit choice', async () => {
  const p = props({ onSchedule: jest.fn().mockRejectedValueOnce(new ApiFailure('NETWORK_UNAVAILABLE')).mockResolvedValue(undefined) });
  await render(<ShareSheet {...p} />); await press('Programmer le partage');
  await press('Mois suivant'); await press('10 décembre 2026');
  await chooseTime('21', '15'); await press('Programmer le partage');
  expect(screen.getByRole('alert')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Heure, 21:15' })).toBeOnTheScreen();
  expect(p.onClose).not.toHaveBeenCalled();
  await press('Programmer le partage');
  expect((p.onSchedule as jest.Mock).mock.calls[0]).toEqual((p.onSchedule as jest.Mock).mock.calls[1]);
});
test('closing the time picker cancels its draft; closing/reopening drops all unsubmitted selection', async () => {
  const p = props(); const view = await render(<ShareSheet {...p} />);
  await press('Programmer le partage'); await press('Heure, 14:00');
  await fireEvent.press(screen.getByRole('radio', { name: '21 heures' }));
  await press('Fermer');
  expect(screen.getByRole('button', { name: 'Heure, 14:00' })).toBeOnTheScreen();
  await press('Fermer'); expect(p.onClose).toHaveBeenCalledTimes(1);
  await view.rerender(<ShareSheet {...p} visible={false} />); await view.rerender(<ShareSheet {...p} />);
  expect(screen.getByText('Partager ta note')).toBeOnTheScreen();
  expect(p.onSchedule).not.toHaveBeenCalled(); expect(p.onShare).not.toHaveBeenCalled();
});
test('the server-based clock disables a choice that becomes past while open', async () => {
  const p = props(); await render(<ShareSheet {...p} />); await press('Programmer le partage');
  await act(async () => { await jest.advanceTimersByTimeAsync(3_600_000); });
  expect(screen.getByRole('button', { name: 'Programmer le partage' })).toBeDisabled();
  expect(screen.getByText('Choisis une date et une heure à venir.')).toBeOnTheScreen();
  expect(p.onSchedule).not.toHaveBeenCalled();
});
test('DST gap blocks submission; choosing a valid hour restores it', async () => {
  const p = props({ serverNow: '2027-03-28T00:00:00Z' });
  await render(<ShareSheet {...p} />); await press('Programmer le partage');
  await chooseTime('02', '30', '03:00');
  expect(screen.getByText('Cette heure n’existe pas dans ton fuseau horaire. Choisis une autre heure.')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Programmer le partage' })).toBeDisabled();
  await chooseTime('03', '30', '02:30');
  expect(screen.getByRole('button', { name: 'Programmer le partage' })).toBeEnabled();
});
test('DST fold requires explicit offset and changing the time clears the old decision', async () => {
  const p = props({ serverNow: '2027-10-31T00:00:00Z' });
  await render(<ShareSheet {...p} />); await press('Programmer le partage');
  expect(screen.getByRole('button', { name: 'Programmer le partage' })).toBeDisabled();
  await fireEvent.press(screen.getByRole('radio', { name: 'Deuxième passage, UTC+01:00' }));
  expect(screen.getByRole('button', { name: 'Programmer le partage' })).toBeEnabled();
  await chooseTime('02', '30', '02:00');
  expect(screen.getByRole('button', { name: 'Programmer le partage' })).toBeDisabled();
  await fireEvent.press(screen.getByRole('radio', { name: 'Deuxième passage, UTC+01:00' }));
  await press('Programmer le partage');
  expect(p.onSchedule).toHaveBeenCalledWith({ localDateTime: '2027-10-31T02:30', timeZone: 'Europe/Paris', offsetMinutes: 60, revealAt: '2027-10-31T01:30:00.000Z' });
});
test('unmounting during a request prevents a late callback from closing a new context', async () => {
  let resolve!: () => void;
  const p = props({ onShare: jest.fn(() => new Promise<void>((yes) => { resolve = yes; })) });
  const view = await render(<ShareSheet {...p} />); await press('Partager maintenant'); await view.unmount();
  await act(async () => resolve()); expect(p.onClose).not.toHaveBeenCalled();
});
test('invalid timezone fails closed while immediate sharing remains available', async () => {
  const p = props({ timeZone: 'Invalid/Zone' });
  await render(<ShareSheet {...p} />); await press('Programmer le partage');
  expect(screen.getByRole('button', { name: 'Programmer le partage' })).toBeDisabled();
  expect(screen.getByRole('alert')).toBeOnTheScreen();
  expect(p.onSchedule).not.toHaveBeenCalled();
});
test('submission rechecks the instant even before the next clock tick renders', async () => {
  const p = props(); await render(<ShareSheet {...p} />); await press('Programmer le partage');
  jest.setSystemTime(new Date('2026-11-05T13:00:00Z'));
  await press('Programmer le partage');
  expect(p.onSchedule).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Programmer le partage' })).toBeDisabled();
});
test('reopening the time picker preserves and scrolls near the selected hour and minute', async () => {
  await render(<ShareSheet {...props()} />); await press('Programmer le partage');
  await chooseTime('19', '37'); await press('Heure, 19:37');
  expect(screen.getByTestId('share-time-preview-hour')).toHaveTextContent('19');
  expect(screen.getByTestId('share-time-preview-minute')).toHaveTextContent('37');
  expect(screen.getByRole('radio', { name: '19 heures', checked: true })).toBeOnTheScreen();
  expect(screen.getByRole('radio', { name: '37 minutes', checked: true })).toBeOnTheScreen();
  const rowHeight = StyleSheet.flatten(screen.getByRole('radio', { name: '19 heures' }).props.style).minHeight;
  expect(screen.getByLabelText('Heures')).toHaveProp('contentOffset', { x: 0, y: 17 * rowHeight });
  expect(screen.getByLabelText('Minutes')).toHaveProp('contentOffset', { x: 0, y: 35 * rowHeight });
  await fireEvent.press(screen.getByRole('radio', { name: '00 minutes' }));
  expect(screen.getByTestId('share-time-preview-hour')).toHaveTextContent('19');
  expect(screen.getByTestId('share-time-preview-minute')).toHaveTextContent('00');
  await press('Choisir cette heure');
  expect(screen.getByRole('button', { name: 'Heure, 19:00' })).toBeOnTheScreen();
});
