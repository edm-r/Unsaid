import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { act, render as renderComponent, screen, userEvent, waitFor } from '@testing-library/react-native';
import type { Bootstrap } from '@unsaid/contracts';
import EmailScreen from '../src/app/email';
import ConnectionScreen from '../src/app/connection';
import { NicknameSheet } from '../src/features/onboarding/nickname-sheet';
import { ApiFailure } from '../src/api/client';

const mockRequest = jest.fn();
const mockTransport = jest.fn();
const mockApply = jest.fn();
const mockRefetch = jest.fn();
let mockBootstrap: Bootstrap;
let mockClient: QueryClient;
const mockCoupleId = '11111111-1111-4111-8111-111111111111';
const mockEnvironment = { online: true };
const mockOutbox = { subscribe: () => () => undefined, snapshot: () => mockEnvironment, separationPending: () => false };
const mockSnapshot = () => ({ status: 'signedIn', generation: 1, accountId: mockBootstrap.self.id });
function render(element: ReactElement) { mockClient.setQueryData(['bootstrap', 1], mockBootstrap); return renderComponent(element, { wrapper: ({ children }) => <QueryClientProvider client={mockClient}>{children}</QueryClientProvider> }); }
jest.mock('../src/auth/provider', () => ({
  transport: (...args: unknown[]) => mockTransport(...args),
  useAuth: () => ({ session: { request: mockRequest, snapshot: mockSnapshot }, snapshot: mockSnapshot(), outbox: mockOutbox, challenge: null, saveChallenge: jest.fn() }),
  useBootstrap: () => ({ data: mockBootstrap, error: null, refetch: mockRefetch }),
  useApplyBootstrap: () => mockApply,
}));
beforeEach(() => {
  mockClient = new QueryClient();
  mockApply.mockReset(); mockRequest.mockReset(); mockRefetch.mockReset();
  mockBootstrap = { serverNow: new Date().toISOString(), version: 1, self: { id: 'self', email: 'test@example.test' }, gate: 'INVITATION', invitation: null, couple: null };
});
afterEach(() => mockClient.clear());
test('an invalid e-mail never reaches the server', async () => {
  await render(<EmailScreen />); const user = userEvent.setup();
  await user.type(screen.getByLabelText('Adresse e-mail'), 'incorrect');
  await user.press(screen.getByRole('button', { name: 'Recevoir mon code' }));
  expect(await screen.findByText('Entre une adresse e-mail valide.')).toBeVisible();
  expect(mockTransport).not.toHaveBeenCalled();
});
test('a new account requires an explicit invitation generation', async () => {
  mockRequest.mockResolvedValue({ ...mockBootstrap, invitation: { code: 'ABC123' } });
  mockApply.mockImplementation((next: Bootstrap) => { mockBootstrap = next; mockClient.setQueryData(['bootstrap', 1], next); });
  await render(<ConnectionScreen />);
  expect(screen.queryByText('ABC123')).not.toBeOnTheScreen();
  expect(mockRequest).not.toHaveBeenCalled();
  await userEvent.setup().press(screen.getByRole('button', { name: 'Générer mon code' }));
  await waitFor(() => expect(mockRequest).toHaveBeenCalledWith('/couple/invitations', expect.objectContaining({ method: 'POST', body: {} })));
  expect(screen.getByRole('button', { name: 'Attendre mon partenaire' })).toBeVisible();
});
test('acceptance removes the code before the two nicknames are complete', async () => {
  mockBootstrap = { ...mockBootstrap, gate: 'NICKNAME_REQUIRED', couple: { id: mockCoupleId, status: 'PENDING_NICKNAMES', partner: { id: 'partner' }, givenNickname: null, receivedNickname: null } };
  await render(<ConnectionScreen />);
  expect(screen.getByText('Votre invitation est acceptée.')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Copier le code' })).not.toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Ouvrir votre espace' })).not.toBeOnTheScreen();
});
test('nickname editing validates one Unicode word and targets the captured couple without a partner ID', async () => {
  mockBootstrap = { ...mockBootstrap, gate: 'NICKNAME_REQUIRED', couple: { id: mockCoupleId, status: 'PENDING_NICKNAMES', partner: { id: 'partner' }, givenNickname: null, receivedNickname: null } };
  mockRequest.mockResolvedValue({ ...mockBootstrap, gate: 'WAITING_PARTNER_NICKNAME' });
  const close = jest.fn(); await render(<NicknameSheet visible onClose={close} bootstrap={mockBootstrap} />);
  const user = userEvent.setup(); const input = screen.getByLabelText('Son surnom');
  await user.type(input, 'Mon chéri');
  expect(screen.getByRole('button', { name: 'Valider le surnom' })).toBeDisabled();
  expect(mockRequest).not.toHaveBeenCalled();
  await user.clear(input); await user.type(input, 'Chéri');
  await user.press(screen.getByRole('button', { name: 'Valider le surnom' }));
  await waitFor(() => expect(mockRequest).toHaveBeenCalledWith('/couple/partner-nickname', expect.objectContaining({ body: { coupleId: mockCoupleId, nickname: 'Chéri', expectedVersion: 0 } })));
  expect(close).toHaveBeenCalledTimes(1);
});
test('a background nickname edit cannot silently replace the draft version', async () => {
  mockBootstrap = { ...mockBootstrap, gate: 'READY', couple: { id: mockCoupleId, status: 'ACTIVE', partner: { id: 'partner' }, givenNickname: { value: 'Chéri', version: 1 }, receivedNickname: { value: 'Douce' } } };
  const close = jest.fn(); await render(<NicknameSheet visible onClose={close} bootstrap={mockBootstrap} />);
  const user = userEvent.setup(); await user.clear(screen.getByLabelText('Son surnom')); await user.type(screen.getByLabelText('Son surnom'), 'Amour');
  mockBootstrap = { ...mockBootstrap, version: 2, couple: { ...mockBootstrap.couple!, givenNickname: { value: 'Soleil', version: 2 } } };
  await screen.rerender(<NicknameSheet visible onClose={close} bootstrap={mockBootstrap} />);
  mockRequest.mockRejectedValueOnce(new ApiFailure('NICKNAME_VERSION_CONFLICT', 409)).mockResolvedValueOnce(mockBootstrap);
  mockRefetch.mockResolvedValue({ data: mockBootstrap });
  await user.press(screen.getByRole('button', { name: 'Valider le surnom' }));
  await waitFor(() => expect(mockRequest).toHaveBeenCalledWith('/couple/partner-nickname', expect.objectContaining({ body: { coupleId: mockCoupleId, nickname: 'Amour', expectedVersion: 1 } })));
  expect(close).not.toHaveBeenCalled(); expect(screen.getByText('Surnom actuel : Soleil.')).toBeVisible();
  await user.press(screen.getByRole('button', { name: 'Valider le surnom' }));
  await waitFor(() => expect(mockRequest).toHaveBeenLastCalledWith('/couple/partner-nickname', expect.objectContaining({ body: { coupleId: mockCoupleId, nickname: 'Amour', expectedVersion: 2 } })));
  expect(close).toHaveBeenCalledTimes(1);
});

test.each(['ended', 'next-couple'] as const)('a late nickname response cannot restore the %s old scope', async (target) => {
  mockBootstrap = { ...mockBootstrap, gate: 'READY', couple: { id: mockCoupleId, status: 'ACTIVE', partner: { id: 'partner' }, givenNickname: { value: 'Chéri', version: 1 }, receivedNickname: { value: 'Douce' } } };
  const old = mockBootstrap;
  let resolve!: (value: Bootstrap) => void;
  mockRequest.mockReturnValue(new Promise<Bootstrap>(yes => { resolve = yes; }));
  const close = jest.fn(); await render(<NicknameSheet visible onClose={close} bootstrap={old} />);
  await userEvent.setup().press(screen.getByRole('button', { name: 'Valider le surnom' }));
  await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(1));
  mockBootstrap = target === 'ended' ? { ...old, version: 2, gate: 'INVITATION', couple: null, invitation: { code: 'B7M4R8' }, separation: { coupleId: mockCoupleId, endedAt: new Date().toISOString() } }
    : { ...old, version: 2, couple: { ...old.couple!, id: '22222222-2222-4222-8222-222222222222' } };
  mockClient.setQueryData(['bootstrap', 1], mockBootstrap);
  await act(async () => { resolve({ ...old, version: 2 }); });
  expect(mockApply).not.toHaveBeenCalled(); expect(close).not.toHaveBeenCalled(); expect(mockRefetch).not.toHaveBeenCalled();
  expect(mockRequest.mock.calls[0][1].body.coupleId).toBe(mockCoupleId);
});

test('an ended account uses its supplied new code and joins only after an explicit submit', async () => {
  mockBootstrap = { ...mockBootstrap, invitation: { code: 'B7M4R8' }, separation: { coupleId: mockCoupleId, endedAt: new Date().toISOString() } };
  await render(<ConnectionScreen />);
  expect(screen.getByText('B7M4R8')).toBeVisible(); expect(mockRequest).not.toHaveBeenCalled();
  const user = userEvent.setup(); await user.press(screen.getByRole('button', { name: 'J’ai un code partenaire' }));
  expect(mockRequest).not.toHaveBeenCalled();
  await user.type(screen.getByTestId('invitation-input'), 'N9T6W3');
  mockRequest.mockResolvedValue({ ...mockBootstrap, version: 2, invitation: null, gate: 'NICKNAME_REQUIRED', couple: { id: '22222222-2222-4222-8222-222222222222', status: 'PENDING_NICKNAMES', partner: { id: 'partner' }, givenNickname: null, receivedNickname: null } });
  await user.press(screen.getByRole('button', { name: 'Rejoindre l’espace' }));
  expect(mockRequest).toHaveBeenCalledTimes(1);
  expect(mockRequest).toHaveBeenCalledWith('/couple/invitations/accept', expect.objectContaining({ body: { code: 'N9T6W3' } }));
});
