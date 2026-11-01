import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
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
jest.mock('../src/auth/provider', () => ({
  transport: (...args: unknown[]) => mockTransport(...args),
  useAuth: () => ({ session: { request: mockRequest }, challenge: null, saveChallenge: jest.fn() }),
  useBootstrap: () => ({ data: mockBootstrap, error: null, refetch: mockRefetch }),
  useApplyBootstrap: () => mockApply,
}));
beforeEach(() => {
  mockBootstrap = { serverNow: new Date().toISOString(), version: 1, self: { id: 'self', email: 'test@example.test' }, gate: 'INVITATION', invitation: null, couple: null };
});
test('an invalid e-mail never reaches the server', async () => {
  await render(<EmailScreen />); const user = userEvent.setup();
  await user.type(screen.getByLabelText('Adresse e-mail'), 'incorrect');
  await user.press(screen.getByRole('button', { name: 'Recevoir mon code' }));
  expect(await screen.findByText('Entre une adresse e-mail valide.')).toBeVisible();
  expect(mockTransport).not.toHaveBeenCalled();
});
test('a new account requires an explicit invitation generation', async () => {
  mockRequest.mockResolvedValue({ ...mockBootstrap, invitation: { code: 'ABC123' } });
  await render(<ConnectionScreen />);
  expect(screen.queryByText('ABC123')).not.toBeOnTheScreen();
  expect(mockRequest).not.toHaveBeenCalled();
  await userEvent.setup().press(screen.getByRole('button', { name: 'Générer mon code' }));
  await waitFor(() => expect(mockRequest).toHaveBeenCalledWith('/couple/invitations', expect.objectContaining({ method: 'POST', body: {} })));
});
test('acceptance removes the code before the two nicknames are complete', async () => {
  mockBootstrap = { ...mockBootstrap, gate: 'NICKNAME_REQUIRED', couple: { id: 'couple', status: 'PENDING_NICKNAMES', partner: { id: 'partner' }, givenNickname: null, receivedNickname: null } };
  await render(<ConnectionScreen />);
  expect(screen.getByText('Votre invitation est acceptée.')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Copier le code' })).not.toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Ouvrir votre espace' })).not.toBeOnTheScreen();
});
test('nickname editing validates one Unicode word and targets the partner without an ID', async () => {
  mockBootstrap = { ...mockBootstrap, gate: 'NICKNAME_REQUIRED', couple: { id: 'couple', status: 'PENDING_NICKNAMES', partner: { id: 'partner' }, givenNickname: null, receivedNickname: null } };
  mockRequest.mockResolvedValue({ ...mockBootstrap, gate: 'WAITING_PARTNER_NICKNAME' });
  const close = jest.fn(); await render(<NicknameSheet visible onClose={close} bootstrap={mockBootstrap} />);
  const user = userEvent.setup(); const input = screen.getByLabelText('Son surnom');
  await user.type(input, 'Mon chéri');
  expect(screen.getByRole('button', { name: 'Valider le surnom' })).toBeDisabled();
  expect(mockRequest).not.toHaveBeenCalled();
  await user.clear(input); await user.type(input, 'Chéri');
  await user.press(screen.getByRole('button', { name: 'Valider le surnom' }));
  await waitFor(() => expect(mockRequest).toHaveBeenCalledWith('/couple/partner-nickname', expect.objectContaining({ body: { nickname: 'Chéri', expectedVersion: 0 } })));
  expect(close).toHaveBeenCalledTimes(1);
});
test('a background nickname edit cannot silently replace the draft version', async () => {
  mockBootstrap = { ...mockBootstrap, gate: 'READY', couple: { id: 'couple', status: 'ACTIVE', partner: { id: 'partner' }, givenNickname: { value: 'Chéri', version: 1 }, receivedNickname: { value: 'Douce' } } };
  const close = jest.fn(); await render(<NicknameSheet visible onClose={close} bootstrap={mockBootstrap} />);
  const user = userEvent.setup(); await user.clear(screen.getByLabelText('Son surnom')); await user.type(screen.getByLabelText('Son surnom'), 'Amour');
  mockBootstrap = { ...mockBootstrap, version: 2, couple: { ...mockBootstrap.couple!, givenNickname: { value: 'Soleil', version: 2 } } };
  await screen.rerender(<NicknameSheet visible onClose={close} bootstrap={mockBootstrap} />);
  mockRequest.mockRejectedValueOnce(new ApiFailure('NICKNAME_VERSION_CONFLICT', 409)).mockResolvedValueOnce(mockBootstrap);
  mockRefetch.mockResolvedValue({ data: mockBootstrap });
  await user.press(screen.getByRole('button', { name: 'Valider le surnom' }));
  await waitFor(() => expect(mockRequest).toHaveBeenCalledWith('/couple/partner-nickname', expect.objectContaining({ body: { nickname: 'Amour', expectedVersion: 1 } })));
  expect(close).not.toHaveBeenCalled(); expect(screen.getByText('Surnom actuel : Soleil.')).toBeVisible();
  await user.press(screen.getByRole('button', { name: 'Valider le surnom' }));
  await waitFor(() => expect(mockRequest).toHaveBeenLastCalledWith('/couple/partner-nickname', expect.objectContaining({ body: { nickname: 'Amour', expectedVersion: 2 } })));
  expect(close).toHaveBeenCalledTimes(1);
});
