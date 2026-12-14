import { fireEvent, render, screen } from '@testing-library/react-native';
import { MessageBubble } from '../src/features/discussions/message-bubble';
import { now } from './notes-fixtures';

test('a durable pending message has only the small accessible clock, with no visible network error or retry', async () => {
  await render(<MessageBubble id="operation-1" kind="TEXT" content="Mon message" own partnerName="Soleil" createdAt={now} pending />);
  expect(screen.getByText('Mon message')).toBeVisible();
  expect(screen.getByLabelText('En attente de connexion')).toHaveStyle({ width: 14, height: 14 });
  expect(screen.queryByText('En attente de connexion')).not.toBeOnTheScreen();
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  expect(screen.queryByRole('button')).not.toBeOnTheScreen();
});

test('voice seeking and accessibility actions clamp to the recording duration, without requiring a download button', async () => {
  const play = jest.fn(), stop = jest.fn(), seek = jest.fn();
  await render(<MessageBubble id="voice-1" kind="VOICE" durationMs={12_000} own={false} partnerName="Soleil" createdAt={now}
    onPlay={play} onStop={stop} onSeek={seek} playback={{ playbackId: '1', phase: 'playing', positionMs: 10_000, durationMs: 12_000, needsAuth: false }} />);
  await fireEvent(screen.getByRole('adjustable'), 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
  expect(seek).toHaveBeenLastCalledWith(12_000);
  await fireEvent.press(screen.getByRole('button', { name: 'Arrêter la lecture du vocal' }));
  expect(stop).toHaveBeenCalledTimes(1); expect(play).not.toHaveBeenCalled();
});
