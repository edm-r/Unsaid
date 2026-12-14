import { randomUUID } from 'node:crypto';
import { AuthCrypto } from '../src/auth/auth-crypto.js';
import type { AuthConfig } from '../src/auth/auth-config.js';
import { IdempotencyService } from '../src/auth/idempotency.service.js';
import type { DatabaseService } from '../src/database/database.service.js';
import type { Transaction } from '../src/database/transactions.js';
import { NotesService } from '../src/notes/notes.service.js';

// No local database/services: the real cache TTL and receipt decision execute
// against a fixture representing an accepted deposit whose response was lost.
function acceptedDeposit() {
  const crypto = new AuthCrypto(Buffer.alloc(32, 17), Buffer.alloc(32, 42));
  const config = { crypto } as AuthConfig;
  const actor = { userId: randomUUID(), sessionId: randomUUID() };
  const partnerId = randomUUID(); const coupleId = randomUUID(); const key = randomUUID();
  const body = { coupleId, content: 'Original deposit' };
  const time = new Date('2026-11-02T12:00:00Z');
  const note = { id: randomUUID(), coupleId, authorUserId: actor.userId, content: 'Current edited text',
    visibility: 'PRIVATE', version: 2, createdAt: new Date(0), updatedAt: new Date(1), shareRequest: null };
  const fixture = { purged: false };
  const tx = {
    $queryRaw: async () => [{ now: time }],
    session: { findUnique: async () => ({ userId: actor.userId, revokedAt: null, expiresAt: new Date(time.getTime() + 60_000) }) },
    couple: { findUnique: async () => ({ status: 'ACTIVE', endedAt: null, notesVersion: 2,
      memberships: [{ userId: actor.userId, endedAt: null }, { userId: partnerId, endedAt: null }],
      nicknames: [{ authorUserId: actor.userId, targetUserId: partnerId }, { authorUserId: partnerId, targetUserId: actor.userId }] }),
      findUniqueOrThrow: async () => ({ notesVersion: 2 }) },
    note: { findFirst: async () => fixture.purged ? null : note },
    noteCreationReceipt: { findUnique: async () => ({ noteId: note.id, key, requestDigest: crypto.digest('note-create', JSON.stringify(body)) }),
      findFirst: async () => ({ key }) },
    idempotencyRecord: { findUnique: async () => ({ expiresAt: new Date(0), requestDigest: crypto.digest('request', JSON.stringify(body)) }) },
  };
  const database = { client: { $transaction: async (callback: (value: Transaction) => Promise<unknown>) => callback(tx as unknown as Transaction) } } as unknown as DatabaseService;
  return { service: new NotesService(database, config, new IdempotencyService(config)), actor, coupleId, key, note, fixture };
}

describe('durable deposit replay before expired response-cache cleanup', () => {
  it('acknowledges the original operation and canonical note despite an expired cache still present', async () => {
    const { service, actor, coupleId, key, note } = acceptedDeposit();
    await expect(service.create(actor, coupleId, { content: 'Original deposit' }, key)).resolves.toMatchObject({
      coupleId, version: 2, note: { id: note.id, operationId: key, version: 2, content: 'Current edited text' },
    });
  });
  it('does not return cached private content or resurrect a purged note', async () => {
    const { service, actor, coupleId, key, fixture } = acceptedDeposit();
    fixture.purged = true;
    await expect(service.create(actor, coupleId, { content: 'Original deposit' }, key)).rejects.toMatchObject({ code: 'NOTE_UNAVAILABLE' });
  });
  it('still rejects a different body under the durable operation identity', async () => {
    const { service, actor, coupleId, key } = acceptedDeposit();
    await expect(service.create(actor, coupleId, { content: 'Changed' }, key)).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
  });
});
