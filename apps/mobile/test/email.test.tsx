import { act, fireEvent, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import { randomUUID } from 'expo-crypto';
import { router } from 'expo-router';
import { ApiFailure } from '../src/api/client';
import EmailScreen from '../src/app/email';

const mockTransport = jest.fn();
const mockSaveChallenge = jest.fn();
let mockGeneration = 1;
jest.mock('../src/auth/provider', () => ({
  EMAIL_REQUEST_KEY: 'unsaid.v3.email-request',
  transport: (...args: unknown[]) => mockTransport(...args),
  useAuth: () => ({ challenge: null, saveChallenge: mockSaveChallenge, snapshot: { generation: mockGeneration }, session: { snapshot: () => ({ generation: mockGeneration }) } }),
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
beforeEach(() => {
  mockGeneration = 1; mockTransport.mockReset(); mockSaveChallenge.mockReset();
  jest.mocked(randomUUID).mockReturnValue('7c6373b3-4aa4-4d4c-91a3-b97aff41a62a');
  jest.spyOn(SecureStore, 'getItemAsync').mockResolvedValue(null);
  jest.spyOn(SecureStore, 'setItemAsync').mockResolvedValue(undefined);
  jest.spyOn(SecureStore, 'deleteItemAsync').mockResolvedValue(undefined);
});
async function submitEmail(email = 'first@example.test') {
  await fireEvent.changeText(screen.getByTestId('email-input'), email);
  await userEvent.setup().press(screen.getByRole('button', { name: 'Recevoir mon code' }));
}

test('Back during pending-operation storage prevents a delayed first email request', async () => {
  const storage = deferred<string | null>(); jest.mocked(SecureStore.getItemAsync).mockReturnValue(storage.promise);
  const view = await render(<EmailScreen />); await submitEmail(); await view.unmount();
  await act(async () => storage.resolve(null));
  expect(mockTransport).not.toHaveBeenCalled();
  expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
});

test('an old email failure cannot erase the operation key of the next request', async () => {
  const response = deferred<never>(); mockTransport.mockReturnValue(response.promise);
  const view = await render(<EmailScreen />); await submitEmail();
  expect(mockTransport).toHaveBeenCalledTimes(1);
  await view.unmount();
  await act(async () => response.reject(new ApiFailure('RATE_LIMITED', 429)));
  expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
});

test('a session change during pending storage prevents sending mail for its previous screen', async () => {
  const storage = deferred<void>(); jest.mocked(SecureStore.setItemAsync).mockReturnValue(storage.promise);
  const view = await render(<EmailScreen />); await submitEmail();
  mockGeneration += 1;
  await act(async () => storage.resolve());
  expect(mockTransport).not.toHaveBeenCalled();
  expect(router.push).not.toHaveBeenCalled();
  await view.unmount();
});

test('a canceled email write cannot replace the key needed to replay another email after reopening', async () => {
  const values = new Map<string, string>();
  const firstWrite = deferred<void>();
  jest.mocked(SecureStore.getItemAsync).mockImplementation(async (key) => values.get(key) ?? null);
  jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => {
    if (JSON.parse(value).email === 'first@example.test') await firstWrite.promise;
    values.set(key, value);
  });
  jest.mocked(randomUUID)
    .mockReturnValueOnce('10000000-0000-4000-8000-000000000001')
    .mockReturnValueOnce('20000000-0000-4000-8000-000000000002')
    .mockReturnValueOnce('30000000-0000-4000-8000-000000000003');
  // The server may have accepted the request even though its response was lost.
  mockTransport.mockRejectedValue(new ApiFailure('NETWORK_UNAVAILABLE'));
  const first = await render(<EmailScreen />); await submitEmail(); await first.unmount();
  const second = await render(<EmailScreen />); await submitEmail('second@example.test');
  await act(async () => firstWrite.resolve());
  await waitFor(() => expect(mockTransport).toHaveBeenCalledTimes(1));
  expect(mockTransport.mock.calls[0][1].body).toEqual({ email: 'second@example.test' });
  const acceptedKey = mockTransport.mock.calls[0][1].key;
  await second.unmount();
  await render(<EmailScreen />); await submitEmail('second@example.test');
  await waitFor(() => expect(mockTransport).toHaveBeenCalledTimes(2));
  expect(mockTransport.mock.calls[1][1].key).toBe(acceptedKey);
});
