import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { devicePermission, expoToken } from '../src/features/activity/native';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: { eas: { projectId: 'd4d529a7-d98a-4ddd-ab02-ea3a6ce43310' } } } } }));
jest.mock('expo-notifications', () => ({
  AndroidImportance: { DEFAULT: 3 }, AndroidNotificationVisibility: { PRIVATE: 0 }, IosAuthorizationStatus: { PROVISIONAL: 3 },
  setNotificationChannelAsync: jest.fn(), getPermissionsAsync: jest.fn(), requestPermissionsAsync: jest.fn(), getExpoPushTokenAsync: jest.fn(),
}));
beforeEach(() => { Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true }); jest.clearAllMocks(); });
test('a passive permission check does not show a prompt or create a channel', async () => {
  jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue({ granted: false, status: 'undetermined', canAskAgain: true } as Notifications.NotificationPermissionsStatus);
  expect(await devicePermission()).toEqual({ permission: 'UNDETERMINED', canAskAgain: true });
  expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled(); expect(Notifications.setNotificationChannelAsync).not.toHaveBeenCalled();
});
test('Android creates its private generic channel before explicit permission request', async () => {
  jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue({ granted: false, status: 'undetermined', canAskAgain: true } as Notifications.NotificationPermissionsStatus);
  jest.mocked(Notifications.requestPermissionsAsync).mockResolvedValue({ granted: false, status: 'denied', canAskAgain: false } as Notifications.NotificationPermissionsStatus);
  expect(await devicePermission(true)).toEqual({ permission: 'DENIED', canAskAgain: false });
  expect(Notifications.setNotificationChannelAsync).toHaveBeenCalledWith('activity', expect.objectContaining({ lockscreenVisibility: 0 }));
  expect(jest.mocked(Notifications.setNotificationChannelAsync).mock.invocationCallOrder[0]).toBeLessThan(jest.mocked(Notifications.requestPermissionsAsync).mock.invocationCallOrder[0]);
});
test('a denied non-askable permission is never requested again', async () => {
  jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue({ granted: false, status: 'denied', canAskAgain: false } as Notifications.NotificationPermissionsStatus);
  await devicePermission(true); expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
});
test('iOS provisional permission is usable without a second prompt', async () => {
  Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
  jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue({ granted: false, status: 'undetermined', canAskAgain: true, ios: { status: 3 } } as Notifications.NotificationPermissionsStatus);
  expect((await devicePermission()).permission).toBe('GRANTED');
});
test('Expo token uses the confirmed project and a channel before registration', async () => {
  jest.mocked(Notifications.getExpoPushTokenAsync).mockResolvedValue({ type: 'expo', data: 'ExpoPushToken[test-device-only]' });
  expect(await expoToken()).toBe('ExpoPushToken[test-device-only]');
  expect(Notifications.getExpoPushTokenAsync).toHaveBeenCalledWith({ projectId: 'd4d529a7-d98a-4ddd-ab02-ea3a6ce43310' });
  expect(jest.mocked(Notifications.setNotificationChannelAsync).mock.invocationCallOrder[0]).toBeLessThan(jest.mocked(Notifications.getExpoPushTokenAsync).mock.invocationCallOrder[0]);
});
