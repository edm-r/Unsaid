import { QueryClient, QueryClientProvider as MockQueryProvider } from '@tanstack/react-query';
import { fireEvent } from '@testing-library/react-native';
import { act, renderRouter, screen, testRouter } from 'expo-router/testing-library';
import { useSyncExternalStore as mockUseSyncExternalStore, type PropsWithChildren } from 'react';
import { Alert, Text } from 'react-native';
import RootLayout from '../src/app/_layout';
import NoteRoute from '../src/app/note';
import { bootstrap as fixture, coupleId } from './notes-fixtures';

jest.unmock('expo-router');
jest.mock('@expo-google-fonts/plus-jakarta-sans', () => ({ useFonts: () => [true, null] }));
jest.mock('expo-splash-screen', () => ({ preventAutoHideAsync: async () => undefined, hideAsync: async () => undefined }));
jest.mock('../src/features/notes/realtime', () => ({ useNotesRealtime: () => undefined }));
const mockListeners = new Set<() => void>();
let mockSnapshot = { status: 'signedIn', generation: 1 };
let mockBootstrap = fixture;
let mockClient: QueryClient;
const mockSession = { snapshot: () => mockSnapshot, request: jest.fn() };
const mockEnvironment = { online: true };
const mockOutbox = { subscribe: () => () => undefined, snapshot: () => mockEnvironment, separationPending: () => false, revision: () => 0, allows: () => true };
jest.mock('../src/features/outbox/provider', () => ({ useOutbox: () => ({ pendingNotes: [], ready: true, online: true, failure: null, enqueueNote: jest.fn() }) }));
jest.mock('../src/auth/provider', () => ({
  AppProvider: ({ children }: PropsWithChildren) => <MockQueryProvider client={mockClient}>{children}</MockQueryProvider>,
  useAuth: () => ({ snapshot: { ...mockUseSyncExternalStore((listener) => { mockListeners.add(listener); return () => { mockListeners.delete(listener); }; }, () => mockSnapshot), accountId: mockBootstrap.self.id }, session: mockSession, outbox: mockOutbox, initialReady: true, initialError: null }),
  useBootstrap: () => ({ data: mockBootstrap, error: null, refetch: jest.fn() }),
}));
const routes = { _layout: RootLayout, index: () => <Text>Bienvenue</Text>, email: () => <Text>E-mail</Text>, otp: () => <Text>OTP</Text>, profile: () => <Text>Profil</Text>, connection: () => <Text>Liaison</Text>, space: () => <Text>Espace</Text>, note: NoteRoute };
beforeEach(() => { mockSnapshot = { status: 'signedIn', generation: 1 }; mockBootstrap = fixture; mockClient = new QueryClient(); mockClient.setQueryData(['bootstrap', 1], fixture); });
afterEach(() => { mockClient.clear(); jest.restoreAllMocks(); });

test('the real navigator confirms abandonment, cancels it, then leaves without retaining the draft', async () => {
  const alert = jest.spyOn(Alert, 'alert');
  await renderRouter(routes, { initialUrl: '/space' });
  await testRouter.push(`/note?coupleId=${coupleId}`);
  await fireEvent.changeText(screen.getByLabelText('Texte de ta note'), 'Brouillon en mémoire');
  await testRouter.back();
  expect(screen).toHavePathname('/note');
  expect(alert).toHaveBeenCalledWith('Abandonner les modifications ?', expect.any(String), expect.any(Array));
  expect(screen.getByLabelText('Texte de ta note')).toHaveProp('value', 'Brouillon en mémoire');
  await act(async () => alert.mock.calls[0][2]!.find((button) => button.text === 'Abandonner')!.onPress?.());
  expect(screen).toHavePathname('/space');
  await testRouter.push(`/note?coupleId=${coupleId}`);
  expect(screen.getByLabelText('Texte de ta note')).toHaveProp('value', '');
  expect(mockSession.request).not.toHaveBeenCalled();
});
test.each(['session', 'gate'] as const)('a forced %s revocation bypasses dirty-editor confirmation and removes private text', async (kind) => {
  const alert = jest.spyOn(Alert, 'alert');
  await renderRouter(routes, { initialUrl: `/note?coupleId=${coupleId}` });
  await fireEvent.changeText(screen.getByLabelText('Texte de ta note'), 'Ne doit jamais rester visible');
  await act(async () => {
    if (kind === 'session') mockSnapshot = { status: 'signedOut', generation: 2 };
    else { mockBootstrap = { ...fixture, gate: 'INVITATION', couple: null }; mockSnapshot = { ...mockSnapshot }; }
    mockClient.setQueryData(['bootstrap', mockSnapshot.generation], mockBootstrap);
    mockListeners.forEach((listener) => listener());
  });
  expect(screen).toHavePathname(kind === 'session' ? '/' : '/connection');
  expect(screen.queryByLabelText('Texte de ta note')).not.toBeOnTheScreen();
  expect(alert).not.toHaveBeenCalled();
});
