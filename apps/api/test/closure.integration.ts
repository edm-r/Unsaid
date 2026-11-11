import { randomUUID } from 'node:crypto';
import type { Socket as ServerSocket } from 'socket.io';
import { io, type Socket } from 'socket.io-client';
import { closureResponseSchema, type DiscussionLifecycleChanged } from '@unsaid/contracts';
import { chatFixture } from './chat-fixture.js';
import { DeletionCommitError, DeletionLedgerService, type DeletionManifest } from '../src/discussions/deletion-ledger.service.js';
import { ClosureWorker } from '../src/discussions/closure-worker.js';
import { DatabaseService } from '../src/database/database.service.js';
import type { Transaction } from '../src/database/transactions.js';
import { RedisService } from '../src/queue/redis.service.js';
import { NotesRealtimeService } from '../src/realtime/notes-realtime.service.js';

const jest = (import.meta as ImportMeta & { jest: typeof globalThis.jest }).jest;
const confirmation = { consentVersion: 1, confirmDeletion: true };

describe('two-person closure over isolated real PostgreSQL/Redis and HTTP', () => {
  let f: Awaited<ReturnType<typeof chatFixture>>; let ledger: DeletionLedgerService; let worker: ClosureWorker;
  const commitments = new Map<string, DeletionManifest>(); const mocks: { mockRestore(): void }[] = [];
  let unavailable: 'NOT_ATTEMPTED' | 'CAS_UNCERTAIN' | null = null;
  beforeAll(async () => {
    f = await chatFixture(); ledger = f.app.get(DeletionLedgerService); worker = f.app.get(ClosureWorker);
    // Ordinary integrations have no egress. Only the external S3 transport is
    // replaced here; the separate real-S3 suite validates the actual registry.
    mocks.push(jest.spyOn(ledger, 'record').mockImplementation(async candidate => {
      if (unavailable) throw new DeletionCommitError(unavailable);
      const previous = commitments.get(candidate.discussionId);
      if (!previous) commitments.set(candidate.discussionId, candidate);
      return previous ?? candidate;
    }), jest.spyOn(ledger, 'read').mockImplementation(async key => commitments.get(key.split('/').at(-1)!.slice(0, -5)) ?? null));
  });
  afterAll(async () => { for (const mock of mocks) mock.mockRestore(); if (f) { await worker.close(); await f.close(); } });

  it('keeps the chat open after one explicit agreement, including same-user retries and no-action Plus tard', async () => {
    const p = await f.pair(); const path = `${p.path}/closure`; const key = randomUUID();
    expect(closureResponseSchema.parse((await f.http(p.a, 'get', path).expect(200)).body).closure.state).toBe('OPEN');
    const first = closureResponseSchema.parse((await f.http(p.a, 'post', path, confirmation, key).expect(201)).body);
    expect(first.closure).toMatchObject({ state: 'PENDING', ownConsent: true });
    for (const operation of [key, randomUUID(), randomUUID()]) {
      expect(closureResponseSchema.parse((await f.http(p.a, 'post', path, confirmation, operation).expect(201)).body).closure).toEqual(first.closure);
    }
    // Examining/dismissing a panel is read-only and never supplies consent.
    for (let i = 0; i < 2; i++) expect(closureResponseSchema.parse((await f.http(p.b, 'get', path).expect(200)).body).closure)
      .toEqual({ ...first.closure, ownConsent: false });
    await f.http(p.b, 'post', `${p.path}/messages`, { kind: 'TEXT', content: 'Still accessible before the second agreement' }).expect(201);
    await f.http(p.a, 'get', `${p.path}/messages`).expect(200);
    expect(commitments.has(p.discussionId)).toBe(false);
    expect(await f.db.client.discussion.findUniqueOrThrow({ where: { id: p.discussionId } })).toMatchObject({ state: 'OPEN' });
  });
  it('serializes two simultaneous panels, immediately denies content, then purges the origin note and all private children', async () => {
    const p = await f.pair(); const textKey = randomUUID();
    await f.http(p.a, 'post', `${p.path}/messages`, { kind: 'TEXT', content: 'CLOSURE_PRIVATE_SENTINEL' }, textKey).expect(201);
    const responses = await Promise.all([p.a, p.b].map(actor => f.http(actor, 'post', `${p.path}/closure`, confirmation).expect(201)));
    expect(responses.map(r => closureResponseSchema.parse(r.body).closure.state).sort()).toEqual(['DELETED', 'PENDING']);
    for (const actor of [p.a, p.b]) {
      await f.http(actor, 'get', p.path).expect(404);
      await f.http(actor, 'get', `${p.path}/messages`).expect(404);
      await f.http(actor, 'get', `/v1/couples/${p.coupleId}/notes/${p.noteId}`).expect(404);
      expect(closureResponseSchema.parse((await f.http(actor, 'get', `${p.path}/closure`).expect(200)).body).closure.state).toBe('DELETED');
    }
    expect(await f.db.client.couple.findUniqueOrThrow({ where: { id: p.coupleId } })).toMatchObject({ notesVersion: 1 });
    await worker.clean();
    expect(await f.db.client.note.findUnique({ where: { id: p.noteId } })).toBeNull();
    expect(await f.db.client.discussion.findUnique({ where: { id: p.discussionId } })).toBeNull();
    expect(await f.db.client.chatMessage.count({ where: { discussionId: p.discussionId } })).toBe(0);
    expect(await f.db.client.discussionClosure.findUniqueOrThrow({ where: { discussionId: p.discussionId } }))
      .toMatchObject({ proposerUserId: null, consentingUserId: null, purgedAt: expect.any(Date), deletedAt: expect.any(Date) });
    expect(await f.db.client.messageCreationReceipt.count({ where: { authorUserId: p.a.userId, operationId: textKey } })).toBe(1);
    expect(await f.db.client.noteCreationReceipt.count({ where: { noteId: p.noteId } })).toBe(1);
    await f.http(p.a, 'post', `${p.path}/messages`, { kind: 'TEXT', content: 'CLOSURE_PRIVATE_SENTINEL' }, textKey).expect(404);
    expect((await f.http(p.a, 'get', `/v1/couples/${p.coupleId}/notes`).expect(200)).body.items).toEqual([]);
  });
  it('rejects malformed/nonconfirming, foreign, pre-revelation and revoked requests without recording a deletion', async () => {
    const p = await f.pair(); const outsider = await f.account(); const path = `${p.path}/closure`;
    await f.http(p.a, 'post', path, { consentVersion: 1, confirmDeletion: false }).expect(400);
    await f.http(p.a, 'post', path, { consentVersion: 2, confirmDeletion: true }).expect(400);
    await f.http(p.a, 'post', path, { ...confirmation, secondUserId: p.b.userId }).expect(400);
    await f.http(outsider, 'post', path, confirmation).expect(403);
    await f.db.client.discussion.update({ where: { id: p.discussionId }, data: { openedAt: new Date(Date.now() + 60_000) } });
    await f.http(p.a, 'post', path, confirmation).expect(404);
    await f.db.client.discussion.update({ where: { id: p.discussionId }, data: { openedAt: new Date(0) } });
    await f.http(p.a, 'post', path, confirmation).expect(201);
    await f.http(p.b, 'post', '/v1/auth/session/logout', {}).expect(204);
    await f.http(p.b, 'post', path, confirmation).expect(401);
    expect(commitments.has(p.discussionId)).toBe(false);
  });
  it('does not queue a closure when storage fails before any destructive CAS', async () => {
    const p = await f.pair(); const path = `${p.path}/closure`;
    await f.http(p.a, 'post', path, confirmation).expect(201);
    unavailable = 'NOT_ATTEMPTED';
    try {
      await f.http(p.b, 'post', path, confirmation).expect(503);
      await f.http(p.a, 'get', `${p.path}/messages`).expect(200);
      expect(await f.db.client.discussion.findUniqueOrThrow({ where: { id: p.discussionId } })).toMatchObject({ state: 'OPEN' });
    } finally { unavailable = null; }
    expect(closureResponseSchema.parse((await f.http(p.a, 'get', path).expect(200)).body).closure.state).toBe('PENDING');
    expect(commitments.has(p.discussionId)).toBe(false);
    expect(closureResponseSchema.parse((await f.http(p.b, 'post', path, confirmation).expect(201)).body).closure.state).toBe('DELETED');
    expect(commitments.has(p.discussionId)).toBe(true);
    await f.http(p.a, 'get', `${p.path}/messages`).expect(404);
  });
  it('keeps the barrier for a genuinely attempted ambiguous CAS and reconciles that act without another consent', async () => {
    const p = await f.pair(); const path = `${p.path}/closure`;
    await f.http(p.a, 'post', path, confirmation).expect(201);
    unavailable = 'CAS_UNCERTAIN';
    try {
      await f.http(p.b, 'post', path, confirmation).expect(503);
      await f.http(p.a, 'get', `${p.path}/messages`).expect(503);
    } finally { unavailable = null; }
    expect(closureResponseSchema.parse((await f.http(p.a, 'get', path).expect(200)).body).closure.state).toBe('DELETED');
    await f.http(p.a, 'get', `${p.path}/messages`).expect(404);
  });
  it('retains the confirmation UUID when COMMIT rolls back after the S3 commitment and the transaction retries', async () => {
    const p = await f.pair(); const path = `${p.path}/closure`; const key = randomUUID();
    await f.http(p.a, 'post', path, confirmation).expect(201);
    const client = f.app.get(DatabaseService).client;
    const original = client.$transaction.bind(client); let injected = false;
    const spy = jest.spyOn(client, '$transaction').mockImplementation((async (run: (tx: Transaction) => Promise<unknown>, options: object) => original(async tx => {
      const result = await run(tx);
      if (!injected && commitments.has(p.discussionId)) { injected = true; throw { code: 'P2034' }; }
      return result;
    }, options)) as never);
    try {
      expect(closureResponseSchema.parse((await f.http(p.b, 'post', path, confirmation, key).expect(201)).body).closure.state).toBe('DELETED');
    } finally { spy.mockRestore(); }
    expect(injected).toBe(true);
    expect(await f.db.client.closureConfirmationReceipt.count({ where: { authorUserId: p.b.userId, operationId: key } })).toBe(1);
    const other = await f.discussion(p.a, p.coupleId);
    await f.http(p.b, 'post', `/v1/couples/${p.coupleId}/discussions/${other.id}/closure`, confirmation, key).expect(409);
    await worker.clean();
    const newKey = randomUUID(); await f.http(p.b, 'post', path, confirmation, newKey).expect(201);
    await f.http(p.b, 'post', `/v1/couples/${p.coupleId}/discussions/${other.id}/closure`, confirmation, newKey).expect(409);
  });
  it('serializes final agreement against text sending and rejects late voice finalization without resurrection', async () => {
    const p = await f.pair(); const key = randomUUID();
    const upload = (await f.http(p.a, 'post', `${p.path}/voice-uploads`, {
      contentType: 'audio/ogg', codec: 'opus', channels: 1, byteSize: 1, durationMs: 1, sha256: 'a'.repeat(64),
      chunks: [{ index: 0, byteSize: 1, sha256: 'a'.repeat(64) }],
    }, key).expect(201)).body;
    await f.http(p.a, 'post', `${p.path}/closure`, confirmation).expect(201);
    const [closed, sent] = await Promise.all([
      f.http(p.b, 'post', `${p.path}/closure`, confirmation),
      f.http(p.a, 'post', `${p.path}/messages`, { kind: 'TEXT', content: 'Concurrent send' }),
    ]);
    expect(closed.status).toBe(201); expect([201, 404, 503]).toContain(sent.status);
    await f.http(p.a, 'post', `${p.path}/voice-uploads/${upload.upload.id}/finalize`, {}, key).expect(404);
    await worker.clean();
    expect(await f.db.client.chatMessage.count({ where: { discussionId: p.discussionId } })).toBe(0);
    expect(await f.db.client.voiceUpload.count({ where: { discussionId: p.discussionId } })).toBe(0);
    expect(await f.db.client.mediaFragment.count({ where: { uploadId: upload.upload.id } })).toBe(0);
    expect(await f.db.client.mediaPurge.count({ where: { objectKey: { contains: upload.upload.id } } })).toBeGreaterThan(0);
  });
  it('publishes detached authenticated lifecycle hints even after the resource cascade is gone', async () => {
    const p = await f.pair(); let socket: Socket | undefined;
    const next = (event: string) => new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Lifecycle invalidation unavailable')), 5000);
      socket!.once(event, value => { clearTimeout(timer); resolve(value); });
    });
    try {
      socket = io(await f.app.getUrl(), { path: '/v1/realtime', transports: ['websocket'], autoConnect: false, reconnection: false,
        auth: { accessToken: p.b.token, coupleId: p.coupleId } });
      const initial = next('notes:changed'); socket.connect(); await initial;
      await f.http(p.a, 'post', `${p.path}/closure`, confirmation).expect(201);
      const pending = next('discussions:lifecycle'); await worker.publish();
      expect(await pending).toEqual({ coupleId: p.coupleId, discussionId: p.discussionId });
      await f.http(p.b, 'post', `${p.path}/closure`, confirmation).expect(201); await worker.clean();
      const removed = next('discussions:lifecycle'); await worker.publish();
      expect(await removed).toEqual({ coupleId: p.coupleId, discussionId: p.discussionId });
      expect(await f.db.client.discussion.findUnique({ where: { id: p.discussionId } })).toBeNull();
      const canonical = { coupleId: p.coupleId, discussionId: p.discussionId };
      const invalidDiscussionId = randomUUID();
      expect(await f.db.client.discussionClosure.findUnique({ where: { discussionId: invalidDiscussionId } })).toBeNull();
      const received: unknown[] = []; const receive = (value: unknown) => received.push(value);
      socket.on('discussions:lifecycle', receive);
      const lifecycle = f.app.get(NotesRealtimeService) as unknown as {
        authorizedLifecycleEmit(socket: ServerSocket, event: DiscussionLifecycleChanged): Promise<void>;
      };
      const authorize = lifecycle.authorizedLifecycleEmit.bind(lifecycle);
      const barrierEvent = 'test:lifecycle-processed'; const barrierNonce = randomUUID();
      const observed = jest.spyOn(lifecycle, 'authorizedLifecycleEmit').mockImplementation(async (serverSocket, event) => {
        // Observe the real auth/DB path; do not replace its decision or payload.
        await authorize(serverSocket, event);
        if (event.discussionId === invalidDiscussionId && serverSocket.id === socket?.id) {
          // Same transport: any hint emitted by that call precedes this marker.
          serverSocket.emit(barrierEvent, barrierNonce);
        }
      });
      try {
        const redis = f.app.get(RedisService).client;
        const channel = `${process.env.QUEUE_PREFIX}:discussions-lifecycle`;
        // Deletion and purge can leave separate, legitimate outbox hints.
        // Also deliver explicit duplicates so an empty-array assertion cannot
        // accidentally stand in for rejecting this particular invalid UUID.
        for (let i = 0; i < 2; i++) {
          const duplicate = next('discussions:lifecycle');
          await redis.publish(channel, JSON.stringify(canonical));
          expect(await duplicate).toEqual(canonical);
        }
        const processed = next(barrierEvent);
        await redis.publish(channel, JSON.stringify({ coupleId: p.coupleId, discussionId: invalidDiscussionId }));
        expect(await processed).toBe(barrierNonce);
        expect(received.length).toBeGreaterThanOrEqual(2);
        expect(received).not.toContainEqual({ coupleId: p.coupleId, discussionId: invalidDiscussionId });
        // Reject every foreign/unknown payload, while permitting only genuine
        // repeats of the canonical, still-authorized content-free hint.
        expect(received).toEqual(received.map(() => canonical));
      } finally {
        observed.mockRestore(); socket.off('discussions:lifecycle', receive);
      }
    } finally { socket?.disconnect(); }
  });
});
