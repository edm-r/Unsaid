import { QueryClient, useQueryClient } from '@tanstack/react-query';
import { act, fireEvent, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import { router } from 'expo-router';
import { Dimensions, Text } from 'react-native';
import { AppProvider, useAuth, useBootstrap } from '../src/auth/provider';
import { ApiFailure } from '../src/api/client';
import SpaceScreen from '../src/app/space';
import { author, bootstrap, coupleId, page } from './notes-fixtures';

const mockTransport = jest.fn();
jest.mock('../src/api/client', () => ({ ...jest.requireActual('../src/api/client'), createTransport: () => (...args: unknown[]) => mockTransport(...args) }));
jest.mock('expo-network', () => ({ addNetworkStateListener: () => ({ remove: jest.fn() }), getNetworkStateAsync: async () => ({ isConnected: true, isInternetReachable: true }) }));
let client: QueryClient;
let auth: ReturnType<typeof useAuth>;
let bootstrapError: ApiFailure | undefined;
let notesError: ApiFailure | undefined;
let view: Awaited<ReturnType<typeof render>>;
const values = new Map<string, string>();
const notesPath = `/couples/${coupleId}/notes?limit=20`;
const originalWindow = Dimensions.get('window');
function ReadySpace() {
  client = useQueryClient(); auth = useAuth();
  // The real provider defaults to five-minute inactive-cache retention. Do not
  // keep that timer alive after this isolated screen test has unmounted.
  client.setQueryDefaults(['bootstrap'], { gcTime: 0 });
  const query = useBootstrap();
  return query.data?.gate === 'READY' ? <SpaceScreen /> : <Text>Chargement de votre espace</Text>;
}
beforeEach(() => {
  bootstrapError = undefined; notesError = undefined;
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
afterEach(async () => { await act(async () => auth?.session.forget()); await view?.unmount(); client?.clear(); await act(async () => Dimensions.set({ window: originalWindow })); jest.restoreAllMocks(); });
async function openSpace() {
  view = await render(<AppProvider><ReadySpace /></AppProvider>);
  await screen.findByText('Ces mots restent privés.');
}

test('one network alert keeps cached cards and a manual retry refreshes both real queries', async () => {
  await openSpace();
  bootstrapError = new ApiFailure('NETWORK_UNAVAILABLE'); notesError = new ApiFailure('NETWORK_UNAVAILABLE');
  await act(async () => { await client.refetchQueries(); });
  await waitFor(() => expect(screen.getAllByText('Connexion indisponible. Vérifie ton réseau et réessaie.')).toHaveLength(1));
  expect(screen.getByText('Ces mots restent privés.')).toBeVisible();
  bootstrapError = undefined; notesError = undefined; mockTransport.mockClear();
  await userEvent.setup().press(screen.getByRole('button', { name: 'Actualiser l’espace' }));
  await waitFor(() => expect(screen.queryByRole('alert')).not.toBeOnTheScreen());
  expect(mockTransport.mock.calls.map(([path]) => path)).toEqual(expect.arrayContaining(['/me/bootstrap', notesPath]));
  expect(screen.getByText('Ces mots restent privés.')).toBeVisible();
});

test('distinct failures stay visible and pull-to-refresh recovers bootstrap and notes together', async () => {
  await openSpace();
  bootstrapError = new ApiFailure('SERVICE_UNAVAILABLE'); notesError = new ApiFailure('NETWORK_UNAVAILABLE');
  await act(async () => { await client.refetchQueries(); });
  await screen.findByText('Le service est momentanément indisponible. Réessaie dans un instant.');
  expect(screen.getByText('Connexion indisponible. Vérifie ton réseau et réessaie.')).toBeVisible();
  bootstrapError = undefined; notesError = undefined; mockTransport.mockClear();
  await fireEvent(screen.getByTestId('notes-list'), 'refresh');
  await waitFor(() => expect(screen.queryAllByRole('alert')).toHaveLength(0));
  expect(mockTransport.mock.calls.map(([path]) => path)).toEqual(expect.arrayContaining(['/me/bootstrap', notesPath]));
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
