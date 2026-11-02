import { act, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import * as Crypto from 'expo-crypto';
import { Dimensions } from 'react-native';
import { NoteCard, PendingNoteCard } from '../src/features/notes/note-card';
import { ApiFailure } from '../src/api/client';
import { author, coupleId, noteId, now, partner } from './notes-fixtures';

beforeEach(() => { let operation = 0; jest.spyOn(Crypto, 'randomUUID').mockImplementation(() => `7c6373b3-4aa4-4d4c-91a3-${String(++operation).padStart(12, '0')}`); });
const originalWindow = Dimensions.get('window');
afterEach(async () => { await act(async () => Dimensions.set({ window: originalWindow })); jest.restoreAllMocks(); });

test('an author sees the excerpt, opens editing and explicitly opens sharing', async () => {
  const share = jest.fn();
  const rendered = await render(<NoteCard online note={author().note} coupleId={coupleId} partnerName="Soleil" requestShare={jest.fn()} onShare={share} />);
  expect(screen.getByText('Ces mots restent privés.')).toBeVisible();
  expect(screen.queryByText('D')).not.toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole('button', { name: 'Partager ta note' }));
  expect(share).toHaveBeenCalledTimes(1);
  await userEvent.setup().press(screen.getByRole('button', { name: 'Modifier ta note : Ces mots restent privés.' }));
  expect(router.push).toHaveBeenCalledWith({ pathname: '/note', params: { coupleId, noteId } });
  await rendered.rerender(<NoteCard online note={{ ...author().note, shareRequest: { status: 'PENDING', requestedAt: now } }} coupleId={coupleId} partnerName="Soleil" requestShare={jest.fn()} />);
  expect(screen.getByRole('button', { name: 'Modifier ta note : Ces mots restent privés., Soleil demande le partage' })).toBeVisible();
});

test('scheduled text remains hidden to the partner while the author can only read its frozen note', async () => {
  const request = jest.fn();
  const revealAt = '2026-11-05T19:00:00.000Z';
  const rendered = await render(<NoteCard online note={{ ...partner, visibility: 'SCHEDULED', revealAt }} coupleId={coupleId} partnerName="Soleil" requestShare={request} />);
  expect(screen.getByText('Partage programmé')).toBeVisible();
  expect(screen.queryByText(author().note.excerpt)).not.toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole('button', { name: 'Demander le partage de la note de Soleil' }));
  expect(request).toHaveBeenCalledTimes(1);
  await rendered.rerender(<NoteCard online note={{ ...author().note, visibility: 'SCHEDULED', revealAt }} coupleId={coupleId} partnerName="Soleil" requestShare={request} />);
  expect(screen.queryByRole('button', { name: 'Partager ta note' })).not.toBeOnTheScreen();
  expect(screen.getByText('Prévu')).toBeVisible();
  await userEvent.setup().press(screen.getByRole('button', { name: 'Consulter la note programmée' }));
  expect(router.push).toHaveBeenCalledWith({ pathname: '/note', params: { coupleId, noteId } });
});

test('a revealed partner card exposes its excerpt and opens the real discussion instead of requesting again', async () => {
  const discussionId = '7c6373b3-4aa4-4d4c-91a3-b97aff41a629';
  await render(<NoteCard online note={{ ...partner, visibility: 'SHARED', excerpt: 'Révélé maintenant', discussionId }} coupleId={coupleId} partnerName="Soleil" requestShare={jest.fn()} />);
  expect(screen.getByText('Révélé maintenant')).toBeVisible();
  expect(screen.queryByRole('button', { name: /Demander/ })).not.toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole('button', { name: 'Ouvrir la discussion' }));
  expect(router.push).toHaveBeenCalledWith({ pathname: '/discussion', params: { coupleId, discussionId } });
});

test('a request overtaken by the deadline does not leave an obsolete error on the revealed card', async () => {
  const request = jest.fn().mockRejectedValue(new ApiFailure('NOTE_NOT_EDITABLE', 409));
  const rendered = await render(<NoteCard online note={{ ...partner, visibility: 'SCHEDULED', revealAt: now }} coupleId={coupleId} partnerName="Soleil" requestShare={request} />);
  await userEvent.setup().press(screen.getByRole('button', { name: 'Demander le partage de la note de Soleil' }));
  await screen.findByRole('alert');
  await rendered.rerender(<NoteCard online note={{ ...partner, visibility: 'SHARED', excerpt: 'Révélé', discussionId: '7c6373b3-4aa4-4d4c-91a3-b97aff41a629' }} coupleId={coupleId} partnerName="Soleil" requestShare={request} />);
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Ouvrir la discussion' })).toBeVisible();
});
test('a partner sees only its nickname/signal and retries the same request after network loss', async () => {
  const request = jest.fn().mockRejectedValueOnce(new ApiFailure('NETWORK_UNAVAILABLE')).mockResolvedValueOnce(undefined);
  const rendered = await render(<NoteCard online note={partner} coupleId={coupleId} partnerName="Soleil" requestShare={request} />);
  expect(screen.getByText('Soleil')).toBeVisible(); expect(screen.getByText('S')).toBeVisible();
  expect(screen.queryByText('Ces mots restent privés.')).not.toBeOnTheScreen();
  const button = screen.getByRole('button', { name: 'Demander le partage de la note de Soleil' });
  await userEvent.setup().press(button);
  await waitFor(() => expect(button).toBeEnabled());
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  await userEvent.setup().press(button);
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  expect(request.mock.calls[1]).toEqual(request.mock.calls[0]);
  await rendered.rerender(<NoteCard online note={{ ...partner, shareRequest: { status: 'PENDING', requestedAt: now } }} coupleId={coupleId} partnerName="Soleil" requestShare={request} />);
  expect(screen.getByText('Envoyée')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Demander le partage de la note de Soleil' })).not.toBeOnTheScreen();
});

test('increasing text size reflows the complete request state and keeps the request usable', async () => {
  await act(async () => Dimensions.set({ window: { ...originalWindow, fontScale: 1 } }));
  const request = jest.fn().mockResolvedValue(undefined);
  const rendered = await render(<NoteCard online note={partner} coupleId={coupleId} partnerName="Soleil" requestShare={request} />);
  const button = () => screen.getByRole('button', { name: 'Demander le partage de la note de Soleil' });
  expect(button()).toHaveStyle({ width: 68 });
  expect(screen.getByText('Note privée · demander le partage')).toHaveProp('numberOfLines', 1);

  await act(async () => Dimensions.set({ window: { ...originalWindow, fontScale: 2 } }));
  expect(button()).toHaveStyle({ width: '100%', flexDirection: 'row' });
  expect(screen.getByText('Note privée · demander le partage').props.numberOfLines).toBeUndefined();
  expect(screen.getByText('Soleil').props.maxFontSizeMultiplier).toBeUndefined();
  await userEvent.setup().press(button());
  expect(request).toHaveBeenCalledWith(noteId, expect.any(String));

  await rendered.rerender(<NoteCard online note={{ ...partner, shareRequest: { status: 'PENDING', requestedAt: now } }} coupleId={coupleId} partnerName="Soleil" requestShare={request} />);
  expect(screen.getByText('Demande de partage envoyée').props.numberOfLines).toBeUndefined();
  expect(screen.getByText('Envoyée')).toBeVisible();
  expect(screen.queryByRole('button')).not.toBeOnTheScreen();

  await act(async () => Dimensions.set({ window: { ...originalWindow, fontScale: 1 } }));
  expect(screen.getByText('Demande de partage envoyée')).toHaveProp('numberOfLines', 1);
});

test('an author can read the complete sharing request at large text size and still open the note', async () => {
  await act(async () => Dimensions.set({ window: { ...originalWindow, fontScale: 2 } }));
  await render(<NoteCard online note={{ ...author().note, shareRequest: { status: 'PENDING', requestedAt: now } }} coupleId={coupleId} partnerName="Soleil" requestShare={jest.fn()} />);
  expect(screen.getByText('Soleil demande le partage').props.numberOfLines).toBeUndefined();
  expect(screen.getByText('Ces mots restent privés.').props.numberOfLines).toBeUndefined();
  await userEvent.setup().press(screen.getByRole('button', { name: 'Modifier ta note : Ces mots restent privés., Soleil demande le partage' }));
  expect(router.push).toHaveBeenCalledWith({ pathname: '/note', params: { coupleId, noteId } });
});

test('offline server actions are contextual and reconnecting never requests or edits on its own', async () => {
  const request = jest.fn().mockResolvedValue(undefined);
  const rendered = await render(<NoteCard online={false} note={partner} coupleId={coupleId} partnerName="Soleil" requestShare={request} />);
  const button = () => screen.getByRole('button', { name: 'Demander le partage de la note de Soleil' });
  expect(button()).toBeDisabled();
  expect(screen.getByText('Disponible en ligne')).toBeVisible();
  await userEvent.setup().press(button());
  expect(request).not.toHaveBeenCalled();
  await rendered.rerender(<NoteCard online note={partner} coupleId={coupleId} partnerName="Soleil" requestShare={request} />);
  expect(button()).toBeEnabled(); expect(request).not.toHaveBeenCalled();
  await userEvent.setup().press(button());
  await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  await rendered.rerender(<NoteCard online={false} note={author().note} coupleId={coupleId} partnerName="Soleil" requestShare={request} />);
  expect(screen.getByRole('button', { name: 'Modifier ta note : Ces mots restent privés.' })).toBeDisabled();
  expect(screen.getByText('Modification disponible en ligne')).toBeVisible();
  expect(router.push).not.toHaveBeenCalled();
});
test('a durable local note is readable, has only an accessible waiting icon, and cannot signal, edit or share', async () => {
  const note = { operationId: 'local-operation', coupleId, content: 'Texte local privé', excerpt: 'Texte local privé', createdAt: now, state: 'PENDING' as const };
  const rendered = await render(<PendingNoteCard note={note} />);
  expect(screen.getByText('Texte local privé')).toBeVisible();
  expect(screen.getByRole('image', { name: 'En attente de connexion' })).toBeVisible();
  expect(screen.queryByText('En attente de connexion')).not.toBeOnTheScreen();
  expect(screen.queryByText(/Un signal/)).not.toBeOnTheScreen();
  expect(screen.queryByRole('button')).not.toBeOnTheScreen();
  await rendered.rerender(<PendingNoteCard note={{ ...note, state: 'SENDING' }} />);
  expect(screen.getByRole('image', { name: 'En attente de connexion' })).toBeVisible();
  expect(screen.queryByText(/Envoi en cours/)).not.toBeOnTheScreen();
});
