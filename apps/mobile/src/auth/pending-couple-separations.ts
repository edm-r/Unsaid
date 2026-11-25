import { randomUUID } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { z } from 'zod';
import { ApiFailure } from '@/api/client';

export const COUPLE_SEPARATIONS_KEY = 'unsaid.v3.pending-couple-separations';
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const scope = { accountId: z.uuid(), coupleId: z.uuid() };
const confirmationSchema = z.object({ ...scope, kind: z.literal('CONFIRMATION'), operationId: z.uuid() }).strict();
const purgeSchema = z.object({ ...scope, kind: z.literal('PURGE') }).strict();
const intentSchema = z.discriminatedUnion('kind', [confirmationSchema, purgeSchema]);
const intentsSchema = z.array(intentSchema).max(8);
export type CoupleSeparationIntent = z.infer<typeof intentSchema>;
type MetadataStorage = { get(): Promise<string | null>; set(value: string): Promise<void>; remove(): Promise<void> };
const identity = (intent: CoupleSeparationIntent) => `${intent.accountId}:${intent.coupleId}`;

/** Technical recovery metadata, never an automatically replayable consent. */
export class PendingCoupleSeparations {
  private writes: Promise<unknown> = Promise.resolve();
  constructor(private storage: MetadataStorage, private uuid: () => string = randomUUID) {}

  private serial<T>(action: () => Promise<T>): Promise<T> {
    const next = this.writes.then(action, action).catch(() => { throw new ApiFailure('LOCAL_CLEANUP_UNAVAILABLE'); });
    this.writes = next.catch(() => undefined);
    return next;
  }
  private async read(): Promise<CoupleSeparationIntent[]> {
    const raw = await this.storage.get();
    if (raw === null) return [];
    const intents = intentsSchema.parse(JSON.parse(raw)).map(value => intentSchema.parse({ ...value,
      accountId: value.accountId.toLowerCase(), coupleId: value.coupleId.toLowerCase(),
      ...(value.kind === 'CONFIRMATION' ? { operationId: value.operationId.toLowerCase() } : {}),
    }));
    if (new Set(intents.map(identity)).size !== intents.length) throw new Error();
    return intents;
  }
  private async save(intents: CoupleSeparationIntent[]) {
    const value = JSON.stringify(intentsSchema.parse(intents));
    if (intents.length) await this.storage.set(value);
    else await this.storage.remove();
  }
  list(): Promise<CoupleSeparationIntent[]> { return this.serial(() => this.read()); }
  begin(accountId: string, coupleId: string): Promise<CoupleSeparationIntent & { kind: 'CONFIRMATION' }> {
    return this.serial(async () => {
      const candidate = confirmationSchema.parse({ kind: 'CONFIRMATION', accountId: accountId.toLowerCase(), coupleId: coupleId.toLowerCase(), operationId: this.uuid() });
      const intents = await this.read();
      const existing = intents.find(intent => identity(intent) === identity(candidate));
      if (existing?.kind === 'PURGE') throw new Error();
      if (existing) return existing;
      await this.save([...intents, candidate]);
      return candidate;
    });
  }
  markEnded(accountId: string, coupleId: string): Promise<CoupleSeparationIntent & { kind: 'PURGE' }> {
    return this.serial(async () => {
      const intent = purgeSchema.parse({ kind: 'PURGE', accountId: accountId.toLowerCase(), coupleId: coupleId.toLowerCase() });
      const intents = await this.read();
      await this.save([...intents.filter(item => identity(item) !== identity(intent)), intent]);
      return intent;
    });
  }
  complete(expected: CoupleSeparationIntent): Promise<void> {
    return this.serial(async () => {
      const parsed = intentSchema.parse(expected);
      const intents = await this.read();
      // A late LINKED read cannot erase a subsequently recorded canonical END.
      const remaining = intents.filter(intent => identity(intent) !== identity(parsed) || intent.kind !== parsed.kind
        || intent.kind === 'CONFIRMATION' && parsed.kind === 'CONFIRMATION' && intent.operationId !== parsed.operationId);
      if (remaining.length !== intents.length) await this.save(remaining);
    });
  }
}

export const pendingCoupleSeparations = new PendingCoupleSeparations({
  get: () => SecureStore.getItemAsync(COUPLE_SEPARATIONS_KEY, options),
  set: value => SecureStore.setItemAsync(COUPLE_SEPARATIONS_KEY, value, options),
  remove: () => SecureStore.deleteItemAsync(COUPLE_SEPARATIONS_KEY, options),
});
