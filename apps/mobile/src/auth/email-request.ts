import * as SecureStore from 'expo-secure-store';
import { ApiFailure } from '@/api/client';

export const EMAIL_REQUEST_KEY = 'unsaid.v3.email-request';
type PendingEmailRequest = { email: string; key: string };
let pendingWrites: Promise<void> = Promise.resolve();

/** Only local operations on this key are queued; network requests never hold the queue. */
function ordered<T>(operation: () => Promise<T>): Promise<T> {
  const next = pendingWrites.then(operation);
  pendingWrites = next.then(() => undefined, () => undefined);
  return next.catch(() => { throw new ApiFailure('SECURE_STORAGE_UNAVAILABLE'); });
}

export function prepareEmailRequest(email: string, key: string, isCurrent: () => boolean): Promise<string | null> {
  return ordered(async () => {
    if (!isCurrent()) return null;
    const raw = await SecureStore.getItemAsync(EMAIL_REQUEST_KEY);
    if (!isCurrent()) return null;
    const pending = raw ? JSON.parse(raw) as PendingEmailRequest : null;
    if (pending?.email === email && typeof pending.key === 'string') return pending.key;
    await SecureStore.setItemAsync(EMAIL_REQUEST_KEY, JSON.stringify({ email, key }), { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
    return key;
  });
}

export function clearEmailRequest(isCurrent: () => boolean = () => true, expected?: PendingEmailRequest): Promise<void> {
  return ordered(async () => {
    if (!isCurrent()) return;
    if (expected) {
      const raw = await SecureStore.getItemAsync(EMAIL_REQUEST_KEY);
      if (!isCurrent()) return;
      const pending = raw ? JSON.parse(raw) as PendingEmailRequest : null;
      if (pending?.email !== expected.email || pending.key !== expected.key) return;
    }
    await SecureStore.deleteItemAsync(EMAIL_REQUEST_KEY);
  });
}
