import Constants from 'expo-constants';
import { randomUUID } from 'expo-crypto';
import * as Notifications from 'expo-notifications';
import { AndroidImportance, AndroidNotificationVisibility, IosAuthorizationStatus } from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { z } from 'zod';
import { ApiFailure } from '@/api/client';

export type DevicePermission = { permission: 'GRANTED' | 'DENIED' | 'UNDETERMINED'; canAskAgain: boolean };
let installation: Promise<string> | null = null;
export function installationId(): Promise<string> {
  if (!installation) installation = (async () => {
    const key = 'unsaid.v3.push-installation';
    const saved = await SecureStore.getItemAsync(key);
    if (saved !== null) {
      if (!z.uuid().safeParse(saved).success) throw new ApiFailure('SECURE_STORAGE_UNAVAILABLE');
      return saved;
    }
    const value = randomUUID();
    await SecureStore.setItemAsync(key, value, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
    return value;
  })().catch(() => { installation = null; throw new ApiFailure('SECURE_STORAGE_UNAVAILABLE'); });
  return installation;
}
function normalize(settings: Notifications.NotificationPermissionsStatus): DevicePermission {
  return { permission: settings.granted || settings.ios?.status === IosAuthorizationStatus.PROVISIONAL ? 'GRANTED'
    : settings.status === 'undetermined' ? 'UNDETERMINED' : 'DENIED', canAskAgain: settings.canAskAgain };
}
async function ensureChannel() {
  if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync('activity', {
    name: 'Activités Unsaid', importance: AndroidImportance.DEFAULT, lockscreenVisibility: AndroidNotificationVisibility.PRIVATE,
  });
}
export async function devicePermission(request = false): Promise<DevicePermission> {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') return { permission: 'DENIED', canAskAgain: false };
  if (request) await ensureChannel();
  const current = await Notifications.getPermissionsAsync();
  return normalize(request && !current.granted && current.canAskAgain ? await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true, allowBadge: false } }) : current);
}
export async function expoToken(): Promise<string> {
  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  if (projectId !== 'd4d529a7-d98a-4ddd-ab02-ea3a6ce43310') throw new ApiFailure('PUSH_DEVICE_UNAVAILABLE');
  try { await ensureChannel(); return (await Notifications.getExpoPushTokenAsync({ projectId })).data; }
  catch { throw new ApiFailure('PUSH_DEVICE_UNAVAILABLE'); }
}
