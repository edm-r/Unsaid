import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { AppState, Text, Pressable } from 'react-native';
import type { Bootstrap } from '@unsaid/contracts';
import { ApiFailure } from '../src/api/client';
import { ActivityProvider, useActivity } from '../src/features/activity/provider';
import { clearActivityQueries } from '../src/features/activity/privacy';

jest.unmock('../src/features/activity/provider');
const account = '7e8f507a-53cd-4567-ac58-99fe4c5f9591';
const couple = 'b47a6dfc-28d1-44f0-a348-fd96a408ed8d';
const id = '389fe7a6-8957-49fd-a819-695d0f3bb988';
const now = '2026-11-26T21:00:00Z';
const item = { id, kind: 'NOTE_DEPOSITED', createdAt: now, readAt: null };
let mockSnapshot = { accountId: account, generation: 1, status: 'signedIn' };
let mockBootstrap: Bootstrap;
let mockOpen = true;
let mockClient: QueryClient;
let mockPreference = { pushEnabled: false, version: 0, deliveryAvailable: true, serverNow: now };
const mockRequest = jest.fn();
const mockRefetch = jest.fn();
const mockPermission = jest.fn();
const mockToken = jest.fn();
const mockTap = new Set<(value: unknown) => void>();
const mockClearLast = jest.fn();
const mockSession = { snapshot: () => mockSnapshot, request: mockRequest };
const mockOutbox = { separationPending: () => false };
jest.mock('../src/auth/provider', () => ({
  useAuth: () => ({ snapshot: mockSnapshot, initialReady: true, initialError: null, pendingAccountPurge: false,
    session: mockSession, outbox: mockOutbox }),
  useBootstrap: () => ({ data: mockBootstrap, refetch: mockRefetch }),
}));
jest.mock('../src/features/protection/provider', () => ({ useProtection: () => ({ snapshot: { access: mockOpen ? 'open' : 'closed' }, canInteract: () => mockOpen }) }));
jest.mock('../src/features/activity/native', () => ({ devicePermission: (...args: unknown[]) => mockPermission(...args), expoToken: () => mockToken(), installationId: async () => 'a6f61187-561f-4893-9964-7b84546af40a' }));
jest.mock('../src/features/couples/use-couple-separation', () => ({ useSeparationPending: () => false }));
jest.mock('expo-notifications', () => ({
  DEFAULT_ACTION_IDENTIFIER: 'default', setNotificationHandler: jest.fn(), clearLastNotificationResponse: () => mockClearLast(), getLastNotificationResponse: () => null,
  addNotificationResponseReceivedListener: (callback: (value: unknown) => void) => { mockTap.add(callback); return { remove: () => mockTap.delete(callback) }; },
  addNotificationReceivedListener: () => ({ remove: jest.fn() }), addPushTokenListener: () => ({ remove: jest.fn() }),
}));
function Probe() {
  const state = useActivity();
  return <><Text testID="items">{state.page?.items.map(value => value.id).join(',') ?? ''}</Text><Text testID="registered">{String(state.registered)}</Text><Text testID="preference">{String(state.preferences.data?.pushEnabled)}</Text><Text testID="error">{state.error ? 'failed' : ''}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel="Cancel" onPress={state.cancelOpen} /><Pressable accessibilityRole="button" accessibilityLabel="Open" onPress={() => { void state.openActivity(id); }} /><Pressable accessibilityRole="button" accessibilityLabel="Enable" onPress={() => { void state.setPushEnabled(true); }} /></>;
}
const fixture = () => <QueryClientProvider client={mockClient}><ActivityProvider><Probe /></ActivityProvider></QueryClientProvider>;
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
beforeEach(() => {
  Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
  mockTap.clear(); jest.clearAllMocks(); mockOpen = true; mockSnapshot = { accountId: account, generation: 1, status: 'signedIn' };
  mockPreference = { pushEnabled: false, version: 0, deliveryAvailable: true, serverNow: now };
  mockClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  mockBootstrap = { self: { id: account, email: 'test@example.test' }, couple: { id: couple, status: 'ACTIVE', partner: { id: 'partner' }, receivedNickname: { value: 'Lune' }, givenNickname: { value: 'Soleil', version: 1 } }, invitation: null, gate: 'READY', version: 1, serverNow: now };
  mockClient.setQueryData(['bootstrap', 1], mockBootstrap);
  mockRefetch.mockImplementation(async () => ({ data: mockBootstrap, error: null }));
  mockPermission.mockResolvedValue({ permission: 'UNDETERMINED', canAskAgain: true }); mockToken.mockResolvedValue('ExpoPushToken[only-test-fixture]');
  mockRequest.mockImplementation(async (path, options) => {
    if (path === '/me/activity') return { items: [item], revision: 1, nextCursor: null, unreadCount: 1, serverNow: now };
    if (path === '/me/notification-preferences') {
      if (options?.method === 'PUT') mockPreference = { ...mockPreference, pushEnabled: options.body.pushEnabled, version: mockPreference.version + 1 };
      return mockPreference;
    }
    if (path.endsWith('/open')) return { destination: { screen: 'SPACE', coupleId: couple }, serverNow: now };
    if (path.endsWith('/read')) return { activity: { ...item, readAt: now }, revision: 2, serverNow: now };
    if (path.includes('/push-devices/')) return { installationId: 'a6f61187-561f-4893-9964-7b84546af40a', permission: options.body.permission, registered: options.body.permission === 'GRANTED', version: 1, serverNow: now };
    throw new Error('unexpected test request');
  });
});
afterEach(() => mockClient.clear());
async function show() { const result = await render(fixture()); await waitFor(() => expect(screen.getByTestId('items')).toHaveTextContent(id)); return result; }
test('activity works with push disabled, without permission request, token acquisition or device registration', async () => {
  await show();
  expect(mockPermission.mock.calls.every(call => call[0] !== true)).toBe(true); expect(mockToken).not.toHaveBeenCalled();
  expect(mockRequest.mock.calls.some(([path]) => path.includes('push-devices'))).toBe(false);
});
test('a valid tap waits behind the lock, then revalidates bootstrap and server destination before navigation', async () => {
  mockOpen = false; const view = await show();
  await act(async () => { mockTap.forEach(callback => callback({ actionIdentifier: 'default', notification: { request: { content: { data: { schemaVersion: 1, activityId: id } } } } })); });
  expect(mockRequest.mock.calls.some(([path]) => path.endsWith('/open'))).toBe(false); expect(router.push).not.toHaveBeenCalled();
  mockOpen = true; await view.rerender(fixture());
  await waitFor(() => expect(router.push).toHaveBeenCalledWith('/space'));
  expect(mockRefetch).toHaveBeenCalled(); expect(mockRequest).toHaveBeenCalledWith(`/me/activity/${id}/read`, { method: 'PUT', body: {} });
});
test('private-route payloads never become notification navigation', async () => {
  await show();
  await act(async () => { mockTap.forEach(callback => callback({ actionIdentifier: 'default', notification: { request: { content: { data: { url: 'unsaid://discussion/secret', activityId: id } } } } })); });
  expect(router.push).not.toHaveBeenCalled(); expect(mockRequest.mock.calls.some(([path]) => path.endsWith('/open'))).toBe(false);
});
test('logout while a destination read is pending rejects its late response and never marks read or navigates', async () => {
  const delayed = deferred<unknown>(); await show();
  mockRequest.mockImplementation(async path => path.endsWith('/open') ? delayed.promise : { ...mockPreference });
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Open' })); });
  await waitFor(() => expect(mockRequest).toHaveBeenCalledWith(`/me/activity/${id}/open`));
  mockSnapshot = { ...mockSnapshot, status: 'signedOut', generation: 2 };
  await act(async () => delayed.resolve({ destination: { screen: 'SPACE', coupleId: couple }, serverNow: now }));
  expect(router.push).not.toHaveBeenCalled(); expect(mockRequest.mock.calls.some(([path]) => path.endsWith('/read'))).toBe(false);
});
test('a successful server lookup for an old couple cannot open the new cycle', async () => {
  await show();
  mockRequest.mockImplementation(async path => path.endsWith('/open') ? { destination: { screen: 'SPACE', coupleId: id }, serverNow: now } : mockPreference);
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Open' })); });
  await waitFor(() => expect(screen.getByTestId('error')).toHaveTextContent('failed'));
  expect(router.push).not.toHaveBeenCalled();
});
test('closing the centre cancels a pending opening; its late result never navigates or marks read', async () => {
  const delayed = deferred<unknown>(); await show();
  mockRequest.mockImplementation(async path => path.endsWith('/open') ? delayed.promise : mockPreference);
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Open' })); });
  await waitFor(() => expect(mockRequest).toHaveBeenCalledWith(`/me/activity/${id}/open`));
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Cancel' })); });
  await act(async () => delayed.resolve({ destination: { screen: 'SPACE', coupleId: couple }, serverNow: now }));
  expect(router.push).not.toHaveBeenCalled(); expect(mockRequest.mock.calls.some(([path]) => path.endsWith('/read'))).toBe(false);
});
test('refusing system permission does not enable push or register a token', async () => {
  await show(); mockPermission.mockResolvedValue({ permission: 'DENIED', canAskAgain: false });
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Enable' })); });
  await waitFor(() => expect(mockPermission).toHaveBeenCalledWith(true));
  expect(mockToken).not.toHaveBeenCalled(); expect(mockRequest.mock.calls.some(([, options]) => options?.method === 'PUT')).toBe(false);
  expect(screen.getByTestId('preference')).toHaveTextContent('false');
});
test('activation registers the current device and commits the versioned preference only after permission', async () => {
  await show(); mockPermission.mockResolvedValue({ permission: 'GRANTED', canAskAgain: true });
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Enable' })); });
  await waitFor(() => expect(screen.getByTestId('preference')).toHaveTextContent('true'));
  expect(mockRequest).toHaveBeenCalledWith('/me/notification-preferences', { method: 'PUT', body: { pushEnabled: true, expectedVersion: 0 } });
  const binding = mockRequest.mock.calls.findIndex(([path]) => path.includes('push-devices'));
  const preference = mockRequest.mock.calls.findIndex(([path, options]) => path.endsWith('notification-preferences') && options?.method === 'PUT');
  expect(binding).toBeLessThan(preference);
});
test('failed native token registration never announces activation', async () => {
  await show(); mockPermission.mockResolvedValue({ permission: 'GRANTED', canAskAgain: true }); mockToken.mockRejectedValue(new ApiFailure('PUSH_DEVICE_UNAVAILABLE'));
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Enable' })); });
  await waitFor(() => expect(screen.getByTestId('error')).toHaveTextContent('failed'));
  expect(screen.getByTestId('preference')).toHaveTextContent('false');
  expect(mockRequest.mock.calls.some(([, options]) => options?.method === 'PUT')).toBe(false);
});
test('a preference enabled on another device cannot claim local activation after failed registration, and explicit retry works', async () => {
  mockPreference.pushEnabled = true; mockPermission.mockResolvedValue({ permission: 'GRANTED', canAskAgain: true });
  mockToken.mockRejectedValue(new ApiFailure('PUSH_DEVICE_UNAVAILABLE')); await show();
  await waitFor(() => expect(screen.getByTestId('error')).toHaveTextContent('failed'));
  expect(screen.getByTestId('preference')).toHaveTextContent('true'); expect(screen.getByTestId('registered')).toHaveTextContent('false');
  mockToken.mockResolvedValue('ExpoPushToken[only-test-fixture]');
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Enable' })); });
  await waitFor(() => expect(screen.getByTestId('registered')).toHaveTextContent('true'));
});
test('a confirmed content purge clears activity immediately and fences an older read even if the replacement read is offline', async () => {
  await show(); const delayed = deferred<unknown>();
  mockRequest.mockImplementationOnce(() => delayed.promise);
  void mockClient.refetchQueries({ queryKey: ['activity'] });
  await waitFor(() => expect(mockRequest.mock.calls.filter(([path]) => path === '/me/activity')).toHaveLength(2));
  mockRequest.mockRejectedValue(new ApiFailure('NETWORK_UNAVAILABLE'));
  await act(async () => clearActivityQueries(mockClient));
  expect(screen.getByTestId('items')).not.toHaveTextContent(id);
  await act(async () => delayed.resolve({ items: [item], revision: 1, nextCursor: null, unreadCount: 1, serverNow: now }));
  expect(screen.getByTestId('items')).not.toHaveTextContent(id);
  expect(mockClient.getQueryCache().findAll({ queryKey: ['activity'] }).every(query => !(query.state.data as { items?: unknown[] } | undefined)?.items?.length)).toBe(true);
});
