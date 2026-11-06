import { QueryClient, QueryClientProvider as MockQueryProvider, onlineManager } from '@tanstack/react-query';
import { act, fireEvent, waitFor } from '@testing-library/react-native';
import type { Bootstrap, DiscussionResponse } from '@unsaid/contracts';
import { renderRouter, screen } from 'expo-router/testing-library';
import { useSyncExternalStore as mockUseSyncExternalStore, type PropsWithChildren } from 'react';
import { Text } from 'react-native';
import { ApiFailure } from '../src/api/client';
import RootLayout from '../src/app/_layout';
import DiscussionRoute from '../src/app/discussion';
import { clearPrivateNoteQueries } from '../src/features/notes/data';
import { author, bootstrap as fixture, coupleId, deferred, noteId, now, otherCouple, partner } from './notes-fixtures';

// Real route, guards, query/schema and screen; only external auth/network/font
// boundaries are replaced. These synthetic fixtures are not native evidence.
jest.unmock('expo-router');
jest.mock('@expo-google-fonts/plus-jakarta-sans', () => ({ useFonts: () => [true, null] }));
jest.mock('expo-splash-screen', () => ({ preventAutoHideAsync: async () => undefined, hideAsync: async () => undefined }));
jest.mock('../src/features/notes/realtime', () => ({ useNotesRealtime: () => undefined }));
const mockListeners = new Set<() => void>();
const mockRequest = jest.fn();
let mockSnapshot = { status: 'signedIn', generation: 1 };
let mockBootstrap: Bootstrap = fixture;
let mockClient: QueryClient;
const mockSession = { snapshot: () => mockSnapshot, request: mockRequest };
const mockOutbox = { revision: () => 0, allows: () => true };
jest.mock('../src/auth/provider', () => ({
  AppProvider: ({ children }: PropsWithChildren) => <MockQueryProvider client={mockClient}>{children}</MockQueryProvider>,
  useAuth: () => ({ snapshot: { ...mockUseSyncExternalStore((listener) => { mockListeners.add(listener); return () => { mockListeners.delete(listener); }; }, () => mockSnapshot), accountId: mockBootstrap.self.id }, session: mockSession, outbox: mockOutbox, initialReady: true, initialError: null }),
  useBootstrap: () => ({ data: mockBootstrap, error: null, refetch: jest.fn() }),
}));
const discussionId = '7c6373b3-4aa4-4d4c-91a3-b97aff41a629';
const key = (generation = 1) => ['discussion', generation, coupleId, discussionId];
const route = `/discussion?coupleId=${coupleId}&discussionId=${discussionId}`;
const routes = { _layout: RootLayout, index: () => <Text>Bienvenue</Text>, email: () => <Text>E-mail</Text>, otp: () => <Text>OTP</Text>, profile: () => <Text>Profil</Text>, connection: () => <Text>Liaison</Text>, space: () => <Text>Espace</Text>, note: () => <Text>Éditeur</Text>, discussion: DiscussionRoute };
function response(ownership: 'AUTHOR' | 'PARTNER' = 'PARTNER', content = 'Un texte partagé.\nSa seconde ligne reste entière.'): DiscussionResponse {
  const note = ownership === 'AUTHOR'
    ? { ...author(content, 2).note, visibility: 'SHARED' as const, discussionId, revealAt: now }
    : { ...partner, visibility: 'SHARED' as const, version: 2, discussionId, revealAt: now, excerpt: 'Un texte partagé.', content };
  return { coupleId, version: 2, serverNow: now, discussion: { id: discussionId, noteId, createdAt: now, openedAt: now, note } };
}
async function changeSession(status: string, generation: number, bootstrap = mockBootstrap) {
  await act(async () => {
    mockSnapshot = { status, generation }; mockBootstrap = bootstrap;
    mockClient.setQueryData(['bootstrap', generation], bootstrap);
    mockListeners.forEach(listener => listener());
  });
}
beforeEach(() => {
  mockRequest.mockReset(); mockSnapshot = { status: 'signedIn', generation: 1 }; mockBootstrap = fixture;
  onlineManager.setOnline(true);
  mockClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  // The auth boundary above replaces the bootstrap observer, so retain its
  // canonical cache explicitly while discussion queries use production gcTime.
  mockClient.setQueryDefaults(['bootstrap'], { gcTime: Infinity });
  mockClient.setQueryData(['bootstrap', 1], fixture);
});
afterEach(() => { mockClient.clear(); onlineManager.setOnline(true); });

test.each(['AUTHOR', 'PARTNER'] as const)('loads the full %s text from the scoped response, with the correct side and no message composer', async ownership => {
  const pending = deferred<DiscussionResponse>(); mockRequest.mockReturnValue(pending.promise);
  await renderRouter(routes, { initialUrl: route });
  expect(screen.getByLabelText('Ouverture de la discussion')).toBeVisible();
  expect(screen.queryByTestId('shared-note-content')).not.toBeOnTheScreen();
  const result = response(ownership);
  await act(async () => pending.resolve(result));
  await waitFor(() => expect(screen.getByTestId('shared-note-content')).toHaveProp('children', result.discussion.note.content));
  expect(screen.getByTestId('shared-note-content').parent).toHaveStyle({ alignSelf: ownership === 'AUTHOR' ? 'flex-end' : 'flex-start' });
  expect(screen.getByText('Soleil')).toBeVisible();
  expect(screen.getByText('S')).toBeVisible();
  expect(screen.queryByLabelText('Ouverture de la discussion')).not.toBeOnTheScreen();
  expect(screen.queryByRole('textbox')).not.toBeOnTheScreen();
  expect(mockRequest).toHaveBeenCalledTimes(1);
  expect(mockRequest).toHaveBeenCalledWith(`/couples/${coupleId}/discussions/${discussionId}`);
});

test('the discussion uses the Figma Aujourd’hui separator for a note opened on the current local day', async () => {
  const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.parse(now));
  try {
    mockRequest.mockResolvedValue(response());
    await renderRouter(routes, { initialUrl: route });
    await waitFor(() => expect(screen.getByText('Aujourd’hui')).toBeVisible());
    expect(screen.getByTestId('shared-note-content')).toBeVisible();
  } finally { clock.mockRestore(); }
});

test('a rejected read offers a real retry and renders only its successful response', async () => {
  mockRequest.mockRejectedValueOnce(new ApiFailure('REQUEST_FAILED', 400)).mockResolvedValueOnce(response());
  await renderRouter(routes, { initialUrl: route });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Réessayer' })).toBeVisible());
  expect(screen.queryByTestId('shared-note-content')).not.toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: 'Réessayer' }));
  await waitFor(() => expect(screen.getByTestId('shared-note-content')).toBeVisible());
  expect(mockRequest).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
});

test('a temporary failed read stays contextual and reconnecting rereads the real endpoint', async () => {
  mockRequest.mockRejectedValueOnce(new ApiFailure('NETWORK_UNAVAILABLE')).mockResolvedValueOnce(response());
  await renderRouter(routes, { initialUrl: route });
  await waitFor(() => expect(screen.getByText('Cette discussion est disponible en ligne.')).toBeVisible());
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  await act(async () => onlineManager.setOnline(false));
  await act(async () => onlineManager.setOnline(true));
  await waitFor(() => expect(screen.getByTestId('shared-note-content')).toBeVisible());
  expect(mockRequest).toHaveBeenCalledTimes(2);
});

test.each(['DISCUSSION_UNAVAILABLE', 'COUPLE_ACCESS_REVOKED', 'COUPLE_NOT_READY', 'SESSION_REVOKED'] as const)('a %s response hides cached text and returns to the notes', async code => {
  mockClient.setQueryData(key(), response());
  mockRequest.mockRejectedValue(new ApiFailure(code, code === 'DISCUSSION_UNAVAILABLE' ? 404 : code === 'SESSION_REVOKED' ? 401 : 403));
  await renderRouter(routes, { initialUrl: route });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Revenir aux notes' })).toBeVisible());
  expect(screen.queryByTestId('shared-note-content')).not.toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: 'Revenir aux notes' }));
  expect(screen).toHavePathname('/space');
});

test.each(['couple', 'discussion', 'hidden-partner'] as const)('rejects an inconsistent %s response without displaying its content', async mismatch => {
  const value = response();
  if (mismatch === 'couple') value.coupleId = otherCouple;
  else if (mismatch === 'discussion') value.discussion.id = noteId;
  else (value.discussion.note as { visibility: string }).visibility = 'SCHEDULED';
  mockRequest.mockResolvedValue(value);
  await renderRouter(routes, { initialUrl: route });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Réessayer' })).toBeVisible());
  expect(mockClient.getQueryState(key())?.error).toMatchObject({ code: 'INVALID_RESPONSE' });
  expect(screen.queryByTestId('shared-note-content')).not.toBeOnTheScreen();
  expect(mockClient.getQueryData(key())).toBeUndefined();
});

test.each([
  '/discussion',
  `/discussion?coupleId=invalid&discussionId=${discussionId}`,
  `/discussion?coupleId=${coupleId}&discussionId=invalid`,
  `/discussion?coupleId=${otherCouple}&discussionId=${discussionId}`,
])('the real route rejects %s before any discussion request', async initialUrl => {
  await renderRouter(routes, { initialUrl });
  expect(screen).toHavePathname('/space');
  expect(mockRequest).not.toHaveBeenCalled();
});

test.each(['session', 'gate', 'couple'] as const)('a %s change removes an open discussion and prevents any late read from restoring it', async kind => {
  const pending = deferred<DiscussionResponse>();
  mockRequest.mockReturnValue(pending.promise); mockClient.setQueryData(key(), response());
  await renderRouter(routes, { initialUrl: route });
  expect(screen.getByTestId('shared-note-content')).toBeVisible();
  const changed = kind === 'gate' ? { ...fixture, gate: 'INVITATION' as const, couple: null }
    : kind === 'couple' ? { ...fixture, couple: { ...fixture.couple!, id: otherCouple } } : fixture;
  await changeSession(kind === 'session' ? 'signedOut' : 'signedIn', kind === 'session' ? 2 : 1, changed);
  await act(async () => pending.resolve(response('PARTNER', 'Une ancienne réponse privée')));
  expect(screen).toHavePathname(kind === 'session' ? '/' : kind === 'gate' ? '/connection' : '/space');
  expect(screen.queryByTestId('shared-note-content')).not.toBeOnTheScreen();
  expect(screen.queryByText('Une ancienne réponse privée')).not.toBeOnTheScreen();
  await waitFor(() => expect(mockClient.getQueryData(key())).toBeUndefined());
});

test('a response from the prior session cannot replace a newly loaded discussion', async () => {
  const prior = deferred<DiscussionResponse>();
  mockRequest.mockReturnValueOnce(prior.promise).mockResolvedValue(response('AUTHOR', 'Texte de la session actuelle'));
  await renderRouter(routes, { initialUrl: route });
  await changeSession('signedIn', 2);
  await waitFor(() => expect(screen.getByText('Texte de la session actuelle')).toBeVisible());
  await act(async () => prior.resolve(response('PARTNER', 'Ancienne réponse à ignorer')));
  expect(screen.getByText('Texte de la session actuelle')).toBeVisible();
  expect(screen.queryByText('Ancienne réponse à ignorer')).not.toBeOnTheScreen();
  expect(mockClient.getQueryData(key(2))).toMatchObject({ discussion: { note: { content: 'Texte de la session actuelle' } } });
  await waitFor(() => expect(mockClient.getQueryData(key(1))).toBeUndefined());
});

test('purging an observed discussion removes its displayed content while bootstrap is still cached', async () => {
  mockRequest.mockResolvedValue(response());
  await renderRouter(routes, { initialUrl: route });
  await waitFor(() => expect(screen.getByTestId('shared-note-content')).toBeVisible());
  await act(async () => {
    clearPrivateNoteQueries(mockClient);
  });
  expect(mockClient.getQueryData(['bootstrap', 1])).toEqual(fixture);
  expect(mockClient.getQueryData(key())).toBeUndefined();
  await waitFor(() => expect(screen.queryByTestId('shared-note-content')).not.toBeOnTheScreen());
});
