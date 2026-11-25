import { randomUUID } from 'node:crypto';
import { authorNoteResponseSchema, coupleSeparationStateSchema, voiceUploadResponseSchema,
  type Bootstrap, type CoupleSeparationResponse } from '@unsaid/contracts';
import { chatFixture, type TestAccount } from './chat-fixture.js';
import { DeletionCommitError } from '../src/discussions/deletion-ledger.service.js';
import { SeparationLedgerService, type SeparationManifest } from '../src/couples/separation-ledger.service.js';
import { SeparationService } from '../src/couples/separation.service.js';
import { SeparationWorker } from '../src/couples/separation-worker.js';
import { DatabaseService } from '../src/database/database.service.js';
import type { Transaction } from '../src/database/transactions.js';
import { NoteOutboxService } from '../src/notes/note-outbox.service.js';

const jest = (import.meta as ImportMeta & { jest: typeof globalThis.jest }).jest;
const confirmation = { consentVersion: 1, confirmSeparation: true };
const path = (coupleId: string) => `/v1/couples/${coupleId}/separation`;
function response(body: CoupleSeparationResponse) {
  coupleSeparationStateSchema.parse(body.separation);
  return body;
}

async function boundedRace<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(Error('Concurrent separation failed to settle within 15 seconds')), 15_000);
    })]);
  } finally { if (timer) clearTimeout(timer); }
}

describe('unilateral separation over isolated real PostgreSQL/Redis and HTTP', () => {
  let f: Awaited<ReturnType<typeof chatFixture>>; let ledger: SeparationLedgerService;
  let worker: SeparationWorker; let separation: SeparationService;
  const commitments = new Map<string, SeparationManifest>(); const recordCalls: SeparationManifest[] = [];
  const mocks: { mockRestore(): void }[] = [];
  let unavailable: 'NOT_ATTEMPTED' | 'CAS_UNCERTAIN' | null = null;
  let unreadableCouple: string | null = null;
  let refusedLedgerReads = 0;
  beforeAll(async () => {
    f = await chatFixture(); ledger = f.app.get(SeparationLedgerService);
    worker = f.app.get(SeparationWorker); separation = f.app.get(SeparationService);
    // This fixture advances reconciliation and cleanup explicitly. A concurrent
    // API scanner could otherwise legitimately purge before a later read fault
    // is armed. Endpoint and manual reconciliation still use the real service.
    await separation.beforeApplicationShutdown();
    // Only the independent S3 boundary is replaced. SQL, authorization,
    // projection, request idempotence and worker cleanup remain real.
    mocks.push(jest.spyOn(ledger, 'record').mockImplementation(async candidate => {
      recordCalls.push(candidate);
      if (unavailable === 'NOT_ATTEMPTED') throw new DeletionCommitError(unavailable);
      const previous = commitments.get(candidate.coupleId);
      if (!previous) commitments.set(candidate.coupleId, candidate);
      if (unavailable === 'CAS_UNCERTAIN') throw new DeletionCommitError(unavailable);
      return previous ?? candidate;
    }), jest.spyOn(ledger, 'read').mockImplementation(async key => {
      const coupleId = key.split('/').at(-1)!.slice(0, -5);
      if (coupleId === unreadableCouple) { refusedLedgerReads++; throw Error('isolated independent-record read outage'); }
      return commitments.get(coupleId) ?? null;
    }));
  });
  afterAll(async () => {
    if (f) { await worker.close(); await f.close(); }
    for (const mock of mocks) mock.mockRestore();
  });
  async function bootstrap(actor: TestAccount) {
    return (await f.http(actor, 'get', '/v1/me/bootstrap').expect(200)).body as Bootstrap;
  }
  async function linked(status: 'ACTIVE' | 'PENDING_NICKNAMES') {
    const a = await f.account(); const b = await f.account();
    const generateKey = randomUUID(); const acceptKey = randomUUID();
    const first = (await f.http(a, 'post', '/v1/couple/invitations', {}, generateKey).expect(201)).body as Bootstrap;
    const second = (await f.http(b, 'post', '/v1/couple/invitations', {}).expect(201)).body as Bootstrap;
    const accepted = (await f.http(b, 'post', '/v1/couple/invitations/accept', { code: first.invitation!.code }, acceptKey).expect(201)).body as Bootstrap;
    const coupleId = accepted.couple!.id;
    if (status === 'ACTIVE') {
      await f.http(a, 'put', '/v1/couple/partner-nickname', { coupleId, nickname: 'Soleil', expectedVersion: 0 }).expect(200);
      await f.http(b, 'put', '/v1/couple/partner-nickname', { coupleId, nickname: 'Lune', expectedVersion: 0 }).expect(200);
    }
    return { a, b, coupleId, generateKey, acceptKey, oldCodes: [first.invitation!.code, second.invitation!.code] };
  }

  it.each(['note', 'text', 'schedule', 'reveal', 'nickname', 'generate', 'old-code-accept'] as const)(
    'serializes END against %s without deadlock, old-content resurrection or code/session rotation', async kind => {
      const p = await linked('ACTIVE'); const outsider = await f.account();
      const thread = await f.discussion(p.a, p.coupleId); const notes = `/v1/couples/${p.coupleId}/notes`;
      const chat = `/v1/couples/${p.coupleId}/discussions/${thread.id}`;
      const sessionIds = [p.a.sessionId, p.b.sessionId];
      const sessions = await f.db.client.session.findMany({ where: { id: { in: sessionIds } }, orderBy: { id: 'asc' } });
      const commandKey = randomUUID(); let revealId: string | undefined;
      let write: () => Promise<number>;
      if (kind === 'note') write = async () => (await f.http(p.b, 'post', notes, { content: 'CONCURRENT_OLD_SPACE_NOTE' }, commandKey)).status;
      else if (kind === 'text') write = async () => (await f.http(p.b, 'post', `${chat}/messages`, { kind: 'TEXT', content: 'CONCURRENT_OLD_SPACE_TEXT' }, commandKey)).status;
      else if (kind === 'nickname') write = async () => (await f.http(p.b, 'put', '/v1/couple/partner-nickname', {
        coupleId: p.coupleId, nickname: 'Astre', expectedVersion: 1,
      }, commandKey)).status;
      else if (kind === 'generate') write = async () => (await f.http(p.b, 'post', '/v1/couple/invitations', {}, commandKey)).status;
      else if (kind === 'old-code-accept') write = async () => (await f.http(outsider, 'post', '/v1/couple/invitations/accept', { code: p.oldCodes[0] }, commandKey)).status;
      else if (kind === 'schedule') {
        const note = authorNoteResponseSchema.parse((await f.http(p.b, 'post', notes, { content: 'CONCURRENT_OLD_SPACE_SCHEDULE' }).expect(201)).body).note;
        const future = new Date(Date.now() + 3600_000); future.setUTCSeconds(0, 0);
        const body = { expectedVersion: note.version, localDateTime: future.toISOString().slice(0, 16),
          timeZone: 'UTC', offsetMinutes: 0, revealAt: future.toISOString() };
        write = async () => (await f.http(p.b, 'post', `${notes}/${note.id}/schedule`, body, commandKey)).status;
      } else {
        // Construct an initially due fixture, as in sharing.integration.ts.
        // Never retime an existing immutable schedule or weaken its triggers.
        // This exercises the real worker, not a natural wall-clock reveal.
        const event = await f.db.client.$transaction(async tx => {
          const rows = await tx.$queryRaw<{ instant: Date }[]>`SELECT clock_timestamp() - interval '1 second' AS instant`;
          const due = rows[0]!.instant;
          const note = await tx.note.create({ data: {
            coupleId: p.coupleId, authorUserId: p.b.userId, content: 'CONCURRENT_OLD_SPACE_REVEAL',
            visibility: 'SCHEDULED', revealAt: due, scheduledLocalDateTime: due.toISOString().slice(0, 16),
            scheduledTimeZone: 'UTC', scheduledOffsetMinutes: 0, sharingKey: randomUUID(), sharingRequestDigest: '0'.repeat(64),
          } });
          const discussion = await tx.discussion.create({ data: { noteId: note.id, coupleId: p.coupleId, openedAt: due } });
          await tx.noteCreationReceipt.create({ data: { authorUserId: p.b.userId, key: randomUUID(), noteId: note.id, requestDigest: '0'.repeat(64) } });
          return tx.noteOutbox.create({ data: { noteId: note.id, coupleId: p.coupleId, discussionId: discussion.id,
            kind: 'REVEAL', dueAt: due, availableAt: due } });
        });
        revealId = event.id;
        write = async () => await f.app.get(NoteOutboxService).process(event.id) ? 200 : 204;
      }
      // Both actual requests/jobs are dispatched together. The test accepts
      // either serialized order; it never assumes which operation wins.
      const [ended, status] = await boundedRace(Promise.all([
        f.http(p.a, 'post', path(p.coupleId), confirmation), write(),
      ]));
      expect(ended.status).toBe(201); expect(response(ended.body).separation.state).toBe('ENDED');
      const allowed = kind === 'reveal' ? [200, 204] : kind === 'generate' ? [201, 409, 503]
        : kind === 'old-code-accept' ? [404, 503] : kind === 'nickname' ? [200, 403, 503] : [201, 403, 503];
      expect(allowed).toContain(status);
      await worker.clean();
      for (const count of [await f.db.client.note.count({ where: { coupleId: p.coupleId } }),
        await f.db.client.discussion.count({ where: { coupleId: p.coupleId } }),
        await f.db.client.chatMessage.count({ where: { coupleId: p.coupleId } }),
        await f.db.client.voiceUpload.count({ where: { coupleId: p.coupleId } }),
        await f.db.client.mediaAsset.count({ where: { coupleId: p.coupleId } }),
        await f.db.client.noteOutbox.count({ where: { coupleId: p.coupleId } }),
        await f.db.client.discussionOutbox.count({ where: { coupleId: p.coupleId } }),
        await f.db.client.discussionLifecycleOutbox.count({ where: { coupleId: p.coupleId } }),
        await f.db.client.nicknameAssignment.count({ where: { coupleId: p.coupleId } })]) expect(count).toBe(0);
      if (revealId) expect(await f.app.get(NoteOutboxService).process(revealId)).toBeNull();
      // Old retry caches cannot return old code envelopes or recreate the old
      // link, including after expiry and permanent removal of those caches.
      const generateCache = { scope: `invitation-generate:${p.a.userId}`, key: p.generateKey };
      const acceptCache = { scope: `invitation-accept:${p.b.userId}`, key: p.acceptKey };
      await f.db.client.idempotencyRecord.update({ where: { scope_key: generateCache }, data: { expiresAt: new Date(0) } });
      await f.db.client.idempotencyRecord.update({ where: { scope_key: acceptCache }, data: { expiresAt: new Date(0) } });
      await f.http(p.a, 'post', '/v1/couple/invitations', {}, p.generateKey).expect(409);
      await f.http(p.b, 'post', '/v1/couple/invitations/accept', { code: p.oldCodes[0] }, p.acceptKey).expect(409);
      await f.db.client.idempotencyRecord.delete({ where: { scope_key: generateCache } });
      await f.db.client.idempotencyRecord.delete({ where: { scope_key: acceptCache } });
      const invitations = await f.db.client.invitation.findMany({ where: { ownerId: { in: [p.a.userId, p.b.userId] }, epoch: 1 }, orderBy: { id: 'asc' } });
      expect(invitations).toHaveLength(2);
      const own = await bootstrap(p.a);
      expect((await f.http(p.a, 'post', '/v1/couple/invitations', {}, p.generateKey).expect(201)).body.invitation).toEqual(own.invitation);
      await f.http(p.b, 'post', '/v1/couple/invitations/accept', { code: p.oldCodes[0] }, p.acceptKey).expect(404);
      for (const actor of [p.a, p.b]) {
        const solo = await bootstrap(actor);
        expect(solo).toMatchObject({ gate: 'INVITATION', couple: null, separation: { coupleId: p.coupleId } });
        expect(p.oldCodes).not.toContain(solo.invitation!.code);
        expect((await bootstrap(actor)).invitation).toEqual(solo.invitation);
        expect((await f.http(actor, 'post', '/v1/couple/invitations', {}).expect(201)).body.invitation).toEqual(solo.invitation);
      }
      expect(await f.db.client.invitation.findMany({ where: { ownerId: { in: [p.a.userId, p.b.userId] }, epoch: 1 }, orderBy: { id: 'asc' } })).toEqual(invitations);
      expect(await f.db.client.session.findMany({ where: { id: { in: sessionIds } }, orderBy: { id: 'asc' } })).toEqual(sessions);
      expect(await f.db.client.membership.count({ where: { coupleId: p.coupleId, endedAt: null } })).toBe(0);
      expect(await f.db.client.membership.count({ where: { userId: outsider.userId, endedAt: null } })).toBe(0);
    }, 30_000);

  it.each(['ACTIVE', 'PENDING_NICKNAMES'] as const)('ends %s with one member, retaining both sessions and generating each new code only once', async status => {
    const p = await linked(status); const outsider = await f.account();
    const before = await f.db.client.user.findMany({ where: { id: { in: [p.a.userId, p.b.userId] } } });
    expect(response((await f.http(p.a, 'get', path(p.coupleId)).expect(200)).body).separation.state).toBe('LINKED');
    const ended = response((await f.http(p.a, 'post', path(p.coupleId), confirmation).expect(201)).body);
    expect(ended.separation.state).toBe('ENDED');
    expect(ended.bootstrap).toMatchObject({ gate: 'INVITATION', couple: null, separation: { coupleId: p.coupleId } });
    const codes: string[] = [];
    for (const actor of [p.a, p.b]) {
      const current = await bootstrap(actor); codes.push(current.invitation!.code);
      expect(current).toMatchObject({ gate: 'INVITATION', couple: null, separation: { coupleId: p.coupleId } });
      expect(p.oldCodes).not.toContain(current.invitation!.code);
      const row = await f.db.client.user.findUniqueOrThrow({ where: { id: actor.userId } });
      expect(row.invitationEpoch).toBe(before.find(user => user.id === actor.userId)!.invitationEpoch + 1);
      expect(row.version).toBeGreaterThan(before.find(user => user.id === actor.userId)!.version);
      expect(await f.db.client.session.findUniqueOrThrow({ where: { id: actor.sessionId } })).toMatchObject({ revokedAt: null });
      await f.http(actor, 'get', `/v1/couples/${p.coupleId}/notes`).expect(403);
      for (let read = 0; read < 2; read++) expect((await bootstrap(actor)).invitation).toEqual(current.invitation);
      expect((await f.http(actor, 'post', '/v1/couple/invitations', {}).expect(201)).body.invitation).toEqual(current.invitation);
      expect(await f.db.client.invitation.count({ where: { ownerId: actor.userId, epoch: row.invitationEpoch } })).toBe(1);
    }
    expect(new Set(codes).size).toBe(2);
    for (const code of p.oldCodes) await f.http(outsider, 'post', '/v1/couple/invitations/accept', { code }).expect(404);
    expect(await f.db.client.membership.count({ where: { coupleId: p.coupleId, endedAt: null } })).toBe(0);
    expect(await f.db.client.nicknameAssignment.count({ where: { coupleId: p.coupleId } })).toBe(0);
    expect(commitments.get(p.coupleId)!.endedByUserId).toBe(p.a.userId);
  });

  it('serializes two members and keeps the domain receipt after ordinary retry-cache expiry or deletion', async () => {
    const p = await f.pair(); const keys = [randomUUID(), randomUUID()];
    const ended = await Promise.all([p.a, p.b].map((actor, index) =>
      f.http(actor, 'post', path(p.coupleId), confirmation, keys[index]!).expect(201)));
    expect(ended.map(reply => response(reply.body).separation.state)).toEqual(['ENDED', 'ENDED']);
    const original = await f.db.client.coupleSeparation.findUniqueOrThrow({ where: { coupleId: p.coupleId } });
    const invitations = await f.db.client.invitation.findMany({ where: { ownerId: { in: [p.a.userId, p.b.userId] }, epoch: 1 }, orderBy: { id: 'asc' } });
    expect(invitations).toHaveLength(2);
    await f.db.client.coupleSeparationReceipt.updateMany({ where: { coupleId: p.coupleId }, data: { createdAt: new Date(0) } });
    await f.db.client.idempotencyRecord.deleteMany({ where: { key: { in: keys } } });
    for (const [index, actor] of [p.a, p.b].entries()) {
      expect(response((await f.http(actor, 'post', path(p.coupleId), confirmation, keys[index]!).expect(201)).body).separation.state).toBe('ENDED');
      await f.http(actor, 'post', path(p.coupleId), confirmation, randomUUID()).expect(201);
    }
    expect(await f.db.client.coupleSeparation.findUniqueOrThrow({ where: { coupleId: p.coupleId } })).toEqual(original);
    expect(await f.db.client.invitation.findMany({ where: { ownerId: { in: [p.a.userId, p.b.userId] }, epoch: 1 }, orderBy: { id: 'asc' } })).toEqual(invitations);
    expect(recordCalls.filter(candidate => candidate.coupleId === p.coupleId)).toHaveLength(1);
    expect(await f.db.client.coupleSeparationReceipt.count({ where: { coupleId: p.coupleId } })).toBe(4);
  });

  it('rejects non-confirming, foreign and revoked-session requests and keeps historical END private', async () => {
    const p = await f.pair(); const outsider = await f.account(); const url = path(p.coupleId);
    for (const body of [{ consentVersion: 1, confirmSeparation: false }, { consentVersion: 2, confirmSeparation: true },
      { ...confirmation, partnerConsent: true }]) await f.http(p.a, 'post', url, body).expect(400);
    await f.http(outsider, 'get', url).expect(403);
    await f.http(outsider, 'post', url, confirmation).expect(403);
    await f.http(p.b, 'post', '/v1/auth/session/logout', {}).expect(204);
    await f.http(p.b, 'post', url, confirmation).expect(401);
    expect(commitments.has(p.coupleId)).toBe(false);
    await f.http(p.a, 'post', url, confirmation).expect(201);
    expect(response((await f.http(p.a, 'get', url).expect(200)).body).separation.state).toBe('ENDED');
    await f.http(outsider, 'get', url).expect(403);
    await f.http(outsider, 'get', path(randomUUID())).expect(403);
  });

  it('purges private and scheduled notes, messages, uploads, fragments and stale jobs after a safely retried ledger read', async () => {
    const p = await f.pair(); const notes = `/v1/couples/${p.coupleId}/notes`;
    const privateNote = authorNoteResponseSchema.parse((await f.http(p.b, 'post', notes, { content: 'SEPARATION_PRIVATE_SENTINEL' }).expect(201)).body).note;
    const futureNote = authorNoteResponseSchema.parse((await f.http(p.a, 'post', notes, { content: 'SEPARATION_SCHEDULED_SENTINEL' }).expect(201)).body).note;
    const future = new Date(Date.now() + 3600_000); future.setUTCSeconds(0, 0);
    await f.http(p.a, 'post', `${notes}/${futureNote.id}/schedule`, { expectedVersion: futureNote.version,
      localDateTime: future.toISOString().slice(0, 16), timeZone: 'UTC', offsetMinutes: 0, revealAt: future.toISOString() }).expect(201);
    await f.http(p.b, 'post', `${notes}/${futureNote.id}/share-request`, {}).expect(201);
    const reveal = await f.db.client.noteOutbox.findFirstOrThrow({ where: { noteId: futureNote.id, kind: 'REVEAL' } });
    await f.http(p.a, 'post', `${p.path}/messages`, { kind: 'TEXT', content: 'SEPARATION_CHAT_SENTINEL' }).expect(201);
    const uploadKey = randomUUID();
    const initialized = voiceUploadResponseSchema.parse((await f.http(p.a, 'post', `${p.path}/voice-uploads`, {
      contentType: 'audio/ogg', codec: 'opus', channels: 1, byteSize: 1, durationMs: 1, sha256: 'a'.repeat(64),
      chunks: [{ index: 0, byteSize: 1, sha256: 'a'.repeat(64) }],
    }, uploadKey).expect(201)).body);
    const upload = await f.db.client.voiceUpload.findUniqueOrThrow({ where: { id: initialized.upload.id }, include: { fragments: true } });
    const assetKey = `${process.env.MEDIA_OBJECT_PREFIX ?? 'v3/voice/'}${randomUUID()}/assembled.ogg`;
    await f.db.client.mediaAsset.create({ data: { authorUserId: p.a.userId, coupleId: p.coupleId, discussionId: p.discussionId,
      objectKey: assetKey, byteSize: 1, durationMs: 1, sha256: 'b'.repeat(64) } });
    await f.http(p.a, 'post', path(p.coupleId), confirmation).expect(201);
    for (const actor of [p.a, p.b]) {
      await f.http(actor, 'get', p.path).expect(403);
      await f.http(actor, 'get', `${p.path}/messages`).expect(403);
      await f.http(actor, 'get', `${notes}/${privateNote.id}`).expect(403);
    }
    await f.http(p.a, 'post', `${p.path}/voice-uploads/${upload.id}/finalize`, {}, uploadKey).expect(403);
    await f.db.client.coupleSeparation.update({ where: { coupleId: p.coupleId }, data: { availableAt: new Date(0) } });
    const beforeRefusal = refusedLedgerReads;
    unreadableCouple = p.coupleId;
    try { await worker.clean(); } finally { unreadableCouple = null; }
    expect(refusedLedgerReads).toBe(beforeRefusal + 1);
    expect(await f.db.client.note.findUnique({ where: { id: privateNote.id } })).not.toBeNull();
    await f.db.client.coupleSeparation.update({ where: { coupleId: p.coupleId }, data: { availableAt: new Date(0) } });
    await worker.clean();
    for (const count of [await f.db.client.note.count({ where: { coupleId: p.coupleId } }),
      await f.db.client.discussion.count({ where: { coupleId: p.coupleId } }),
      await f.db.client.chatMessage.count({ where: { coupleId: p.coupleId } }),
      await f.db.client.voiceUpload.count({ where: { coupleId: p.coupleId } }),
      await f.db.client.mediaAsset.count({ where: { coupleId: p.coupleId } }),
      await f.db.client.mediaFragment.count({ where: { uploadId: upload.id } }),
      await f.db.client.noteOutbox.count({ where: { coupleId: p.coupleId } }),
      await f.db.client.discussionOutbox.count({ where: { coupleId: p.coupleId } })]) expect(count).toBe(0);
    for (const objectKey of [assetKey, upload.assembledKey, ...upload.fragments.map(fragment => fragment.objectKey)]) {
      expect(await f.db.client.mediaPurge.findUnique({ where: { objectKey } })).not.toBeNull();
    }
    expect(await f.app.get(NoteOutboxService).process(reveal.id)).toBeNull();
    expect(await f.db.client.note.count({ where: { coupleId: p.coupleId } })).toBe(0);
    expect(await f.db.client.coupleSeparation.findUniqueOrThrow({ where: { coupleId: p.coupleId } })).toMatchObject({ purgedAt: expect.any(Date) });
  });

  it('retries old END against a fresh bootstrap without ending or revealing a later couple', async () => {
    const p = await f.pair(); const key = randomUUID();
    const nicknameKey = randomUUID();
    const oldNickname = { coupleId: p.coupleId, nickname: 'Soleil', expectedVersion: 1 };
    await f.http(p.a, 'put', '/v1/couple/partner-nickname', oldNickname, nicknameKey).expect(200);
    expect(await f.db.client.idempotencyRecord.findUnique({ where: { scope_key: { scope: `nickname:${p.a.userId}`, key: nicknameKey } } })).not.toBeNull();
    const ended = response((await f.http(p.a, 'post', path(p.coupleId), confirmation, key).expect(201)).body);
    const c = await f.account();
    const joined = (await f.http(c, 'post', '/v1/couple/invitations/accept', { code: ended.bootstrap.invitation!.code }).expect(201)).body as Bootstrap;
    const nextId = joined.couple!.id; expect(nextId).not.toBe(p.coupleId);
    for (const actor of [p.a, c]) await f.http(actor, 'put', '/v1/couple/partner-nickname', { coupleId: nextId, nickname: 'Astre', expectedVersion: 0 }).expect(200);
    const newNote = authorNoteResponseSchema.parse((await f.http(p.a, 'post', `/v1/couples/${nextId}/notes`, { content: 'LATER_SPACE_MUST_SURVIVE' }).expect(201)).body).note;
    const epochInvitations = await f.db.client.invitation.findMany({ where: { ownerId: p.a.userId }, orderBy: { id: 'asc' } });
    const nextNickname = await f.db.client.nicknameAssignment.findUniqueOrThrow({ where: { coupleId_authorUserId: { coupleId: nextId, authorUserId: p.a.userId } } });
    // A delayed C1 operation cannot return a cached C1 success or mutate C2,
    // even after the ordinary retry cache has expired and been removed.
    await f.http(p.a, 'put', '/v1/couple/partner-nickname', oldNickname, nicknameKey).expect(403);
    await f.db.client.idempotencyRecord.update({ where: { scope_key: { scope: `nickname:${p.a.userId}`, key: nicknameKey } }, data: { expiresAt: new Date(0) } });
    await f.http(p.a, 'put', '/v1/couple/partner-nickname', oldNickname, nicknameKey).expect(403);
    await f.db.client.idempotencyRecord.delete({ where: { scope_key: { scope: `nickname:${p.a.userId}`, key: nicknameKey } } });
    await f.http(p.a, 'put', '/v1/couple/partner-nickname', oldNickname, nicknameKey).expect(403);
    expect(await f.db.client.nicknameAssignment.findUniqueOrThrow({ where: { coupleId_authorUserId: { coupleId: nextId, authorUserId: p.a.userId } } })).toEqual(nextNickname);
    for (const retryKey of [key, randomUUID()]) {
      const retry = response((await f.http(p.a, 'post', path(p.coupleId), confirmation, retryKey).expect(201)).body);
      expect(retry.separation).toEqual(ended.separation);
      expect(retry.bootstrap).toMatchObject({ gate: 'READY', couple: { id: nextId }, invitation: null });
      expect(retry.bootstrap).not.toHaveProperty('separation');
    }
    await f.http(p.a, 'post', path(nextId), confirmation, key).expect(409);
    await f.http(c, 'get', path(p.coupleId)).expect(403);
    expect(await f.db.client.couple.findUniqueOrThrow({ where: { id: nextId } })).toMatchObject({ status: 'ACTIVE', endedAt: null });
    expect(await f.db.client.note.findUniqueOrThrow({ where: { id: newNote.id } })).toMatchObject({ content: 'LATER_SPACE_MUST_SURVIVE' });
    expect(await f.db.client.invitation.findMany({ where: { ownerId: p.a.userId }, orderBy: { id: 'asc' } })).toEqual(epochInvitations);
    await f.http(p.a, 'get', `/v1/couples/${nextId}/notes/${p.noteId}`).expect(404);
  });

  it('leaves the existing space accessible when no irreversible PUT was attempted', async () => {
    const p = await f.pair(); unavailable = 'NOT_ATTEMPTED';
    try {
      await f.http(p.a, 'post', path(p.coupleId), confirmation).expect(503);
      await f.http(p.b, 'get', p.path).expect(200);
      expect((await f.db.client.user.findUniqueOrThrow({ where: { id: p.a.userId } })).invitationEpoch).toBe(0);
    } finally { unavailable = null; }
    expect(commitments.has(p.coupleId)).toBe(false);
    expect(response((await f.http(p.a, 'get', path(p.coupleId)).expect(200)).body).separation.state).toBe('LINKED');
  });

  it('retains the barrier after an accepted but ambiguous PUT and reconciles it without a second confirmation', async () => {
    const p = await f.pair(); unavailable = 'CAS_UNCERTAIN';
    try {
      await f.http(p.a, 'post', path(p.coupleId), confirmation).expect(503);
      await f.http(p.b, 'get', p.path).expect(503);
      await f.http(p.b, 'get', '/v1/me/bootstrap').expect(503);
      expect(await f.db.client.couple.findUniqueOrThrow({ where: { id: p.coupleId } })).toMatchObject({ status: 'ACTIVE', endedAt: null });
      expect(commitments.has(p.coupleId)).toBe(true);
    } finally { unavailable = null; await separation.reconcilePending(); }
    expect((await bootstrap(p.b)).gate).toBe('INVITATION');
    await f.http(p.b, 'get', p.path).expect(403);
    expect(response((await f.http(p.b, 'get', path(p.coupleId)).expect(200)).body).separation.state).toBe('ENDED');
    expect(await f.db.client.coupleSeparationReceipt.count({ where: { coupleId: p.coupleId } })).toBe(1);
  });

  it('retains the first act and operation UUID when SQL rolls back after the independent commitment', async () => {
    const p = await f.pair(); const key = randomUUID(); const client = f.app.get(DatabaseService).client;
    const original = client.$transaction.bind(client); let injected = false;
    const spy = jest.spyOn(client, '$transaction').mockImplementation((async (run: (tx: Transaction) => Promise<unknown>, options: object) => original(async tx => {
      const result = await run(tx);
      if (!injected && commitments.has(p.coupleId)) { injected = true; throw { code: 'P2034' }; }
      return result;
    }, options)) as never);
    try { expect(response((await f.http(p.a, 'post', path(p.coupleId), confirmation, key).expect(201)).body).separation.state).toBe('ENDED'); }
    finally { spy.mockRestore(); }
    expect(injected).toBe(true);
    expect(commitments.get(p.coupleId)!.operationId).toBe(key);
    expect(recordCalls.filter(candidate => candidate.coupleId === p.coupleId)).toHaveLength(1);
    expect(await f.db.client.coupleSeparationReceipt.count({ where: { authorUserId: p.a.userId, operationId: key } })).toBe(1);
    for (const actor of [p.a, p.b]) expect((await f.db.client.user.findUniqueOrThrow({ where: { id: actor.userId } })).invitationEpoch).toBe(1);
  });
});
