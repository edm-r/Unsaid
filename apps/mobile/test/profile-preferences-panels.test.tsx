import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react-native';
import type { Bootstrap } from '@unsaid/contracts';
import { Stack } from 'expo-router';
import { renderRouter, screen, testRouter } from 'expo-router/testing-library';
import { useSyncExternalStore as mockUseSyncExternalStore, type PropsWithChildren } from 'react';
import { AccessibilityInfo, BackHandler, Platform, Text, View as MockView, type ModalProps } from 'react-native';
import ProfileScreen from '../src/app/profile';

jest.unmock('expo-router');

// Exercise real Profile/Sheet/router interactions; native focus, pixels and biometric
// prompts still require device validation. Only service state and the native boundary are doubled.
let mockBootstrap: Bootstrap;
let mockClient: QueryClient;
let mockProtectionBusy = false;
let mockActivityBusy = false;
let mockProtectionAccess: 'open' | 'closed' = 'open';
let mockProtectionVersion = 0;
const mockProtectionListeners = new Set<() => void>();
const mockSubscribeProtection = (listener: () => void) => { mockProtectionListeners.add(listener); return () => { mockProtectionListeners.delete(listener); }; };
const mockSnapshot = { status: 'signedIn' as const, generation: 1, accountId: 'self' };
const mockRequest = jest.fn();
const mockEnable = jest.fn();
const mockDisable = jest.fn();
const mockLockNow = jest.fn();
const mockActivityRefetch = jest.fn();
const mockPreferencesRefetch = jest.fn();
const mockSetPushEnabled = jest.fn();
const mockModalPresentation = jest.fn();
const mockCanInteract = () => true;
const mockSubscribeLocked = () => () => undefined;

jest.mock('../src/features/protection/protected-modal', () => {
  const actual = jest.requireActual<typeof import('../src/features/protection/protected-modal')>('../src/features/protection/protected-modal');
  return { ProtectedModal: (props: ModalProps) => {
    mockModalPresentation(props.visible);
    return <actual.ProtectedModal {...props} />;
  } };
});

jest.mock('../src/auth/provider', () => ({
  useAuth: () => ({
    snapshot: mockSnapshot,
    session: { snapshot: () => mockSnapshot, request: mockRequest },
    logout: jest.fn(),
  }),
  useBootstrap: () => ({ data: mockBootstrap, error: null, refetch: jest.fn() }),
  useApplyBootstrap: () => jest.fn(),
}));
jest.mock('../src/features/couples/use-couple-separation', () => ({
  useCoupleSeparation: () => ({ pending: false, busy: false, checking: false, online: true, error: null, clearError: jest.fn(), confirm: jest.fn(), retryRead: jest.fn() }),
}));
jest.mock('../src/features/protection/provider', () => ({
  ProtectionBoundary: ({ children }: PropsWithChildren) => <MockView testID="test-native-protection-boundary">{children}</MockView>,
  useProtection: () => {
    mockUseSyncExternalStore(mockSubscribeProtection, () => mockProtectionVersion);
    return {
      snapshot: { scope: 'self:1', resetVersion: 0, policy: 'disabled', access: mockProtectionAccess, busy: mockProtectionBusy, error: null, reason: null },
      canInteract: mockCanInteract, subscribeLocked: mockSubscribeLocked,
      enable: mockEnable, disable: mockDisable, lockNow: mockLockNow,
      unlock: jest.fn(), retry: jest.fn(),
    };
  },
}));
jest.mock('../src/features/activity/provider', () => ({
  useActivity: () => ({
    activity: { isPending: false, isFetching: false, error: null, refetch: mockActivityRefetch },
    preferences: { data: { pushEnabled: false, deliveryAvailable: false }, error: null, refetch: mockPreferencesRefetch },
    permission: null, registered: false, page: { items: [], unreadCount: 0, serverNow: '2026-11-27T12:00:00Z', nextCursor: null },
    error: null, busy: mockActivityBusy, clearError: jest.fn(), cancelOpen: jest.fn(),
    openingId: null, loadingMore: false, openActivity: jest.fn(), setPushEnabled: mockSetPushEnabled, loadMore: jest.fn(),
  }),
}));

type BackCallback = Parameters<typeof BackHandler.addEventListener>[1];
type BackSubscription = { handler: BackCallback; removed: boolean };
let backSubscriptions: BackSubscription[];
const originalOS = Platform.OS;
const panels = [
  { title: 'Verrouillage de l’app', trigger: 'Verrouillage de l’app, Activer la biométrie', copy: 'Unsaid n’accède jamais à ton visage ou à tes empreintes.', otherTrigger: 'Notifications, À activer' },
  { title: 'Notifications', trigger: 'Notifications, À activer', copy: 'Le contenu des notes reste privé.', otherTrigger: 'Verrouillage de l’app, Activer la biométrie' },
] as const;

function Layout() {
  return <QueryClientProvider client={mockClient}><Stack screenOptions={{ headerShown: false }} /></QueryClientProvider>;
}
const routes = {
  _layout: Layout,
  index: () => <Text>Départ de test</Text>,
  space: () => <Text>Notre espace de test</Text>,
  profile: ProfileScreen,
  discussion: () => <Text>Discussion de test</Text>,
};
async function openProfile() {
  await renderRouter(routes, { initialUrl: '/space' });
  await testRouter.push('/profile');
  expect(screen).toHavePathname('/profile');
  expect(screen.getByRole('button', { name: 'Se déconnecter' })).toBeVisible();
}
async function hardwareBack() {
  let consumed = false;
  await act(async () => {
    const event: Parameters<BackCallback>[0] = { type: 'hardwareBackPress', timeStamp: Date.now() };
    for (const entry of [...backSubscriptions].reverse()) {
      if (!entry.removed && entry.handler(event)) { consumed = true; break; }
    }
  });
  return consumed;
}

beforeEach(() => {
  Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
  mockProtectionBusy = false; mockActivityBusy = false; mockProtectionAccess = 'open'; mockProtectionVersion = 0; mockProtectionListeners.clear();
  mockClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mockBootstrap = {
    self: { id: 'self', email: 'self@example.test' }, serverNow: '2026-11-27T12:00:00Z', version: 1, gate: 'READY', invitation: null,
    couple: { id: '11111111-1111-4111-8111-111111111111', status: 'ACTIVE', partner: { id: 'partner' }, givenNickname: { value: 'Lumiere', version: 1 }, receivedNickname: { value: 'Aurore' } },
  };
  mockClient.setQueryData(['bootstrap', 1], mockBootstrap);
  mockRequest.mockReset(); mockEnable.mockReset(); mockDisable.mockReset(); mockLockNow.mockReset(); mockSetPushEnabled.mockReset();
  mockModalPresentation.mockReset();
  mockActivityRefetch.mockReset().mockResolvedValue(undefined); mockPreferencesRefetch.mockReset().mockResolvedValue(undefined);
  backSubscriptions = [];
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
    const entry: BackSubscription = { handler, removed: false }; backSubscriptions.push(entry);
    return { remove: () => { entry.removed = true; } };
  });
  jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => {});
});
afterEach(async () => {
  await cleanup(); mockClient.clear(); jest.restoreAllMocks();
  Object.defineProperty(Platform, 'OS', { configurable: true, value: originalOS });
});

test.each(panels)('Android opens $title from the real Profile without a second native window and isolates background actions', async panel => {
  await openProfile();
  await fireEvent.press(screen.getByRole('button', { name: panel.trigger }));
  expect(screen.getByRole('header', { name: panel.title })).toBeVisible();
  expect(screen.getByText(panel.copy)).toBeVisible();
  expect(mockModalPresentation.mock.calls.filter(([visible]) => visible !== false)).toHaveLength(0);
  expect(screen.queryByRole('button', { name: 'Se déconnecter' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Mettre fin à la liaison' })).toBeNull();
  expect(screen.queryByRole('button', { name: panel.otherTrigger })).toBeNull();
  expect(mockEnable).not.toHaveBeenCalled(); expect(mockDisable).not.toHaveBeenCalled();
  expect(mockLockNow).not.toHaveBeenCalled(); expect(mockSetPushEnabled).not.toHaveBeenCalled(); expect(mockRequest).not.toHaveBeenCalled();
});

test.each(panels)('Android Back dismisses $title before navigating away from Profile', async panel => {
  await openProfile();
  await fireEvent.press(screen.getByRole('button', { name: panel.trigger }));
  expect(await hardwareBack()).toBe(true);
  expect(screen).toHavePathname('/profile');
  expect(screen.queryByRole('button', { name: `Fermer ${panel.title}` })).toBeNull();
  expect(screen.getByRole('button', { name: 'Se déconnecter' })).toBeVisible();
  await fireEvent.press(screen.getByRole('button', { name: 'Retour' }));
  expect(screen).toHavePathname('/space');
});

test.each(panels)('leaving Profile dismisses $title instead of reopening it when the route returns', async panel => {
  await openProfile();
  await fireEvent.press(screen.getByRole('button', { name: panel.trigger }));
  await testRouter.push('/discussion');
  expect(screen).toHavePathname('/discussion');
  expect(screen.queryByRole('button', { name: `Fermer ${panel.title}` })).toBeNull();
  await testRouter.back();
  expect(screen).toHavePathname('/profile');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Se déconnecter' })).toBeVisible());
  expect(screen.queryByRole('button', { name: `Fermer ${panel.title}` })).toBeNull();
});

test.each(panels)('busy $title consumes Android Back and blocks both close controls without navigating', async panel => {
  if (panel.title === 'Notifications') mockActivityBusy = true;
  else mockProtectionBusy = true;
  await openProfile();
  await fireEvent.press(screen.getByRole('button', { name: panel.trigger }));
  expect(screen.getAllByRole('button', { name: `Fermer ${panel.title}` })).toHaveLength(1);
  const closeControls = screen.getAllByLabelText(`Fermer ${panel.title}`, { includeHiddenElements: true });
  expect(closeControls).toHaveLength(2);
  for (const button of closeControls) { expect(button).toBeDisabled(); await fireEvent.press(button); }
  expect(await hardwareBack()).toBe(true);
  expect(screen).toHavePathname('/profile');
  expect(screen.getByRole('header', { name: panel.title })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Se déconnecter' })).toBeNull();
});

test('locking an open Android panel consumes Back without dismissing it, then unlock permits dismissal', async () => {
  await openProfile();
  await fireEvent.press(screen.getByRole('button', { name: panels[0].trigger }));
  await act(async () => { mockProtectionAccess = 'closed'; mockProtectionVersion++; mockProtectionListeners.forEach(listener => listener()); });
  expect(await hardwareBack()).toBe(true);
  expect(screen).toHavePathname('/profile');
  // The native boundary is doubled here: assert only that the JS panel state is
  // retained beneath it, without claiming that protected content is visible natively.
  expect(screen.getByRole('header', { name: panels[0].title })).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: `Fermer ${panels[0].title}` }));
  expect(screen.getByRole('header', { name: panels[0].title })).toBeOnTheScreen();
  await act(async () => { mockProtectionAccess = 'open'; mockProtectionVersion++; mockProtectionListeners.forEach(listener => listener()); });
  expect(await hardwareBack()).toBe(true);
  expect(screen.queryByRole('button', { name: `Fermer ${panels[0].title}` })).toBeNull();
  expect(screen.getByRole('button', { name: 'Se déconnecter' })).toBeVisible();
});

test('iOS keeps the preference sheet inside its protected native Modal', async () => {
  Object.defineProperty(Platform, 'OS', { configurable: true, value: 'ios' });
  await openProfile();
  await fireEvent.press(screen.getByRole('button', { name: panels[0].trigger }));
  expect(mockModalPresentation.mock.calls.some(([visible]) => visible !== false)).toBe(true);
  expect(screen.getByTestId('test-native-protection-boundary')).toBeOnTheScreen();
  expect(screen.getByRole('header', { name: panels[0].title })).toBeVisible();
});
