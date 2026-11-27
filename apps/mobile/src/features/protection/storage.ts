import * as SecureStore from 'expo-secure-store';
import type { ProtectionStorage } from './controller';

const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const key = (accountId: string) => {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(accountId)) throw new Error('PROTECTION_STORAGE_UNAVAILABLE');
  return `unsaid.protection.v1.${accountId.toLowerCase()}`;
};
// Keep every account's native writes ordered, including across provider lifetimes.
let writes: Promise<void> = Promise.resolve();
export const protectionStorage: ProtectionStorage = {
  async read(accountId) {
    await writes;
    const raw = await SecureStore.getItemAsync(key(accountId), options);
    if (raw === null) return false;
    if (raw !== '{"version":1,"enabled":true}' && raw !== '{"version":1,"enabled":false}') throw new Error('PROTECTION_STORAGE_UNAVAILABLE');
    return raw === '{"version":1,"enabled":true}';
  },
  async write(accountId, enabled) {
    const next = writes.then(() => SecureStore.setItemAsync(key(accountId), JSON.stringify({ version: 1, enabled }), options));
    writes = next.catch(() => undefined);
    await next;
  },
};
