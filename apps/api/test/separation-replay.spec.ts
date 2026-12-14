import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import type { AuthConfig } from '../src/auth/auth-config.js';
import type { SeparationManifest } from '../src/couples/separation-ledger.service.js';
import { replayAllDeletionLedgers, replaySeparationLedger, type ReplayLedger, type ReplaySeparationLedger } from '../src/operations/replay-deletions.js';

const jest = (import.meta as ImportMeta & { jest: typeof globalThis.jest }).jest;
const [a, b] = [randomUUID(), randomUUID()].sort() as [string, string];
const act: SeparationManifest = { schemaVersion: 1, kind: 'COUPLE_ENDED', consentVersion: 1, coupleId: randomUUID(),
  endedByUserId: a, operationId: randomUUID(), requestDigest: 'a'.repeat(64), endedAt: '2026-11-25T22:00:00.000Z',
  members: [a, b].map(userId => ({ userId, fromEpoch: 0, toEpoch: 1, minimumUserVersion: 2 })) as SeparationManifest['members'] };
function fixture() {
  const writes = jest.fn(); const database = { $transaction: writes } as unknown as PrismaClient;
  const settings = { enabled: true, isolated: true }; const fence = jest.fn(async () => undefined);
  const discussions: ReplayLedger = { settings, fenceOpenRecords: fence, inventory: async () => ({ keys: [] }), read: async () => null };
  const couples: ReplaySeparationLedger = { settings, fenceOpenRecords: fence, inventory: async () => ({ keys: ['couples/one'] }), read: async () => act };
  return { writes, database, fence, discussions, couples, config: {} as AuthConfig };
}
test('dry-run inspects the independent END without generating codes, fencing or mutating SQL', async () => {
  const f = fixture();
  expect(await replaySeparationLedger(f.database, f.couples, f.config, false)).toMatchObject({ examined: 1, committedSeparations: 1, applied: 0, openFencesRotated: false });
  expect(await replayAllDeletionLedgers(f.database, f.discussions, f.couples, f.config, false)).toMatchObject({ examined: 1, committedSeparations: 1, committedDeletions: 0, applied: 0 });
  expect(f.fence).not.toHaveBeenCalled(); expect(f.writes).not.toHaveBeenCalled();
});
test('validates both families and invitation floors before the first SQL mutation', async () => {
  const f = fixture(); f.couples.read = async () => ({ ...act, members: [{ ...act.members[0], toEpoch: 3 }, act.members[1]] });
  await expect(replayAllDeletionLedgers(f.database, f.discussions, f.couples, f.config, true)).rejects.toThrow();
  expect(f.fence).toHaveBeenCalledTimes(2); expect(f.writes).not.toHaveBeenCalled();
});
test('refuses mixed registry scopes or a duplicate/repeated inventory rather than silently skipping history', async () => {
  const f = fixture(); f.couples.settings = { enabled: true, isolated: false };
  await expect(replayAllDeletionLedgers(f.database, f.discussions, f.couples, f.config, true)).rejects.toThrow('Registry scopes differ');
  expect(f.fence).not.toHaveBeenCalled();
  f.couples.settings = { enabled: true, isolated: true };
  f.couples.inventory = async () => ({ keys: ['couples/one'], next: 'same' });
  await expect(replaySeparationLedger(f.database, f.couples, f.config, false)).rejects.toThrow('Duplicate deletion registry identity');
  expect(f.writes).not.toHaveBeenCalled();
});
