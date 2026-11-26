import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { setImmediate } from 'node:timers/promises';
import { GetObjectCommand, PutObjectCommand, S3ServiceException } from '@aws-sdk/client-s3';
import type { AuthConfig } from '../src/auth/auth-config.js';
import { RevocationService } from '../src/auth/revocation.service.js';
import type { DatabaseService } from '../src/database/database.service.js';
import type { Transaction } from '../src/database/transactions.js';
import type { BootstrapService } from '../src/couples/bootstrap.service.js';
import { SeparationLedgerService, type SeparationManifest } from '../src/couples/separation-ledger.service.js';
import { blockSeparation, finishSeparation, separationPending } from '../src/couples/separation-barrier.js';
import { DeletionCommitError } from '../src/discussions/deletion-ledger.service.js';

const jest = (import.meta as ImportMeta & { jest: typeof globalThis.jest & {
  unstable_mockModule: (name: string, factory: () => unknown) => void;
} }).jest;
const project = jest.fn(async (_tx: Transaction, manifest: SeparationManifest) => manifest);
jest.unstable_mockModule('../src/couples/separation-projection.js', () => ({
  projectSeparation: project, recordSeparationReceipt: jest.fn(async () => undefined), separationEpochFloors: () => new Map(),
}));
const { SeparationService } = await import('../src/couples/separation.service.js');
const ownedCouples: string[] = [];
const at = new Date('2026-11-26T12:00:00.000Z');
function deferred<T>() {
  let resolve!: (value: T) => void; let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function manifest(): SeparationManifest {
  const ids = [randomUUID(), randomUUID()].sort(); const coupleId = randomUUID(); ownedCouples.push(coupleId);
  return { schemaVersion: 1, kind: 'COUPLE_ENDED', consentVersion: 1, coupleId,
    endedByUserId: ids[0]!, operationId: randomUUID(), requestDigest: 'a'.repeat(64), endedAt: at.toISOString(),
    members: ids.map(userId => ({ userId, fromEpoch: 0, toEpoch: 1, minimumUserVersion: 2 })) as SeparationManifest['members'] };
}
function fixture(act = manifest(), ledger?: SeparationLedgerService) {
  const actor = { userId: act.endedByUserId, sessionId: randomUUID() };
  const tx = {
    $queryRaw: async (query: TemplateStringsArray) => query.join('').includes('clock_timestamp') ? [{ now: at }] : [],
    session: { findUnique: async () => ({ userId: actor.userId, revokedAt: null, expiresAt: new Date('2099-01-01') }) },
    coupleSeparationReceipt: { findUnique: async () => null },
    coupleSeparation: { findUnique: async () => null },
    couple: { findUnique: async () => ({ id: act.coupleId, status: 'ACTIVE', endedAt: null,
      memberships: act.members.map(member => ({ userId: member.userId, endedAt: null })) }) },
    user: { findMany: async () => act.members.map(member => ({ id: member.userId, invitationEpoch: 0, version: 1 })) },
  };
  const database = { client: { $transaction: async <T>(run: (value: Transaction) => Promise<T>) => run(tx as unknown as Transaction) } };
  const config = { crypto: { digest: () => act.requestDigest } } as unknown as AuthConfig;
  const bootstrap = { read: async () => ({ gate: 'INVITATION' }) } as unknown as BootstrapService;
  const record = jest.fn(async (input: SeparationManifest): Promise<SeparationManifest> => ledger ? ledger.record(input) : input);
  const service = new SeparationService(database as unknown as DatabaseService, config, bootstrap,
    { record } as unknown as SeparationLedgerService, new RevocationService());
  const confirm = () => service.confirm(actor, act.coupleId, { consentVersion: 1, confirmSeparation: true }, act.operationId);
  return { service, record, act, confirm };
}
const settle = async () => { for (let index = 0; index < 20; index++) await Promise.resolve(); };
function overlappingLedger() {
  const firstOpen = deferred<void>(); const releaseOpen = deferred<void>(); const releaseEnd = deferred<void>();
  let stored: { bytes: Buffer; etag: string } | undefined; let sequence = 0; let openAttempts = 0; let endedAttempts = 0;
  let failReads = false;
  const ledger = new SeparationLedgerService();
  Object.defineProperty(ledger, 'settings', { value: { region: 'eu-north-1', bucket: 'unsaid-v3-staging-media',
    prefix: 'v3/deletions/test/unit/couples/', enabled: true, isolated: true } });
  Object.defineProperty(ledger, 'client', { value: { async send(command: GetObjectCommand | PutObjectCommand) {
    if (command instanceof GetObjectCommand) {
      if (failReads) throw Error('terminal readback lost');
      if (!stored) throw new S3ServiceException({ name: 'NoSuchKey', $fault: 'client', $metadata: { httpStatusCode: 404 } });
      return { Body: Readable.from([stored.bytes]), ContentLength: stored.bytes.length, ETag: stored.etag };
    }
    const bytes = Buffer.from(command.input.Body as Buffer); const value = JSON.parse(bytes.toString()) as { state: string };
    if (value.state === 'OPEN' && ++openAttempts === 1) { firstOpen.resolve(); await releaseOpen.promise; }
    if (value.state === 'ENDED') { endedAttempts++; await releaseEnd.promise; }
    if (command.input.IfNoneMatch === '*' && stored || command.input.IfMatch && stored?.etag !== command.input.IfMatch) {
      throw new S3ServiceException({ name: 'PreconditionFailed', $fault: 'client', $metadata: { httpStatusCode: 412 } });
    }
    stored = { bytes, etag: `"${++sequence}"` };
    if (value.state === 'ENDED') { failReads = true; throw Error('accepted terminal acknowledgement lost'); }
    return { ETag: stored.etag };
  } } });
  return { ledger, firstOpen, releaseOpen, releaseEnd, counts: () => ({ openAttempts, endedAttempts }),
    state: () => stored ? (JSON.parse(stored.bytes.toString()) as { state: string }).state : null };
}
beforeEach(() => project.mockClear());
afterEach(() => { for (const id of ownedCouples.splice(0)) finishSeparation(id); });

test('initial confirmation and concurrent reconciliation share one uncertain ledger attempt and retain its fence', async () => {
  const s3 = overlappingLedger(); const f = fixture(manifest(), s3.ledger);
  const confirming = f.confirm().catch((error: unknown) => error);
  await s3.firstOpen.promise;
  const reconciling = f.service.reconcilePending().catch((error: unknown) => error);
  // Without sharing, B creates OPEN while A is held, then A's OPEN gets 412.
  // Drain actual Readable/Promise jobs before accepting B's terminal write.
  for (let turn = 0; turn < 4; turn++) await setImmediate();
  s3.releaseOpen.resolve();
  for (let turn = 0; turn < 4; turn++) await setImmediate();
  s3.releaseEnd.resolve();
  for (const error of await Promise.all([confirming, reconciling])) expect(error).toMatchObject({ outcome: 'CAS_UNCERTAIN' });
  expect(f.record).toHaveBeenCalledTimes(1); expect(s3.counts()).toEqual({ openAttempts: 1, endedAttempts: 1 });
  expect(s3.state()).toBe('ENDED');
  expect(separationPending(f.act.coupleId)).toBe(true); expect(project).not.toHaveBeenCalled();
});

test('a genuinely unattempted initial command releases the fence for all coalesced readers', async () => {
  const f = fixture(); const gate = deferred<SeparationManifest>(); const entered = deferred<void>();
  f.record.mockImplementation(async () => { entered.resolve(); return gate.promise; });
  const confirming = f.confirm(); const confirmed = expect(confirming).rejects.toMatchObject({ outcome: 'NOT_ATTEMPTED' });
  await entered.promise;
  const reconciling = f.service.reconcilePending(); const reconciled = expect(reconciling).rejects.toMatchObject({ outcome: 'NOT_ATTEMPTED' });
  await settle(); const attempts = f.record.mock.calls.length;
  gate.reject(new DeletionCommitError('NOT_ATTEMPTED')); await Promise.all([confirmed, reconciled]);
  expect(attempts).toBe(1); expect(separationPending(f.act.coupleId)).toBe(false);
  await f.service.reconcilePending(); expect(f.record).toHaveBeenCalledTimes(1);
});

test('a failed later read cannot erase a previous uncertain act and the next reconciliation retries it', async () => {
  const f = fixture(); blockSeparation(f.act);
  f.record.mockRejectedValueOnce(new DeletionCommitError('NOT_ATTEMPTED'));
  await expect(f.service.reconcilePending()).rejects.toMatchObject({ outcome: 'NOT_ATTEMPTED' });
  expect(separationPending(f.act.coupleId)).toBe(true);
  await f.service.reconcilePending();
  expect(f.record).toHaveBeenCalledTimes(2); expect(project).toHaveBeenCalledWith(expect.anything(), f.act, expect.anything(), true, expect.any(Map), true);
  expect(separationPending(f.act.coupleId)).toBe(false);
});

test('a snapshot entry cancelled while an earlier couple is awaited never starts a delayed END', async () => {
  const first = manifest(); const cancelled = manifest(); const f = fixture(first); const gate = deferred<SeparationManifest>();
  blockSeparation(first); blockSeparation(cancelled);
  f.record.mockImplementationOnce(() => gate.promise);
  const reconciling = f.service.reconcilePending(); await settle();
  finishSeparation(cancelled.coupleId); gate.resolve(first); await reconciling;
  expect(f.record.mock.calls.map(([value]) => value.coupleId)).toEqual([first.coupleId]);
  expect(project).toHaveBeenCalledTimes(1); expect(separationPending(cancelled.coupleId)).toBe(false);
});

test('confirmation and reconciliation both project the shared canonical winning act', async () => {
  const f = fixture(); const gate = deferred<SeparationManifest>(); const entered = deferred<void>();
  f.record.mockImplementation(async () => { entered.resolve(); return gate.promise; });
  const confirming = f.confirm(); await entered.promise;
  const reconciling = f.service.reconcilePending(); await settle();
  const canonical = { ...f.act, endedByUserId: f.act.members[1].userId, operationId: randomUUID() };
  gate.resolve(canonical); await Promise.all([confirming, reconciling]);
  expect(f.record).toHaveBeenCalledTimes(1);
  expect(project.mock.calls.map(([, value]) => value)).toEqual([canonical, canonical]);
  expect(separationPending(f.act.coupleId)).toBe(false);
});
