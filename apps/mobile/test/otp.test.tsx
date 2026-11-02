import { act, fireEvent, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import type { PendingChallenge } from '../src/auth/provider';
import { ApiFailure } from '../src/api/client';
import OtpScreen from '../src/app/otp';

const mockTransport = jest.fn();
const mockSaveChallenge = jest.fn();
const mockAccept = jest.fn();
let mockGeneration = 1;
let mockChallenge: PendingChallenge;
const mockSession = {
  accept: mockAccept,
  snapshot: () => ({ generation: mockGeneration }),
  cancelSignIn: jest.fn(async () => { mockGeneration += 1; }),
};
jest.mock('../src/auth/provider', () => ({
  transport: (...args: unknown[]) => mockTransport(...args),
  useAuth: () => ({ challenge: mockChallenge, session: mockSession, snapshot: { generation: mockGeneration }, saveChallenge: mockSaveChallenge }),
}));
jest.mock('@tanstack/react-query', () => ({ useQuery: () => ({ data: mockChallenge }) }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

beforeEach(() => {
  mockGeneration = 1;
  const now = Date.now();
  mockChallenge = { challengeId: 'first-challenge', email: 'first@example.test', verifyKey: 'original-key', delivery: 'ACCEPTED', serverNow: new Date(now).toISOString(), expiresAt: new Date(now + 600_000).toISOString(), resendAvailableAt: new Date(now + 60_000).toISOString() };
  mockTransport.mockReset(); mockSaveChallenge.mockReset(); mockAccept.mockReset();
});

async function submitCode() {
  await fireEvent.changeText(screen.getByTestId('otp-input'), '123456');
  await userEvent.setup().press(screen.getByRole('button', { name: 'Continuer' }));
}

test('a rejected verification arriving after Back cannot restore the previous email challenge', async () => {
  const response = deferred<never>(); mockTransport.mockReturnValue(response.promise);
  const view = await render(<OtpScreen />); await submitCode();
  expect(mockTransport).toHaveBeenCalledTimes(1);
  await view.unmount();
  mockChallenge = { ...mockChallenge, challengeId: 'second-challenge', email: 'second@example.test' };
  await act(async () => response.reject(new ApiFailure('OTP_INVALID_OR_EXPIRED', 401)));
  expect(mockSaveChallenge).not.toHaveBeenCalled();
  expect(mockAccept).not.toHaveBeenCalled();
});

test('a rejected verification from an earlier session cannot rewrite a challenge while cleanup is pending', async () => {
  const response = deferred<never>(); mockTransport.mockReturnValue(response.promise);
  await render(<OtpScreen />); await submitCode();
  mockGeneration += 1;
  await act(async () => response.reject(new ApiFailure('OTP_INVALID_OR_EXPIRED', 401)));
  expect(mockSaveChallenge).not.toHaveBeenCalled();
});

test('a current invalid code rotates its operation key so a corrected code can be tried', async () => {
  mockTransport.mockRejectedValue(new ApiFailure('OTP_INVALID_OR_EXPIRED', 401));
  await render(<OtpScreen />); await submitCode();
  expect(mockSaveChallenge).toHaveBeenCalledWith(expect.objectContaining({ challengeId: 'first-challenge', email: 'first@example.test', verifyKey: expect.not.stringMatching(/^original-key$/) }));
  expect(screen.getByText('Ce code ne correspond pas ou a expiré. Réessaie ou demande un nouveau code.')).toBeVisible();
});

test('a successful verification arriving after Back cannot accept tokens or clear another challenge', async () => {
  const response = deferred<object>(); mockTransport.mockReturnValue(response.promise);
  const view = await render(<OtpScreen />); await submitCode(); await view.unmount();
  await act(async () => response.resolve({}));
  expect(mockAccept).not.toHaveBeenCalled(); expect(mockSaveChallenge).not.toHaveBeenCalled();
});

test('leaving while a resend key is being saved prevents a later mail request', async () => {
  mockChallenge = { ...mockChallenge, resendAvailableAt: new Date(Date.now() - 1_000).toISOString() };
  const storage = deferred<void>(); mockSaveChallenge.mockReturnValue(storage.promise);
  const view = await render(<OtpScreen />);
  await userEvent.setup().press(screen.getByRole('button', { name: 'Renvoyer un code' }));
  expect(mockSaveChallenge).toHaveBeenCalledTimes(1);
  await view.unmount();
  await act(async () => storage.resolve());
  expect(mockTransport).not.toHaveBeenCalled();
});

test('an obsolete resend does not clear the code before its old screen finishes cleanup', async () => {
  mockChallenge = { ...mockChallenge, resendAvailableAt: new Date(Date.now() - 1_000).toISOString() };
  const storage = deferred<void>(); mockSaveChallenge.mockReturnValue(storage.promise);
  await render(<OtpScreen />);
  await fireEvent.changeText(screen.getByTestId('otp-input'), '123456');
  await userEvent.setup().press(screen.getByRole('button', { name: 'Renvoyer un code' }));
  mockGeneration += 1;
  await act(async () => storage.resolve());
  expect(mockTransport).not.toHaveBeenCalled();
  expect(screen.getByTestId('otp-input')).toHaveDisplayValue('123456');
});

test('successful session acceptance still clears its challenge when sign-in unmounts the OTP screen', async () => {
  const accepted = deferred<void>(); mockAccept.mockReturnValue(accepted.promise);
  mockTransport.mockResolvedValue({ bootstrap: { self: { id: '11111111-1111-4111-8111-111111111111' } } });
  const view = await render(<OtpScreen />); await submitCode();
  await waitFor(() => expect(mockAccept).toHaveBeenCalledTimes(1));
  await view.unmount();
  await act(async () => accepted.resolve());
  expect(mockSaveChallenge).toHaveBeenCalledWith(null);
});
