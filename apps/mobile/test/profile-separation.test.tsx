import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import type { Bootstrap } from '@unsaid/contracts';
import { useSyncExternalStore as mockUseSyncExternalStore } from 'react';
import ProfileScreen from '../src/app/profile';
import { ApiFailure } from '../src/api/client';

const coupleId = '11111111-1111-4111-8111-111111111111';
let mockBootstrap: Bootstrap;
let mockClient: QueryClient;
let mockEnvironment = { online: true };
let mockPending = false;
const mockListeners = new Set<() => void>();
const mockConfirm = jest.fn(); const mockRead = jest.fn(); const mockRequest = jest.fn();
const mockSnapshot = { status: 'signedIn', generation: 1, accountId: 'self' };
const mockOutbox = { subscribe: (listener: () => void) => { mockListeners.add(listener); return () => { mockListeners.delete(listener); }; }, snapshot: () => mockEnvironment,
  separationPending: () => mockPending, confirmCoupleSeparation: mockConfirm, readCoupleSeparation: mockRead };
jest.mock('../src/auth/provider', () => ({
  useAuth: () => {
    mockUseSyncExternalStore(mockOutbox.subscribe, mockOutbox.snapshot);
    return { snapshot: mockSnapshot, session: { snapshot: () => mockSnapshot, request: mockRequest }, outbox: mockOutbox, logout: jest.fn() };
  },
  useBootstrap: () => ({ data: mockBootstrap, error: null }), useApplyBootstrap: () => jest.fn(),
}));
function publish() { mockEnvironment = { ...mockEnvironment }; mockListeners.forEach(listener => listener()); }
function ended(): Bootstrap { return { ...mockBootstrap, version: 2, gate: 'INVITATION', couple: null, invitation: { code: 'B7M4R8' }, separation: { coupleId, endedAt: '2026-11-25T22:00:00Z' } }; }
async function show() { await render(<QueryClientProvider client={mockClient}><ProfileScreen /></QueryClientProvider>); }

beforeEach(() => {
  mockEnvironment = { online: true }; mockPending = false;
  mockClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mockBootstrap = { self: { id: 'self', email: 'self@example.test' }, serverNow: '2026-11-25T22:00:00Z', version: 1, gate: 'READY', invitation: null,
    couple: { id: coupleId, status: 'ACTIVE', partner: { id: 'partner' }, givenNickname: { value: 'Soleil', version: 1 }, receivedNickname: { value: 'Lune' } } };
  mockClient.setQueryData(['bootstrap', 1], mockBootstrap); mockConfirm.mockReset(); mockRead.mockReset(); mockRequest.mockReset();
});
afterEach(() => mockClient.clear());

test.each(['ACTIVE', 'PENDING_NICKNAMES'] as const)('the %s Profile can cancel separation without any request', async status => {
  mockBootstrap = { ...mockBootstrap, couple: { ...mockBootstrap.couple!, status } };
  await show(); const user = userEvent.setup();
  await user.press(screen.getByRole('button', { name: 'Mettre fin à la relation' }));
  expect(screen.getByText('Mettre fin à votre lien ?')).toBeVisible();
  await user.press(screen.getByRole('button', { name: 'Rester ensemble' }));
  expect(screen.queryByText('Mettre fin à votre lien ?')).not.toBeOnTheScreen();
  expect(mockConfirm).not.toHaveBeenCalled(); expect(mockRead).not.toHaveBeenCalled(); expect(mockRequest).not.toHaveBeenCalled();
});

test('unknown separation blocks dismissal and retries only GET before a new explicit confirmation', async () => {
  mockPending = true; mockRead.mockRejectedValueOnce(new ApiFailure('NETWORK_UNAVAILABLE'));
  await show(); const user = userEvent.setup();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Réessayer' })).toBeEnabled());
  expect(screen.getByRole('button', { name: 'Rester ensemble' })).toBeDisabled();
  await user.press(screen.getByRole('button', { name: 'Rester ensemble' }));
  expect(screen.getByText('Mettre fin à votre lien ?')).toBeVisible();
  mockRead.mockImplementationOnce(async () => { mockPending = false; publish(); return { separation: { state: 'LINKED' } }; });
  await user.press(screen.getByRole('button', { name: 'Réessayer' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Rester ensemble' })).toBeEnabled());
  expect(mockRead).toHaveBeenCalledTimes(2); expect(mockConfirm).not.toHaveBeenCalled();
  await user.press(screen.getByRole('button', { name: 'Rester ensemble' }));
  expect(screen.queryByText('Mettre fin à votre lien ?')).not.toBeOnTheScreen();
});

test('canonical END replaces the old nickname with solo identity and its real new code', async () => {
  await show();
  await act(async () => { mockBootstrap = ended(); mockClient.setQueryData(['bootstrap', 1], mockBootstrap); publish(); });
  expect(screen.getByText('Ton espace')).toBeVisible(); expect(screen.getByText('self@example.test')).toBeVisible(); expect(screen.getByText('B7M4R8')).toBeVisible();
  expect(screen.queryByText('Lune')).not.toBeOnTheScreen(); expect(screen.queryByText('Votre lien')).not.toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Lier un partenaire' })).toBeVisible();
  expect(mockSnapshot).toMatchObject({ status: 'signedIn', generation: 1, accountId: 'self' }); expect(mockConfirm).not.toHaveBeenCalled(); expect(mockRequest).not.toHaveBeenCalled();
});
