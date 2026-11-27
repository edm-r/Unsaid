import { render, screen, userEvent } from '@testing-library/react-native';
import { LockScreen } from '../src/features/protection/lock-screen';
import { ProtectionSheet } from '../src/features/protection/protection-sheet';

let mockState = { policy: 'enabled', access: 'closed', error: null as string | null, busy: false };
const mockUnlock = jest.fn(); const mockRetry = jest.fn(); const mockEnable = jest.fn();
jest.mock('../src/features/protection/provider', () => ({ useProtection: () => ({ snapshot: mockState, unlock: mockUnlock, retry: mockRetry, enable: mockEnable, disable: jest.fn(), lockNow: jest.fn() }) }));
beforeEach(() => { mockState = { policy: 'enabled', access: 'closed', error: null, busy: false }; jest.clearAllMocks(); mockEnable.mockResolvedValue(false); });
test('a cancelled unlock stays on the public lock screen with an explicit retry of verification', async () => {
  mockState.error = 'cancelled'; await render(<LockScreen />);
  expect(screen.getByText('Unsaid verrouillé')).toBeVisible(); expect(screen.getByText('Vérification annulée.')).toBeVisible();
  await userEvent.setup().press(screen.getByRole('button', { name: 'Déverrouiller Unsaid' }));
  expect(mockUnlock).toHaveBeenCalledTimes(1); expect(mockEnable).not.toHaveBeenCalled();
});
test('a disabled policy with a failed native barrier offers initialization retry rather than a refused unlock', async () => {
  mockState = { ...mockState, policy: 'disabled', error: 'native' }; await render(<LockScreen />);
  await userEvent.setup().press(screen.getByRole('button', { name: 'Réessayer' }));
  expect(mockRetry).toHaveBeenCalledTimes(1); expect(mockUnlock).not.toHaveBeenCalled();
});
test('disabled protection cannot lock now and enrollment delegates verification to the phone', async () => {
  mockState = { ...mockState, policy: 'disabled', access: 'open' }; await render(<ProtectionSheet visible onClose={jest.fn()} />);
  expect(screen.getByRole('button', { name: 'Verrouiller maintenant' })).toBeDisabled();
  const user = userEvent.setup(); await user.press(screen.getByRole('button', { name: 'Activer la biométrie' }));
  await user.press(screen.getByRole('button', { name: 'Vérifier avec mon téléphone' }));
  expect(mockEnable).toHaveBeenCalledTimes(1); expect(screen.queryByRole('textbox')).not.toBeOnTheScreen();
});
