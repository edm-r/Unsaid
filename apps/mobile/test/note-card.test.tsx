import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { NoteCard } from '../src/features/notes/note-card';
import { ApiFailure } from '../src/api/client';
import { author, coupleId, noteId, now, partner } from './notes-fixtures';

test('an author sees the excerpt and opens editing without a personal initial or a fake sharing action', async () => {
  const rendered = await render(<NoteCard note={author().note} coupleId={coupleId} partnerName="Soleil" requestShare={jest.fn()} />);
  expect(screen.getByText('Ces mots restent privés.')).toBeVisible();
  expect(screen.queryByText('D')).not.toBeOnTheScreen();
  expect(screen.queryByText('Partager')).not.toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole('button', { name: 'Modifier ta note : Ces mots restent privés.' }));
  expect(router.push).toHaveBeenCalledWith({ pathname: '/note', params: { coupleId, noteId } });
  await rendered.rerender(<NoteCard note={{ ...author().note, shareRequest: { status: 'PENDING', requestedAt: now } }} coupleId={coupleId} partnerName="Soleil" requestShare={jest.fn()} />);
  expect(screen.getByRole('button', { name: 'Modifier ta note : Ces mots restent privés., Soleil demande le partage' })).toBeVisible();
});
test('a partner sees only its nickname/signal and retries the same request after network loss', async () => {
  const request = jest.fn().mockRejectedValueOnce(new ApiFailure('NETWORK_UNAVAILABLE')).mockResolvedValueOnce(undefined);
  const rendered = await render(<NoteCard note={partner} coupleId={coupleId} partnerName="Soleil" requestShare={request} />);
  expect(screen.getByText('Soleil')).toBeVisible(); expect(screen.getByText('S')).toBeVisible();
  expect(screen.queryByText('Ces mots restent privés.')).not.toBeOnTheScreen();
  const button = screen.getByRole('button', { name: 'Demander le partage de la note de Soleil' });
  await userEvent.setup().press(button);
  await screen.findByText('Connexion indisponible. Vérifie ton réseau et réessaie.');
  await userEvent.setup().press(button);
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  expect(request.mock.calls[1]).toEqual(request.mock.calls[0]);
  await rendered.rerender(<NoteCard note={{ ...partner, shareRequest: { status: 'PENDING', requestedAt: now } }} coupleId={coupleId} partnerName="Soleil" requestShare={request} />);
  expect(screen.getByText('Envoyée')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Demander le partage de la note de Soleil' })).not.toBeOnTheScreen();
});
