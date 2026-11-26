import * as SecureStore from 'expo-secure-store';
import { protectionStorage } from '../src/features/protection/storage';
jest.mock('expo-secure-store', () => ({ WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only', getItemAsync: jest.fn(), setItemAsync: jest.fn() }));
const account = 'a95c044d-d0c0-4286-a7a5-085e6904316b';
test('missing preference alone means disabled', async () => {
  jest.mocked(SecureStore.getItemAsync).mockResolvedValueOnce(null);
  expect(await protectionStorage.read(account)).toBe(false);
  expect(SecureStore.getItemAsync).toHaveBeenCalledWith(`unsaid.protection.v1.${account}`, { keychainAccessible: 'device-only' });
});
test.each(['', 'true', '{"enabled":false}', '{"version":2,"enabled":false}', '{"version":1,"enabled":"false"}'])('corrupt policy %s never disables protection', async raw => {
  jest.mocked(SecureStore.getItemAsync).mockResolvedValueOnce(raw);
  await expect(protectionStorage.read(account)).rejects.toThrow('PROTECTION_STORAGE_UNAVAILABLE');
});
test('native read failure remains a failure', async () => {
  jest.mocked(SecureStore.getItemAsync).mockRejectedValueOnce(new Error('locked keychain'));
  await expect(protectionStorage.read(account)).rejects.toThrow();
});
test('writes remain account-scoped and device-only without biometric key access', async () => {
  jest.mocked(SecureStore.setItemAsync).mockResolvedValueOnce();
  await protectionStorage.write(account, true);
  expect(SecureStore.setItemAsync).toHaveBeenCalledWith(`unsaid.protection.v1.${account}`, '{"version":1,"enabled":true}', { keychainAccessible: 'device-only' });
});
test('a failed native write is surfaced, then the next write still runs', async () => {
  jest.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(new Error('full')).mockResolvedValueOnce();
  await expect(protectionStorage.write(account, true)).rejects.toThrow();
  await expect(protectionStorage.write(account, false)).resolves.toBeUndefined();
});
test('invalid accounts cannot create another preference key', async () => {
  await expect(protectionStorage.read('different:account')).rejects.toThrow('PROTECTION_STORAGE_UNAVAILABLE');
  await expect(protectionStorage.read('-'.repeat(36))).rejects.toThrow('PROTECTION_STORAGE_UNAVAILABLE');
});
