import { QueryClient, QueryClientProvider as MockQueryProvider } from '@tanstack/react-query';
import type { Bootstrap } from '@unsaid/contracts';
import { useSyncExternalStore as mockUseSyncExternalStore, type PropsWithChildren } from 'react';
import { Text } from 'react-native';
import { act, renderRouter, screen, testRouter } from 'expo-router/testing-library';
import { router } from 'expo-router';
import RootLayout from '../src/app/_layout';
import ConnectionScreen from '../src/app/connection';

// Exercise the real SDK 58 navigator; the other screen tests mock imperative routing.
jest.unmock('expo-router');
jest.mock('@expo-google-fonts/plus-jakarta-sans', () => ({ useFonts: () => [true, null] }));
jest.mock('expo-splash-screen', () => ({ preventAutoHideAsync: async () => undefined, hideAsync: async () => undefined }));
jest.mock('../src/features/notes/realtime', () => ({ useNotesRealtime: () => undefined }));

const mockListeners = new Set<() => void>();
let mockClient: QueryClient;
let mockPending = false;
let mockEnvironment = { online: true };
const mockOutbox = { subscribe: (listener: () => void) => { mockListeners.add(listener); return () => { mockListeners.delete(listener); }; }, snapshot: () => mockEnvironment, separationPending: () => mockPending };
let mockAuth = { initialReady: true, initialError: null, snapshot: { status: 'signedIn', generation: 1, accountId: 'self' }, session: { request: jest.fn(), snapshot: (): { status: string; generation: number; accountId: string } => mockAuth.snapshot }, outbox: mockOutbox };
let mockBootstrap: Bootstrap;
jest.mock('../src/auth/provider', () => ({
  AppProvider: ({ children }: PropsWithChildren) => <MockQueryProvider client={mockClient}>{children}</MockQueryProvider>,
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
    mockClient.setQueryData(['bootstrap', mockAuth.snapshot.generation], mockBootstrap);
    mockAuth = { ...mockAuth, snapshot: { ...mockAuth.snapshot, status } };
    mockListeners.forEach((listener) => listener());
  });
}

beforeEach(() => {
  mockClient = new QueryClient(); mockPending = false; mockEnvironment = { online: true };
  mockAuth = { ...mockAuth, snapshot: { status: 'signedIn', generation: 1, accountId: 'self' } };
  mockBootstrap = { serverNow: new Date().toISOString(), version: 1, self: { id: 'self', email: 'test@example.test' }, gate: 'INVITATION', invitation: { code: 'ABC123' }, couple: null };
  mockClient.setQueryData(['bootstrap', 1], mockBootstrap);
});
afterEach(() => mockClient.clear());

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
  mockAuth = { ...mockAuth, snapshot: { status: 'signedOut', generation: 1, accountId: 'self' } };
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

const firstCouple = '11111111-1111-4111-8111-111111111111';
const nextCouple = '22222222-2222-4222-8222-222222222222';
function linked(coupleId: string): Bootstrap {
  return { ...mockBootstrap, gate: 'READY', invitation: null, separation: null, couple: { id: coupleId, status: 'ACTIVE', partner: { id: 'partner' }, givenNickname: { value: 'Soleil', version: 1 }, receivedNickname: { value: 'Lune' } } };
}
async function canonical(next: Bootstrap) {
  await act(async () => {
    mockBootstrap = next; mockClient.setQueryData(['bootstrap', 1], next); mockAuth = { ...mockAuth };
    mockListeners.forEach(listener => listener());
  });
}

test('same-couple versions preserve Profile but READY A to READY B resets its private history', async () => {
  mockBootstrap = linked(firstCouple); mockClient.setQueryData(['bootstrap', 1], mockBootstrap);
  await renderRouter(routes, { initialUrl: '/space' }); await testRouter.push('/profile');
  await canonical({ ...mockBootstrap, version: 2 });
  expect(screen).toHavePathname('/profile'); expect(testRouter.canGoBack()).toBe(true);
  await canonical({ ...linked(nextCouple), version: 3 });
  expect(screen).toHavePathname('/space'); expect(testRouter.canGoBack()).toBe(false);
});

test('canonical separation resets to the real new code and retains the authenticated session', async () => {
  mockBootstrap = linked(firstCouple); mockClient.setQueryData(['bootstrap', 1], mockBootstrap);
  await renderRouter(routes, { initialUrl: '/space' }); await testRouter.push('/profile');
  await canonical({ ...mockBootstrap, version: 2, gate: 'INVITATION', couple: null, invitation: { code: 'B7M4R8' }, separation: { coupleId: firstCouple, endedAt: '2026-11-25T22:00:00Z' } });
  expect(screen).toHavePathname('/connection'); expect(screen.getByText('B7M4R8')).toBeVisible();
  expect(screen.getByText('Un nouveau départ,\nà ton rythme.')).toBeVisible();
  expect(mockAuth.snapshot).toMatchObject({ status: 'signedIn', generation: 1, accountId: 'self' });
  expect(testRouter.canGoBack()).toBe(false); expect(mockAuth.session.request).not.toHaveBeenCalled();
});

test('unknown separation suspends private routes while retaining the current Profile for GET recovery', async () => {
  mockBootstrap = linked(firstCouple); mockClient.setQueryData(['bootstrap', 1], mockBootstrap);
  await renderRouter(routes, { initialUrl: '/space' }); await testRouter.push('/profile');
  await act(async () => { mockPending = true; mockEnvironment = { online: true }; mockListeners.forEach(listener => listener()); });
  expect(screen).toHavePathname('/profile');
  await act(async () => { router.push('/space'); }); expect(screen).toHavePathname('/profile');
  await act(async () => { mockPending = false; mockEnvironment = { online: true }; mockListeners.forEach(listener => listener()); });
  expect(screen).toHavePathname('/profile'); expect(mockAuth.snapshot.generation).toBe(1);
});
