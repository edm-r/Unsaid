import type { Bootstrap } from '@unsaid/contracts';
import { useSyncExternalStore as mockUseSyncExternalStore, type PropsWithChildren } from 'react';
import { Text } from 'react-native';
import { act, renderRouter, screen, testRouter } from 'expo-router/testing-library';
import RootLayout from '../src/app/_layout';
import ConnectionScreen from '../src/app/connection';

// Exercise the real SDK 58 navigator; the other screen tests mock imperative routing.
jest.unmock('expo-router');
jest.mock('@expo-google-fonts/plus-jakarta-sans', () => ({ useFonts: () => [true, null] }));
jest.mock('expo-splash-screen', () => ({ preventAutoHideAsync: async () => undefined, hideAsync: async () => undefined }));

const mockListeners = new Set<() => void>();
let mockAuth = { initialReady: true, initialError: null, snapshot: { status: 'signedIn', generation: 1 }, session: { request: jest.fn() } };
let mockBootstrap: Bootstrap;
jest.mock('../src/auth/provider', () => ({
  AppProvider: ({ children }: PropsWithChildren) => children,
  useAuth: () => mockUseSyncExternalStore((listener) => { mockListeners.add(listener); return () => { mockListeners.delete(listener); }; }, () => mockAuth),
  useBootstrap: () => ({ data: mockBootstrap, error: null, refetch: jest.fn() }),
  useApplyBootstrap: () => jest.fn(),
}));

const routes = {
  _layout: RootLayout,
  index: () => <Text>Bienvenue</Text>,
  email: () => <Text>Adresse e-mail</Text>,
  otp: () => <Text>Vérification</Text>,
  connection: ConnectionScreen,
  profile: () => <Text>Profil</Text>,
  space: () => <Text>Espace</Text>,
};

async function updateSession(status: 'signedIn' | 'signedOut', gate = mockBootstrap.gate) {
  await act(async () => {
    mockBootstrap = { ...mockBootstrap, gate, version: mockBootstrap.version + 1 };
    mockAuth = { ...mockAuth, snapshot: { ...mockAuth.snapshot, status } };
    mockListeners.forEach((listener) => listener());
  });
}

beforeEach(() => {
  mockAuth = { ...mockAuth, snapshot: { status: 'signedIn', generation: 1 } };
  mockBootstrap = { serverNow: new Date().toISOString(), version: 1, self: { id: 'self', email: 'test@example.test' }, gate: 'INVITATION', invitation: { code: 'ABC123' }, couple: null };
});

test('a restored invitation session opens its existing code, without generating another', async () => {
  await renderRouter(routes, { initialUrl: '/' });
  expect(screen).toHavePathname('/connection');
  expect(screen.getByText('TON CODE')).toBeVisible();
  expect(screen.getByText('ABC123')).toBeVisible();
  expect(mockAuth.session.request).not.toHaveBeenCalled();
});

test('a restored ready session opens its space directly', async () => {
  mockBootstrap = { ...mockBootstrap, gate: 'READY', invitation: null };
  await renderRouter(routes, { initialUrl: '/' });
  expect(screen).toHavePathname('/space');
});

test('successful authentication leaves the OTP route for the server-selected destination', async () => {
  mockAuth = { ...mockAuth, snapshot: { status: 'signedOut', generation: 1 } };
  await renderRouter(routes, { initialUrl: '/otp' });
  expect(screen).toHavePathname('/otp');
  await updateSession('signedIn');
  expect(screen).toHavePathname('/connection');
  expect(screen.getByText('TON CODE')).toBeVisible();
});

test('bootstrap updates preserve a deliberate profile visit and its back destination', async () => {
  await renderRouter(routes, { initialUrl: '/connection' });
  await testRouter.push('/profile');
  await updateSession('signedIn', 'READY');
  expect(screen).toHavePathname('/profile');
  await testRouter.back();
  expect(screen).toHavePathname('/connection');
  expect(screen.getByRole('button', { name: 'Ouvrir votre espace' })).toBeVisible();
});

test('a protected space link falls back to the unfinished connection', async () => {
  await renderRouter(routes, { initialUrl: '/space' });
  expect(screen).toHavePathname('/connection');
});

test('logging out from profile returns to welcome and removes authenticated history', async () => {
  await renderRouter(routes, { initialUrl: '/connection' });
  await testRouter.push('/profile');
  await updateSession('signedOut');
  expect(screen).toHavePathname('/');
  expect(testRouter.canGoBack()).toBe(false);
});
