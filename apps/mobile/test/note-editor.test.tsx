import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import * as Crypto from 'expo-crypto';
import { Alert } from 'react-native';
import { ApiFailure } from '../src/api/client';
import { NoteEditor } from '../src/app/note';
import { author, bootstrap as mockBootstrap, coupleId, deferred, noteId, now, page } from './notes-fixtures';
import { notesKey } from '../src/features/notes/data';

const mockRequest = jest.fn();
const mockEnqueue = jest.fn();
let mockOnline = true;
let mockReady = true;
jest.mock('../src/features/outbox/provider', () => ({ useOutbox: () => ({ enqueueNote: mockEnqueue, pendingNotes: [], ready: mockReady, online: mockOnline, failure: null }) }));
let mockGeneration = 1;
let mockPrevented = false;
let mockOnRemove: (args: { repeat: () => void }) => void;
const mockDisable = jest.fn();
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
  usePreventRemove: (prevented: boolean, callback: typeof mockOnRemove) => { mockPrevented = prevented; mockOnRemove = callback; return mockDisable; },
}));
jest.mock('../src/auth/provider', () => ({
  useAuth: () => ({ snapshot: { status: 'signedIn', generation: mockGeneration, accountId: mockBootstrap.self.id }, outbox: { revision: () => 0, allows: () => true }, session: { request: mockRequest, snapshot: () => ({ status: 'signedIn', generation: mockGeneration }) } }),
  useBootstrap: () => ({ data: mockBootstrap }),
}));
let client: QueryClient;
const editor = (id?: string) => <QueryClientProvider client={client}><NoteEditor coupleId={coupleId} noteId={id} serverNow={now} /></QueryClientProvider>;
beforeEach(() => { let operation = 0; jest.spyOn(Crypto, 'randomUUID').mockImplementation(() => `7c6373b3-4aa4-4d4c-91a3-${String(++operation).padStart(12, '0')}`); mockGeneration = 1; mockOnline = true; mockReady = true; mockEnqueue.mockReset().mockResolvedValue(undefined); mockRequest.mockReset(); client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); client.setQueryData(['bootstrap', 1], mockBootstrap); client.setQueryData(notesKey(1, coupleId), { pages: [page()], pageParams: [null] }); });
afterEach(() => { client.clear(); jest.restoreAllMocks(); });

test('a scheduled note is readable but neither editable nor sendable', async () => {
  mockRequest.mockResolvedValue({ ...author(), note: { ...author().note, visibility: 'SCHEDULED', revealAt: '2026-11-05T19:00:00.000Z', discussionId: '7c6373b3-4aa4-4d4c-91a3-b97aff41a629' } });
  await render(editor(noteId));
  await screen.findByLabelText('Texte de ta note');
  expect(screen.getByLabelText('Texte de ta note')).toHaveProp('editable', false);
  expect(screen.getByText(/Le texte et le moment sont définitifs/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Enregistrer les modifications' })).not.toBeOnTheScreen();
  expect(mockPrevented).toBe(false);
});

test('a failed read retries quietly even when reachability stays online, then preserves the draft', async () => {
  jest.useFakeTimers();
  try {
    mockRequest.mockRejectedValueOnce(new ApiFailure('NETWORK_UNAVAILABLE')).mockResolvedValue(author());
    const view = await render(editor(noteId));
    expect(mockRequest).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Réessayer' })).not.toBeOnTheScreen();
    await act(async () => { await jest.advanceTimersByTimeAsync(4999); });
    expect(mockRequest).toHaveBeenCalledTimes(1);
    await act(async () => { await jest.advanceTimersByTimeAsync(1); });
    expect(mockRequest).toHaveBeenCalledTimes(2);
    await fireEvent.changeText(screen.getByLabelText('Texte de ta note'), 'Modification non enregistrée');
    await act(async () => { await jest.advanceTimersByTimeAsync(60_000); });
    expect(mockRequest).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText('Texte de ta note')).toHaveProp('value', 'Modification non enregistrée');
    await view.unmount();
  } finally { jest.useRealTimers(); }
});

test('a new editor stays in memory until deposit and durably enqueues the exact text even offline', async () => {
  mockOnline = false;
  await render(editor());
  expect(screen.queryByRole('button', { name: 'Déposer la note' })).not.toBeOnTheScreen();
  await fireEvent.changeText(screen.getByLabelText('Texte de ta note'), '   ');
  expect(screen.queryByRole('button', { name: 'Déposer la note' })).not.toBeOnTheScreen();
  expect(mockRequest).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByLabelText('Texte de ta note'), '  Ma note\n\nAvec ses espaces.  ');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Déposer la note' })).toBeEnabled());
  await userEvent.setup().press(screen.getByRole('button', { name: 'Déposer la note' }));
  await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1));
  expect(mockEnqueue).toHaveBeenCalledWith('  Ma note\n\nAvec ses espaces.  ', expect.any(String));
  expect(mockRequest).not.toHaveBeenCalled();
  expect(mockDisable).toHaveBeenCalled();
});
test('deposit waits for durable storage before navigation and ignores repeated taps', async () => {
  const durable = deferred<void>(); mockEnqueue.mockReturnValue(durable.promise);
  await render(editor());
  await fireEvent.changeText(screen.getByLabelText('Texte de ta note'), 'Texte durable');
  const button = screen.getByRole('button', { name: 'Déposer la note' });
  await userEvent.setup().press(button);
  await userEvent.setup().press(button);
  expect(mockEnqueue).toHaveBeenCalledTimes(1);
  expect(router.back).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Texte de ta note')).toHaveProp('value', 'Texte durable');
  await act(async () => durable.resolve());
  await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1));
  expect(mockRequest).not.toHaveBeenCalled();
});
test('failed local storage retains the editable text and reuses its operation on another explicit deposit', async () => {
  mockEnqueue.mockRejectedValueOnce(new ApiFailure('LOCAL_STORAGE_UNAVAILABLE')).mockResolvedValueOnce(undefined);
  await render(editor());
  await fireEvent.changeText(screen.getByLabelText('Texte de ta note'), 'Texte original');
  await userEvent.setup().press(screen.getByRole('button', { name: 'Déposer la note' }));
  await screen.findByText('La note n’a pas pu être enregistrée sur cet appareil. Libère de l’espace ou réessaie. Ton texte est encore ici.');
  expect(screen.getByLabelText('Texte de ta note')).toHaveProp('editable', true);
  expect(screen.getByLabelText('Texte de ta note')).toHaveProp('value', 'Texte original');
  expect(router.back).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Réessayer l’enregistrement' })).not.toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole('button', { name: 'Déposer la note' }));
  await waitFor(() => expect(mockEnqueue).toHaveBeenCalledTimes(2));
  expect(mockEnqueue.mock.calls[1]).toEqual(mockEnqueue.mock.calls[0]);
  await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1));
});
test('a local store that was not ready gets another transactional attempt only on explicit deposit', async () => {
  mockReady = false;
  mockEnqueue.mockRejectedValueOnce(new ApiFailure('LOCAL_STORAGE_UNAVAILABLE')).mockResolvedValueOnce(undefined);
  await render(editor());
  await fireEvent.changeText(screen.getByLabelText('Texte de ta note'), 'Pas encore durable');
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  expect(mockEnqueue).not.toHaveBeenCalled();
  await userEvent.setup().press(screen.getByRole('button', { name: 'Déposer la note' }));
  await screen.findByRole('alert');
  expect(screen.getByLabelText('Texte de ta note')).toHaveProp('value', 'Pas encore durable');
  expect(router.back).not.toHaveBeenCalled();
  await userEvent.setup().press(screen.getByRole('button', { name: 'Déposer la note' }));
  await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1));
  expect(mockEnqueue).toHaveBeenCalledTimes(2);
});
test('leaving a dirty note requires explicit abandonment and a reopened editor has no draft', async () => {
  const alert = jest.spyOn(Alert, 'alert'); const repeat = jest.fn();
  const rendered = await render(editor());
  await fireEvent.changeText(screen.getByLabelText('Texte de ta note'), 'Brouillon non déposé');
  expect(mockPrevented).toBe(true);
  await act(async () => mockOnRemove({ repeat }));
  expect(repeat).not.toHaveBeenCalled();
  const abandon = alert.mock.calls[0][2]!.find((button) => button.text === 'Abandonner')!;
  await act(async () => abandon.onPress?.());
  expect(repeat).toHaveBeenCalledTimes(1);
  expect(mockRequest).not.toHaveBeenCalled();
  await rendered.unmount(); await render(editor());
  expect(screen.getByLabelText('Texte de ta note')).toHaveProp('value', '');
});
test('an obsolete save cannot navigate or populate a collection after the session changes', async () => {
  const delayed = deferred<void>(); mockEnqueue.mockReturnValue(delayed.promise);
  const rendered = await render(editor());
  await fireEvent.changeText(screen.getByLabelText('Texte de ta note'), 'Ancienne session');
  await userEvent.setup().press(screen.getByRole('button', { name: 'Déposer la note' }));
  mockGeneration = 2;
  await rendered.rerender(editor());
  // Its canonical bootstrap has not authorized the new session: no leave prevention.
  expect(mockPrevented).toBe(false);
  await act(async () => delayed.resolve());
  expect(router.back).not.toHaveBeenCalled();
  expect(client.getQueryData(notesKey(2, coupleId))).toBeUndefined();
});
test('editing uses the loaded text version and retains a conflicting draft until explicit reload', async () => {
  mockRequest.mockResolvedValueOnce(author('Version initiale', 1)).mockRejectedValueOnce(new ApiFailure('NOTE_VERSION_CONFLICT', 409)).mockResolvedValueOnce(author('Version distante', 2));
  const alert = jest.spyOn(Alert, 'alert');
  await render(editor(noteId));
  await screen.findByDisplayValue('Version initiale');
  await fireEvent.changeText(screen.getByLabelText('Texte de ta note'), 'Mon changement');
  await userEvent.setup().press(screen.getByRole('button', { name: 'Enregistrer les modifications' }));
  await screen.findByRole('button', { name: 'Recharger la note' });
  expect(mockRequest).toHaveBeenCalledWith(`/couples/${coupleId}/notes/${noteId}`, expect.objectContaining({ method: 'PUT', body: { content: 'Mon changement', expectedVersion: 1 } }));
  expect(screen.getByLabelText('Texte de ta note')).toHaveProp('value', 'Mon changement');
  await userEvent.setup().press(screen.getByRole('button', { name: 'Recharger la note' }));
  expect(mockRequest).toHaveBeenCalledTimes(2);
  await act(async () => alert.mock.calls[0][2]!.find((button) => button.text === 'Recharger')!.onPress?.());
  await screen.findByDisplayValue('Version distante');
});

test('a loaded server note keeps offline changes in memory and never saves automatically on reconnection', async () => {
  mockRequest.mockResolvedValueOnce(author('Texte serveur')).mockResolvedValueOnce(author('Mon changement', 2));
  const rendered = await render(editor(noteId));
  await screen.findByDisplayValue('Texte serveur');
  await fireEvent.changeText(screen.getByLabelText('Texte de ta note'), 'Mon changement');
  mockOnline = false; await rendered.rerender(editor(noteId));
  expect(screen.getByRole('button', { name: 'Enregistrer les modifications' })).toBeDisabled();
  expect(screen.getByText('Modification disponible en ligne.')).toBeVisible();
  expect(mockRequest).toHaveBeenCalledTimes(1);
  mockOnline = true; await rendered.rerender(editor(noteId));
  expect(mockRequest).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText('Texte de ta note')).toHaveProp('value', 'Mon changement');
  await userEvent.setup().press(screen.getByRole('button', { name: 'Enregistrer les modifications' }));
  await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1));
  expect(mockEnqueue).not.toHaveBeenCalled();
});
test('a lost edit response keeps the same payload until the user confirms it again online, without a network error', async () => {
  mockRequest.mockResolvedValueOnce(author('Initial')).mockRejectedValueOnce(new ApiFailure('NETWORK_UNAVAILABLE')).mockResolvedValueOnce(author('Modifié', 2));
  const rendered = await render(editor(noteId));
  await screen.findByDisplayValue('Initial');
  await fireEvent.changeText(screen.getByLabelText('Texte de ta note'), 'Modifié');
  await userEvent.setup().press(screen.getByRole('button', { name: 'Enregistrer les modifications' }));
  await waitFor(() => expect(screen.getByLabelText('Texte de ta note')).toHaveProp('editable', false));
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  mockOnline = false; await rendered.rerender(editor(noteId));
  mockOnline = true; await rendered.rerender(editor(noteId));
  expect(mockRequest).toHaveBeenCalledTimes(2);
  await userEvent.setup().press(screen.getByRole('button', { name: 'Enregistrer les modifications' }));
  await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(3));
  expect(mockRequest.mock.calls[2]).toEqual(mockRequest.mock.calls[1]);
  expect(mockEnqueue).not.toHaveBeenCalled();
});
