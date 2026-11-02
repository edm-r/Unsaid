import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { Alert } from 'react-native';
import { ApiFailure } from '../src/api/client';
import { NoteEditor } from '../src/app/note';
import { author, bootstrap as mockBootstrap, coupleId, deferred, noteId, now, page } from './notes-fixtures';
import { notesKey } from '../src/features/notes/data';

const mockRequest = jest.fn();
let mockGeneration = 1;
let mockPrevented = false;
let mockOnRemove: (args: { repeat: () => void }) => void;
const mockDisable = jest.fn();
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
  usePreventRemove: (prevented: boolean, callback: typeof mockOnRemove) => { mockPrevented = prevented; mockOnRemove = callback; return mockDisable; },
}));
jest.mock('../src/auth/provider', () => ({
  useAuth: () => ({ snapshot: { status: 'signedIn', generation: mockGeneration }, session: { request: mockRequest, snapshot: () => ({ status: 'signedIn', generation: mockGeneration }) } }),
  useBootstrap: () => ({ data: mockBootstrap }),
}));
let client: QueryClient;
const editor = (id?: string) => <QueryClientProvider client={client}><NoteEditor coupleId={coupleId} noteId={id} serverNow={now} /></QueryClientProvider>;
beforeEach(() => { mockGeneration = 1; mockRequest.mockReset(); client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); client.setQueryData(['bootstrap', 1], mockBootstrap); client.setQueryData(notesKey(1, coupleId), { pages: [page()], pageParams: [null] }); });
afterEach(() => { client.clear(); jest.restoreAllMocks(); });

test('a new editor starts empty, keeps whitespace private, and sends the exact submitted text', async () => {
  mockRequest.mockResolvedValue(author('  Ma note\n\nAvec ses espaces.  '));
  await render(editor());
  expect(screen.queryByRole('button', { name: 'Déposer la note' })).not.toBeOnTheScreen();
  await fireEvent.changeText(screen.getByLabelText('Texte de ta note'), '   ');
  expect(screen.queryByRole('button', { name: 'Déposer la note' })).not.toBeOnTheScreen();
  expect(mockRequest).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByLabelText('Texte de ta note'), '  Ma note\n\nAvec ses espaces.  ');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Déposer la note' })).toBeEnabled());
  await userEvent.setup().press(screen.getByRole('button', { name: 'Déposer la note' }));
  await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1));
  expect(mockRequest).toHaveBeenCalledWith(`/couples/${coupleId}/notes`, expect.objectContaining({ method: 'POST', body: { content: '  Ma note\n\nAvec ses espaces.  ' } }));
  expect(mockDisable).toHaveBeenCalled();
});
test('an ambiguous deposit freezes its body and retries the same operation instead of creating a second note', async () => {
  mockRequest.mockRejectedValueOnce(new ApiFailure('NETWORK_UNAVAILABLE')).mockResolvedValueOnce(author('Texte original'));
  await render(editor());
  await fireEvent.changeText(screen.getByLabelText('Texte de ta note'), 'Texte original');
  await userEvent.setup().press(screen.getByRole('button', { name: 'Déposer la note' }));
  await waitFor(() => expect(screen.getByLabelText('Texte de ta note')).toHaveProp('editable', false));
  const first = mockRequest.mock.calls[0][1];
  expect(first.body.content).toBe('Texte original');
  await userEvent.setup().press(screen.getByRole('button', { name: 'Réessayer l’enregistrement' }));
  await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(2));
  expect(mockRequest.mock.calls[1][1]).toEqual(first);
  await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1));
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
  const delayed = deferred<unknown>(); mockRequest.mockReturnValue(delayed.promise);
  const rendered = await render(editor());
  await fireEvent.changeText(screen.getByLabelText('Texte de ta note'), 'Ancienne session');
  await userEvent.setup().press(screen.getByRole('button', { name: 'Déposer la note' }));
  mockGeneration = 2;
  await rendered.rerender(editor());
  // Its canonical bootstrap has not authorized the new session: no leave prevention.
  expect(mockPrevented).toBe(false);
  await act(async () => delayed.resolve(author()));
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
