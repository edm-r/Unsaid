import { randomUUID } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { z } from 'zod';
import { ApiFailure } from '@/api/client';

export const ACCOUNT_PURGES_KEY = 'unsaid.v3.pending-account-purges';
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const intentSchema = z.object({ operationId: z.uuid(), accountId: z.uuid() }).strict();
const intentsSchema = z.array(intentSchema).max(8);
export type AccountPurgeIntent = z.infer<typeof intentSchema>;
type MetadataStorage = { get(): Promise<string | null>; set(value: string): Promise<void>; remove(): Promise<void> };

/** Independent of SQLite: a failed SQL purge cannot erase the owner's explicit discard decision. */
export class PendingAccountPurges {
  private writes: Promise<unknown> = Promise.resolve();
  constructor(private storage: MetadataStorage, private uuid: () => string = randomUUID) {}

  private serial<T>(action: () => Promise<T>): Promise<T> {
    const next = this.writes.then(action, action).catch(() => { throw new ApiFailure('LOCAL_CLEANUP_UNAVAILABLE'); });
    this.writes = next.catch(() => undefined);
    return next;
  }

  private async read(): Promise<AccountPurgeIntent[]> {
    const raw = await this.storage.get();
    if (raw === null) return [];
    const intents = intentsSchema.parse(JSON.parse(raw)).map(value => ({ operationId: value.operationId.toLowerCase(), accountId: value.accountId.toLowerCase() }));
    if (new Set(intents.map(value => value.operationId)).size !== intents.length || new Set(intents.map(value => value.accountId)).size !== intents.length) throw new Error();
    return intents;
  }

  list(): Promise<AccountPurgeIntent[]> { return this.serial(() => this.read()); }

  begin(accountId: string): Promise<AccountPurgeIntent> {
    return this.serial(async () => {
      if (!z.uuid().safeParse(accountId).success) throw new Error();
      accountId = accountId.toLowerCase();
      const intents = await this.read();
      const existing = intents.find(intent => intent.accountId === accountId);
      if (existing) return existing;
      const intent = intentSchema.parse({ accountId, operationId: this.uuid() });
      const next = intentsSchema.parse([...intents, intent]);
      await this.storage.set(JSON.stringify(next));
      return { operationId: intent.operationId, accountId: intent.accountId };
    });
  }

  complete(operationId: string): Promise<void> {
    return this.serial(async () => {
      if (!z.uuid().safeParse(operationId).success) throw new Error();
      const intents = await this.read();
      const remaining = intents.filter(intent => intent.operationId !== operationId.toLowerCase());
      if (remaining.length === intents.length) return;
      if (remaining.length) await this.storage.set(JSON.stringify(remaining));
      else await this.storage.remove();
    });
  }
}

export const pendingAccountPurges = new PendingAccountPurges({
  get: () => SecureStore.getItemAsync(ACCOUNT_PURGES_KEY, options),
  set: value => SecureStore.setItemAsync(ACCOUNT_PURGES_KEY, value, options),
  remove: () => SecureStore.deleteItemAsync(ACCOUNT_PURGES_KEY, options),
});
