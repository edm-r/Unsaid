import { QueryClient, useQueryClient, type Query } from '@tanstack/react-query';
import type { NoteCard } from '@unsaid/contracts';
import { act, fireEvent, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { Dimensions, Text } from 'react-native';
import { AppProvider, useAuth, useBootstrap } from '../src/auth/provider';
import { ApiFailure } from '../src/api/client';
import SpaceScreen from '../src/app/space';
import { author, bootstrap, coupleId, deferred, now, operationId, page } from './notes-fixtures';

const mockTransport = jest.fn();
let mockPending: import('../src/features/outbox/types').PendingNote[] = [];
let mockOnline = true;
let mockOutboxFailure: string | null = null;
let mockKnownCards: NoteCard[] = [];
jest.mock('../src/features/outbox/provider', () => ({ OutboxProvider: ({ children }: { children: import('react').ReactNode }) => children, useOutbox: () => ({ pendingNotes: mockPending, enqueueNote: jest.fn(), ready: true, online: mockOnline, failure: mockOutboxFailure }) }));
jest.mock('../src/api/client', () => ({ ...jest.requireActual('../src/api/client'), createTransport: () => (...args: unknown[]) => mockTransport(...args) }));
jest.mock('@react-native-community/netinfo', () => ({ configure: jest.fn(), addEventListener: () => jest.fn(), fetch: async () => ({ isConnected: true, isInternetReachable: true }) }));
jest.mock('../src/features/outbox/storage-native', () => ({ getOutboxStorage: async () => ({ list: async () => [], saveBootstrap: async () => undefined, loadBootstrap: async () => null,
  listDiscussions: async () => ({ items: mockKnownCards, nextCursor: null }),
  purgeDiscussion: async () => undefined, listVoiceCleanup: async () => [],
}) }));
jest.mock('../src/features/discussions/voice-native', () => ({ purgeVoiceScopeAsync: async () => undefined, removeVoiceAsync: async () => undefined,
  readVoiceRangeAsync: jest.fn(), listDurableVoicesAsync: async () => [],
}));
jest.mock('expo-network', () => ({ addNetworkStateListener: () => ({ remove: jest.fn() }), getNetworkStateAsync: async () => ({ isConnected: true, isInternetReachable: true }) }));
let client: QueryClient;
const observedQueries = new Set<Query>();
let auth: ReturnType<typeof useAuth>;
let bootstrapError: ApiFailure | undefined;
let notesError: ApiFailure | undefined;
let view: Awaited<ReturnType<typeof render>>;
const values = new Map<string, string>();
const notesPath = `/couples/${coupleId}/notes?limit=20`;
const originalWindow = Dimensions.get('window');
function ReadySpace() {
  const currentClient = useQueryClient(); const currentAuth = useAuth();
  useEffect(() => { client = currentClient; auth = currentAuth; }, [currentClient, currentAuth]);
  useEffect(() => {
    currentClient.setQueryDefaults(['bootstrap'], { gcTime: 0 });
    for (const query of currentClient.getQueryCache().getAll()) observedQueries.add(query);
    return currentClient.getQueryCache().subscribe(event => { if (event.type === 'added') observedQueries.add(event.query); });
  }, [currentClient]);
  const query = useBootstrap();
  return query.data?.gate === 'READY' ? <SpaceScreen /> : <Text>Chargement de votre espace</Text>;
}
beforeEach(() => {
  bootstrapError = undefined; notesError = undefined; mockPending = []; mockOnline = true; mockOutboxFailure = null; mockKnownCards = [];
  values.clear(); values.set('unsaid.v3.session', JSON.stringify({ refreshToken: 'R'.repeat(43) }));
  jest.spyOn(SecureStore, 'getItemAsync').mockImplementation(async (key) => values.get(key) ?? null);
  jest.spyOn(SecureStore, 'setItemAsync').mockImplementation(async (key, value) => { values.set(key, value); });
  jest.spyOn(SecureStore, 'deleteItemAsync').mockImplementation(async (key) => { values.delete(key); });
  mockTransport.mockReset().mockImplementation(async (path: string) => {
    if (path === '/auth/session/refresh') return { accessToken: 'A'.repeat(43), refreshToken: 'R'.repeat(43),
      serverNow: new Date().toISOString(), accessExpiresAt: new Date(Date.now() + 300_000).toISOString(), refreshExpiresAt: new Date(Date.now() + 86400_000).toISOString() };
    if (path === '/me/bootstrap') { if (bootstrapError) throw bootstrapError; return bootstrap; }
    if (path === notesPath) {
      if (notesError) throw notesError;
      const { content: _privateContent, ...card } = author().note;
      return page([card], 1);
    }
    throw Error('Unexpected test transport path');
  });
});
afterEach(async () => { await act(async () => { await client?.cancelQueries(); await auth?.session.forget(); }); await view?.unmount(); await act(async () => { client?.clear(); for (const query of observedQueries) query.destroy(); observedQueries.clear(); Dimensions.set({ window: originalWindow }); }); jest.restoreAllMocks(); });
async function openSpace() {
  view = await render(<AppProvider><ReadySpace /></AppProvider>);
  await screen.findByText('Ces mots restent privés.');
}

test('temporary API and network failures keep cached cards without an alert or retry action', async () => {
  await openSpace();
  bootstrapError = new ApiFailure('NETWORK_UNAVAILABLE'); notesError = new ApiFailure('SERVICE_UNAVAILABLE', 503);
  await act(async () => { await client.refetchQueries(); });
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Actualiser l’espace' })).not.toBeOnTheScreen();
  expect(screen.getByText('Ces mots restent privés.')).toBeVisible();
  bootstrapError = undefined; notesError = undefined; mockTransport.mockClear();
  await fireEvent(screen.getByTestId('notes-list'), 'refresh');
  await waitFor(() => expect(mockTransport.mock.calls.map(([path]) => path)).toEqual(expect.arrayContaining(['/me/bootstrap', notesPath])));
  await waitFor(() => expect(screen.getByTestId('notes-list')).toHaveProp('refreshing', false));
});

test('an empty in-memory list can open a previously consulted encrypted thread during an outage', async () => {
  const discussionId = '7c6373b3-4aa4-4d4c-91a3-b97aff41a629';
  const { content: _body, ...card } = author('Une discussion consultée', 2).note;
  mockKnownCards = [{ ...card, visibility: 'SHARED', discussionId, revealAt: now }];
  mockOnline = false; notesError = new ApiFailure('NETWORK_UNAVAILABLE');
  view = await render(<AppProvider><ReadySpace /></AppProvider>);
  await waitFor(() => expect(screen.getByText('Discussion ouverte')).toBeVisible());
  expect(client.getQueryData(['notes', auth.session.snapshot().generation, coupleId])).toBeUndefined();
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  const open = screen.getByRole('button', { name: 'Ouvrir la discussion avec Soleil' });
  expect(open).toBeEnabled(); await userEvent.setup().press(open);
  expect(router.push).toHaveBeenCalledWith({ pathname: '/discussion', params: { coupleId, discussionId } });
});

test('a canonical thread refusal removes the origin excerpt and a late collection cannot restore it offline', async () => {
  const discussionId = '7c6373b3-4aa4-4d4c-91a3-b97aff41a629';
  const original = mockTransport.getMockImplementation()!;
  const { content: _body, ...base } = author('Extrait à retirer', 2).note;
  const card = { ...base, visibility: 'SHARED' as const, discussionId, revealAt: now };
  const late = deferred<ReturnType<typeof page>>(); let delayed = false;
  mockTransport.mockImplementation(async (path, options) => path === notesPath ? delayed ? late.promise : page([card], 2) : original(path, options));
  view = await render(<AppProvider><ReadySpace /></AppProvider>);
  await screen.findByText('Extrait à retirer');
  delayed = true;
  let fetching!: Promise<void>;
  await act(async () => { fetching = client.refetchQueries({ queryKey: ['notes'] }); });
  await act(async () => { await auth.outbox.handleDiscussionFailure(new ApiFailure('DISCUSSION_UNAVAILABLE', 404), discussionId, auth.outbox.scope(), auth.outbox.revision()); });
  expect(auth.outbox.allowsDiscussion(discussionId)).toBe(false);
  expect(JSON.stringify(client.getQueryData(['notes', auth.session.snapshot().generation, coupleId]))).not.toContain('Extrait à retirer');
  await waitFor(() => expect(screen.queryByText('Extrait à retirer')).not.toBeOnTheScreen());
  mockOnline = false;
  await act(async () => { late.resolve(page([card], 3)); await fetching; });
  await waitFor(() => expect(screen.queryByText('Extrait à retirer')).not.toBeOnTheScreen());
  expect(JSON.stringify(client.getQueryData(['notes', auth.session.snapshot().generation, coupleId]))).not.toContain('Extrait à retirer');
});

test('permanent distinct errors stay visible and one refresh recovers both queries', async () => {
  await openSpace();
  bootstrapError = new ApiFailure('INVALID_RESPONSE'); notesError = new ApiFailure('NOTE_UNAVAILABLE', 404);
  await act(async () => { await client.refetchQueries(); });
  await screen.findByText('Cette note n’est plus accessible. Retrouve tes notes dans votre espace.');
  expect(screen.getByText('La demande n’a pas abouti. Réessaie.')).toBeVisible();
  bootstrapError = undefined; notesError = undefined; mockTransport.mockClear();
  await userEvent.setup().press(screen.getByRole('button', { name: 'Actualiser l’espace' }));
  await waitFor(() => expect(screen.queryAllByRole('alert')).toHaveLength(0));
  expect(mockTransport.mock.calls.map(([path]) => path)).toEqual(expect.arrayContaining(['/me/bootstrap', notesPath]));
});

test('a pending deposit appears immediately without a server ID, then an author acknowledgement replaces it even before outbox cleanup', async () => {
  mockPending = [{ operationId: '7c6373b3-4aa4-4d4c-91a3-b97aff41a63a', coupleId, content: 'Local et privé', excerpt: 'Local et privé', createdAt: now, state: 'PENDING' }];
  mockOnline = false;
  await openSpace();
  expect(screen.getByText('Local et privé')).toBeVisible();
  expect(screen.getByRole('image', { name: 'En attente de connexion' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Modifier ta note : Local et privé' })).not.toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Écrire une note' })).toBeEnabled();
  mockPending = [{ ...mockPending[0], operationId }];
  await view.rerender(<AppProvider><ReadySpace /></AppProvider>);
  expect(screen.queryByRole('image', { name: 'En attente de connexion' })).not.toBeOnTheScreen();
  expect(screen.queryByText('Local et privé')).not.toBeOnTheScreen();
  expect(screen.getByText('Ces mots restent privés.')).toBeVisible();
});

test('a definitive outbox failure is shown even when the network is unavailable', async () => {
  mockOutboxFailure = 'Une note n’a pas pu être envoyée car votre lien a changé.';
  await openSpace();
  notesError = new ApiFailure('NETWORK_UNAVAILABLE');
  await act(async () => { await client.refetchQueries(); });
  expect(screen.getByRole('alert')).toHaveTextContent(mockOutboxFailure);
});

test('large text keeps the brand graphic intact while the space content continues scaling', async () => {
  await act(async () => Dimensions.set({ window: { ...originalWindow, fontScale: 2 } }));
  await openSpace();
  expect(screen.getByRole('image', { name: 'Unsaid, votre espace' })).toBeVisible();
  expect(screen.getByText('unsaid')).toHaveProp('allowFontScaling', false);
  expect(screen.getByText('D')).toHaveProp('maxFontSizeMultiplier', 1.5);
  expect(screen.getByText('S')).toHaveProp('maxFontSizeMultiplier', 1.5);
  const title = screen.getByText('Des mots\npour vous deux.');
  expect(title.props.allowFontScaling).not.toBe(false);
  expect(title.props.maxFontSizeMultiplier).toBeUndefined();
  await userEvent.setup().press(screen.getByRole('button', { name: 'Notre espace, ouvrir le profil' }));
  expect(router.push).toHaveBeenCalledWith('/profile');
});

test('explicit sharing retries its uncertain operation once and opens the confirmed discussion', async () => {
  const original = mockTransport.getMockImplementation()!;
  const discussionId = '7c6373b3-4aa4-4d4c-91a3-b97aff41a629';
  const writes: { key: string; body: unknown }[] = [];
  mockTransport.mockImplementation(async (path: string, options: { key: string; body: unknown }) => {
    if (path.endsWith('/share')) {
      writes.push(options);
      if (writes.length === 1) throw new ApiFailure('NETWORK_UNAVAILABLE');
      return { ...author(), version: 2, note: { ...author().note, version: 2, visibility: 'SHARED', discussionId, revealAt: now } };
    }
    return original(path, options);
  });
  await openSpace();
  await userEvent.setup().press(screen.getByRole('button', { name: 'Partager ta note' }));
  await userEvent.setup().press(screen.getByRole('button', { name: 'Partager maintenant' }));
  await screen.findByText('Connexion indisponible. Vérifie ton réseau et réessaie.');
  expect(router.push).not.toHaveBeenCalled();
  await userEvent.setup().press(screen.getByRole('button', { name: 'Partager maintenant' }));
  await waitFor(() => expect(router.push).toHaveBeenCalledWith({ pathname: '/discussion', params: { coupleId, discussionId } }));
  expect(writes).toHaveLength(2);
  expect(writes[1]).toEqual(writes[0]);
  expect(writes[0].body).toEqual({ expectedVersion: 1 });
});

test('a scheduled mutation keeps its confirmation mounted after the cached card changes', async () => {
  const original = mockTransport.getMockImplementation()!;
  const writes: { key: string; body: { expectedVersion: number; revealAt: string } }[] = [];
  mockTransport.mockImplementation(async (path: string, options: typeof writes[number]) => {
    if (path.endsWith('/schedule')) {
      writes.push(options);
      return { ...author(), version: 2, note: { ...author().note, version: 2, visibility: 'SCHEDULED', discussionId: '7c6373b3-4aa4-4d4c-91a3-b97aff41a629', revealAt: options.body.revealAt } };
    }
    return original(path, options);
  });
  await openSpace();
  await userEvent.setup().press(screen.getByRole('button', { name: 'Partager ta note' }));
  await userEvent.setup().press(screen.getByRole('button', { name: 'Programmer le partage' }));
  await userEvent.setup().press(screen.getByRole('button', { name: 'Programmer le partage' }));
  await screen.findByText('Le partage est programmé');
  expect(writes).toHaveLength(1);
  expect(writes[0].body.expectedVersion).toBe(1);
  expect(router.push).not.toHaveBeenCalled();
  await userEvent.setup().press(screen.getAllByRole('button', { name: 'Fermer' })[0]);
  await screen.findByText('Prévu');
  expect(screen.queryByRole('button', { name: 'Partager ta note' })).not.toBeOnTheScreen();
});
