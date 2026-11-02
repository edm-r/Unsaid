import 'reflect-metadata';
import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { Client } from 'pg';
import { authorNoteResponseSchema, noteCardResponseSchema, notesPageSchema } from '@unsaid/contracts';
import { createApp } from '../src/create-app.js';
import { runtimeConfig } from '../src/config/runtime-config.js';
import { DatabaseService } from '../src/database/database.service.js';
import { AuthConfig } from '../src/auth/auth-config.js';
import { NotesService } from '../src/notes/notes.service.js';
import { RedisService } from '../src/queue/redis.service.js';
import { transaction } from '../src/database/transactions.js';
import { configureRuntimeRole } from '../src/operations/configure-runtime-role.js';

const runtime = runtimeConfig();
if (process.env.ALLOW_SERVER_INTEGRATION_TESTS !== '1' || process.env.NODE_ENV !== 'test'
  || !/^\/unsaid_test_[a-z0-9_]+$/.test(new URL(runtime.databaseUrl).pathname) || !runtime.queuePrefix.startsWith('unsaid-test-')) {
  throw Error('Notes integration requires isolated server test services');
}
type Account = { userId: string; sessionId: string; token: string; origin: string };

describe('private notes through authenticated HTTP and real PostgreSQL/Redis', () => {
  let app: Awaited<ReturnType<typeof createApp>>;
  let db: DatabaseService;
  let config: AuthConfig;
  let sequence = 0;
  beforeAll(async () => {
    const administrator = new Client({ connectionString: runtime.databaseUrl, connectionTimeoutMillis: 3000 });
    administrator.on('error', () => undefined);
    const password = randomBytes(32).toString('base64');
    try {
      await administrator.connect();
      await configureRuntimeRole(administrator, new URL(runtime.databaseUrl).pathname.slice(1), password);
    } finally { await administrator.end(); }
    const appUrl = new URL(runtime.databaseUrl);
    appUrl.username = 'unsaid_app'; appUrl.password = password;
    const previous = process.env.DATABASE_URL;
    try {
      process.env.DATABASE_URL = appUrl.toString(); app = await createApp();
      // Own one loopback listener for the suite. Supertest otherwise closes its
      // per-request listener while preconstructed requests still refer to it.
      await app.listen(0, '127.0.0.1');
    }
    finally { if (previous === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = previous; }
    // Only fixtures use the administrator; every HTTP/service path is executed
    // with the restricted role, including the new tables and trigger.
    db = new DatabaseService({ values: runtime }); config = app.get(AuthConfig);
    expect(await app.get(DatabaseService).client.$queryRaw`SELECT current_user AS role`).toEqual([{ role: 'unsaid_app' }]);
    for (let i = 0; i < 60; i++) {
      if ((await request(app.getHttpServer()).get('/health/ready')).status === 200) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw Error('Isolated services unavailable');
  });
  afterAll(async () => { if (app) await app.close(); if (db) await db.onApplicationShutdown(); });

  // Fixtures create real sessions; HTTP always executes AuthGuard and database
  // permissions. No application route or production authentication is replaced.
  async function account(): Promise<Account> {
    const user = await db.client.user.create({ data: { email: `${randomUUID()}@example.test` } });
    return newSession(user.id);
  }
  async function newSession(userId: string): Promise<Account> {
    const token = config.crypto.token();
    const session = await db.client.session.create({ data: { userId, expiresAt: new Date(Date.now() + 86_400_000),
      accessTokens: { create: { digest: config.crypto.tokenHash(token), expiresAt: new Date(Date.now() + 3_600_000) } } } });
    sequence += 1;
    return { userId, sessionId: session.id, token, origin: `198.18.${Math.floor(sequence / 250)}.${sequence % 250 + 1}` };
  }
  async function pair(names = 2, first?: Account) {
    const a = first ?? await account(); const b = await account();
    const couple = await transaction(db.client, (tx) => tx.couple.create({ data: {
      status: names === 2 ? 'ACTIVE' : 'PENDING_NICKNAMES',
      memberships: { create: [{ userId: a.userId }, { userId: b.userId }] },
      nicknames: { create: [
        ...(names >= 1 ? [{ authorUserId: a.userId, targetUserId: b.userId, value: 'Soleil' }] : []),
        ...(names >= 2 ? [{ authorUserId: b.userId, targetUserId: a.userId, value: 'Doudou' }] : []),
      ] },
    } }));
    return { a, b, coupleId: couple.id, path: `/v1/couples/${couple.id}/notes` };
  }
  function http(actor: Account, method: 'get' | 'post' | 'put', path: string, body?: object, key: string = randomUUID()) {
    const call = request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${actor.token}`)
      .set('X-Forwarded-For', actor.origin).set('Idempotency-Key', key);
    return body === undefined ? call : call.send(body);
  }
  async function snapshot(coupleId: string) {
    return { couple: await db.client.couple.findUnique({ where: { id: coupleId }, select: { notesVersion: true } }),
      notes: await db.client.note.findMany({ where: { coupleId }, orderBy: { id: 'asc' } }),
      requests: await db.client.noteShareRequest.findMany({ where: { coupleId }, orderBy: { noteId: 'asc' } }) };
  }
  async function end(coupleId: string) {
    await transaction(db.client, async (tx) => {
      await tx.couple.update({ where: { id: coupleId }, data: { status: 'ENDED', endedAt: new Date() } });
      await tx.membership.updateMany({ where: { coupleId }, data: { endedAt: new Date() } });
    });
  }

  it('persists one private note and a content-free partner card, including direct-ID refusal', async () => {
    const { a, b, coupleId, path } = await pair();
    const content = '  PRIVATE_SENTINEL_é 👨‍👩‍👧‍👦\n\nTexte exact  ';
    expect((await http(a, 'get', path).expect(200)).body.items).toEqual([]);
    const operationId = randomUUID();
    const deposited = await http(a, 'post', path, { content }, operationId).expect(201);
    expect(authorNoteResponseSchema.parse(deposited.body)).toMatchObject({ coupleId, version: 1, note: { ownership: 'AUTHOR', content,
      excerpt: 'PRIVATE_SENTINEL_é 👨‍👩‍👧‍👦 Texte exact', operationId, version: 1, shareRequest: null } });
    expect(deposited.headers['cache-control']).toBe('no-store');
    const own = await http(a, 'get', `${path}/${deposited.body.note.id}`).expect(200);
    expect(own.body.note.content).toBe(content);
    expect(own.body.note.operationId).toBe(operationId);
    expect((await http(a, 'get', path).expect(200)).body.items[0].operationId).toBe(operationId);
    const received = await http(b, 'get', path).expect(200);
    expect(notesPageSchema.parse(received.body).items).toHaveLength(1);
    expect(received.body.items[0]).toMatchObject({ ownership: 'PARTNER', visibility: 'PRIVATE', shareRequest: null });
    expect(JSON.stringify(received.body)).not.toContain('PRIVATE_SENTINEL');
    expect(received.body.items[0]).not.toHaveProperty('content');
    expect(received.body.items[0]).not.toHaveProperty('excerpt');
    expect(received.body.items[0]).not.toHaveProperty('operationId');
    expect((await http(b, 'get', `${path}/${deposited.body.note.id}`).expect(404)).body.error.code).toBe('NOTE_UNAVAILABLE');
    expect(await db.client.note.count({ where: { coupleId } })).toBe(1);
  });

  it.each([0, 1])('rejects every note route while only %i cross nicknames exist', async (names) => {
    const { a, path, coupleId } = await pair(names); const id = randomUUID();
    for (const operation of [http(a, 'get', path), http(a, 'post', path, { content: 'Privé' }), http(a, 'get', `${path}/${id}`),
      http(a, 'put', `${path}/${id}`, { content: 'Privé', expectedVersion: 1 }), http(a, 'post', `${path}/${id}/share-request`, {})]) {
      expect((await operation.expect(403)).body.error.code).toBe('COUPLE_NOT_READY');
    }
    expect(await db.client.note.count({ where: { coupleId } })).toBe(0);
  });

  it('rejects no-session, unlinked and unrelated users without leaking private text', async () => {
    const { a, path } = await pair(); const other = await account(); const foreign = await pair();
    const note = (await http(a, 'post', path, { content: 'PRIVATE_SENTINEL_FOREIGN' }).expect(201)).body.note;
    await request(app.getHttpServer()).get(path).expect(401);
    for (const actor of [other, foreign.a]) {
      for (const operation of [http(actor, 'get', path), http(actor, 'get', `${path}/${note.id}`), http(actor, 'post', path, { content: 'attempt' }),
        http(actor, 'put', `${path}/${note.id}`, { content: 'attempt', expectedVersion: 1 }), http(actor, 'post', `${path}/${note.id}/share-request`, {})]) {
        const response = await operation.expect(403);
        expect(response.body.error.code).toBe('COUPLE_ACCESS_REVOKED');
        expect(JSON.stringify(response.body)).not.toContain('PRIVATE_SENTINEL');
      }
    }
    expect((await http(foreign.a, 'get', `${foreign.path}/${note.id}`).expect(404)).body.error.code).toBe('NOTE_UNAVAILABLE');
  });

  it('rejects invalid text, forged ownership and invalid pagination without persisting a draft', async () => {
    const { a, path, coupleId } = await pair();
    for (const body of [{ content: '' }, { content: ' \n\t ' }, { content: 'bad\0text' }, { content: 'x'.repeat(10_001) },
      { content: 'SECRET_INVALID_MARKER', authorUserId: randomUUID() }]) {
      const response = await http(a, 'post', path, body).expect(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(JSON.stringify(response.body)).not.toContain('SECRET_INVALID_MARKER');
    }
    await http(a, 'get', `${path}?limit=51`).expect(400);
    await http(a, 'get', `${path}?cursor=invalid`).expect(400);
    await http(a, 'post', path, { content: 'Valid' }, 'invalid-key').expect(400);
    expect(await snapshot(coupleId)).toEqual({ couple: { notesVersion: 0 }, notes: [], requests: [] });
    expect(await db.client.noteCreationReceipt.count({ where: { authorUserId: a.userId } })).toBe(0);
  });

  it('deduplicates concurrent deposits and replays current content rather than a stale snapshot', async () => {
    const { a, path, coupleId } = await pair(); const key = randomUUID();
    const results = await Promise.all(Array.from({ length: 3 }, () => http(a, 'post', path, { content: 'Initial' }, key).expect(201)));
    const id = results[0]!.body.note.id;
    expect(new Set(results.map((result) => result.body.note.id)).size).toBe(1);
    expect(await db.client.note.count({ where: { coupleId } })).toBe(1);
    expect(await db.client.noteCreationReceipt.count({ where: { authorUserId: a.userId } })).toBe(1);
    await http(a, 'put', `${path}/${id}`, { content: 'Current', expectedVersion: 1 }).expect(200);
    const replay = await http(a, 'post', path, { content: 'Initial' }, key).expect(201);
    expect(replay.body).toMatchObject({ version: 2, note: { id, operationId: key, content: 'Current', version: 2 } });
    expect((await http(a, 'post', path, { content: 'Different' }, key).expect(409)).body.error.code).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('retains a content-free deposit receipt after cache expiry and refuses recreation after purge', async () => {
    const { a, path, coupleId } = await pair(); const key = randomUUID();
    const created = await http(a, 'post', path, { content: 'PRIVATE_SENTINEL_RECEIPT' }, key).expect(201);
    const cache = { scope: `note-create:${a.userId}`, key };
    await db.client.idempotencyRecord.update({ where: { scope_key: cache }, data: { expiresAt: new Date(0) } });
    const accepted = await snapshot(coupleId);
    // The durable outbox must not wait for a worker to delete an expired cache.
    expect((await http(a, 'post', path, { content: 'PRIVATE_SENTINEL_RECEIPT' }, key).expect(201)).body.note)
      .toMatchObject({ id: created.body.note.id, operationId: key });
    expect((await http(a, 'post', path, { content: 'Different before cache cleanup' }, key).expect(409)).body.error.code).toBe('IDEMPOTENCY_CONFLICT');
    expect(await snapshot(coupleId)).toEqual(accepted);
    await db.client.idempotencyRecord.deleteMany({ where: { ...cache, expiresAt: { lt: new Date() } } });
    expect((await http(a, 'post', path, { content: 'Different after cache cleanup' }, key).expect(409)).body.error.code).toBe('IDEMPOTENCY_CONFLICT');
    expect(await db.client.idempotencyRecord.count({ where: cache })).toBe(0);
    expect((await http(a, 'post', path, { content: 'PRIVATE_SENTINEL_RECEIPT' }, key).expect(201)).body.note.id).toBe(created.body.note.id);
    expect(await db.client.note.count({ where: { coupleId } })).toBe(1);
    const receipt = await db.client.noteCreationReceipt.findUniqueOrThrow({ where: { authorUserId_key: { authorUserId: a.userId, key } } });
    expect(JSON.stringify(receipt)).not.toContain('PRIVATE_SENTINEL');
    await db.client.note.delete({ where: { id: created.body.note.id } });
    await db.client.idempotencyRecord.deleteMany({ where: cache });
    const before = await snapshot(coupleId);
    expect((await http(a, 'post', path, { content: 'PRIVATE_SENTINEL_RECEIPT' }, key).expect(404)).body.error.code).toBe('NOTE_UNAVAILABLE');
    expect(await snapshot(coupleId)).toEqual(before);
    expect(await db.client.idempotencyRecord.count({ where: cache })).toBe(0);
  });

  it('refuses a purged note even while its expired response cache remains present', async () => {
    const { a, path, coupleId } = await pair(); const operationId = randomUUID();
    const content = 'Purged after a lost acknowledgement';
    const created = await http(a, 'post', path, { content }, operationId).expect(201);
    await db.client.idempotencyRecord.update({ where: { scope_key: { scope: `note-create:${a.userId}`, key: operationId } }, data: { expiresAt: new Date(0) } });
    await db.client.note.delete({ where: { id: created.body.note.id } });
    const before = await snapshot(coupleId);
    expect((await http(a, 'post', path, { content }, operationId).expect(404)).body.error.code).toBe('NOTE_UNAVAILABLE');
    expect(await snapshot(coupleId)).toEqual(before);
    expect(await db.client.noteCreationReceipt.count({ where: { authorUserId: a.userId, key: operationId } })).toBe(1);
  });

  it('scopes an operation identity to its authenticated author without leaking the other account receipt', async () => {
    const { a, b, path, coupleId } = await pair(); const operationId = randomUUID();
    const first = await http(a, 'post', path, { content: 'PRIVATE_SENTINEL_ACCOUNT_A' }, operationId).expect(201);
    const second = await http(b, 'post', path, { content: 'PRIVATE_SENTINEL_ACCOUNT_B' }, operationId).expect(201);
    expect(second.body.note.id).not.toBe(first.body.note.id);
    expect(second.body.note.operationId).toBe(operationId);
    const seenByB = (await http(b, 'get', path).expect(200)).body;
    expect(JSON.stringify(seenByB)).not.toContain('PRIVATE_SENTINEL_ACCOUNT_A');
    const partner = seenByB.items.find((note: { id: string }) => note.id === first.body.note.id);
    expect(partner.ownership).toBe('PARTNER'); expect(partner).not.toHaveProperty('operationId');
    expect((await http(a, 'post', path, { content: 'PRIVATE_SENTINEL_ACCOUNT_A' }, operationId).expect(201)).body.note.id).toBe(first.body.note.id);
    expect(await db.client.note.count({ where: { coupleId } })).toBe(2);
    expect(await db.client.noteCreationReceipt.count({ where: { authorUserId: { in: [a.userId, b.userId] }, key: operationId } })).toBe(2);
    expect((await snapshot(coupleId)).couple?.notesVersion).toBe(2);
  });

  it('serializes edits with one winner and preserves canonical idempotent replays', async () => {
    const { a, b, path, coupleId } = await pair();
    const note = (await http(a, 'post', path, { content: 'Initial' }).expect(201)).body.note;
    const candidates = [{ key: randomUUID(), content: 'First' }, { key: randomUUID(), content: 'Second' }];
    const results = await Promise.all(candidates.map((value) => http(a, 'put', `${path}/${note.id}`, { content: value.content, expectedVersion: 1 }, value.key)));
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    const winner = candidates[results.findIndex((result) => result.status === 200)]!;
    expect(results.find((result) => result.status === 409)?.body.error.code).toBe('NOTE_VERSION_CONFLICT');
    const replay = await http(a, 'put', `${path}/${note.id}`, { content: winner.content, expectedVersion: 1 }, winner.key).expect(200);
    expect(replay.body).toMatchObject({ version: 2, note: { version: 2, content: winner.content } });
    const before = await snapshot(coupleId);
    expect((await http(b, 'put', `${path}/${note.id}`, { content: 'Unauthorized', expectedVersion: 2 }).expect(403)).body.error.code).toBe('NOTE_ACTION_FORBIDDEN');
    expect((await http(a, 'put', `${path}/${note.id}`, { content: 'Changed body', expectedVersion: 1 }, winner.key).expect(409)).body.error.code).toBe('IDEMPOTENCY_CONFLICT');
    expect(await snapshot(coupleId)).toEqual(before);
  });

  it('creates a single partner share request without revealing or changing the note', async () => {
    const { a, b, path, coupleId } = await pair();
    const note = (await http(a, 'post', path, { content: 'PRIVATE_SENTINEL_REQUEST' }).expect(201)).body.note;
    const key = randomUUID();
    const results = await Promise.all([key, key, randomUUID()].map((intent) => http(b, 'post', `${path}/${note.id}/share-request`, {}, intent).expect(201)));
    for (const result of results) {
      expect(noteCardResponseSchema.parse(result.body)).toMatchObject({ version: 2, note: { ownership: 'PARTNER', version: 1, shareRequest: { status: 'PENDING' } } });
      expect(result.body.note.updatedAt).toBe(note.updatedAt);
      expect(JSON.stringify(result.body)).not.toContain('PRIVATE_SENTINEL');
    }
    expect(new Set(results.map((result) => result.body.note.shareRequest.requestedAt)).size).toBe(1);
    expect(await db.client.noteShareRequest.count({ where: { coupleId } })).toBe(1);
    const before = await snapshot(coupleId);
    expect((await http(a, 'post', `${path}/${note.id}/share-request`, {}).expect(403)).body.error.code).toBe('NOTE_ACTION_FORBIDDEN');
    await http(b, 'get', `${path}/${note.id}`).expect(404);
    expect(await snapshot(coupleId)).toEqual(before);
    expect((await http(a, 'get', path).expect(200)).body.items[0]).toMatchObject({ ownership: 'AUTHOR', excerpt: note.content, shareRequest: { status: 'PENDING' } });
  });

  it('preserves both a concurrent edit and share request without a second deposit signal', async () => {
    const { a, b, path, coupleId } = await pair();
    const note = (await http(a, 'post', path, { content: 'Initial' }).expect(201)).body.note;
    await Promise.all([http(a, 'put', `${path}/${note.id}`, { content: 'Edited', expectedVersion: 1 }).expect(200),
      http(b, 'post', `${path}/${note.id}/share-request`, {}).expect(201)]);
    const own = await http(a, 'get', `${path}/${note.id}`).expect(200);
    expect(own.body).toMatchObject({ version: 3, note: { content: 'Edited', version: 2, createdAt: note.createdAt, shareRequest: { status: 'PENDING' } } });
    expect((await http(b, 'post', `${path}/${note.id}/share-request`, {}).expect(201)).body.version).toBe(3);
    expect(await db.client.note.count({ where: { coupleId } })).toBe(1);
  });

  it('paginates equal timestamps without duplicates and never accepts another couple cursor', async () => {
    const { a, b, path, coupleId } = await pair(); const foreign = await pair();
    const notes = [];
    for (let i = 0; i < 5; i++) notes.push((await http(i % 2 ? a : b, 'post', path, { content: `Private ${i}` }).expect(201)).body.note.id as string);
    await db.client.note.updateMany({ where: { coupleId }, data: { createdAt: new Date('2026-01-01T00:00:00Z') } });
    const first = notesPageSchema.parse((await http(a, 'get', `${path}?limit=2`).expect(200)).body);
    const newest = (await http(b, 'post', path, { content: 'New since first page' }).expect(201)).body.note.id;
    const second = notesPageSchema.parse((await http(a, 'get', `${path}?limit=2&cursor=${first.nextCursor}`).expect(200)).body);
    const third = notesPageSchema.parse((await http(a, 'get', `${path}?limit=2&cursor=${second.nextCursor}`).expect(200)).body);
    expect([...first.items, ...second.items, ...third.items].map((note) => note.id)).toEqual(notes.sort().reverse());
    expect(third.nextCursor).toBeNull();
    expect(second.version).toBe(first.version + 1);
    expect((await http(a, 'get', path).expect(200)).body.items[0].id).toBe(newest);
    const external = (await http(foreign.a, 'post', foreign.path, { content: 'Foreign' }).expect(201)).body.note.id;
    expect((await http(a, 'get', `${path}?cursor=${external}`).expect(404)).body.error.code).toBe('NOTE_UNAVAILABLE');
  });

  it.each(['revoked', 'expired'] as const)('rechecks a %s session inside services before returning a durable receipt', async (state) => {
    const { a, path, coupleId } = await pair(); const key = randomUUID();
    const note = (await http(a, 'post', path, { content: 'Private' }, key).expect(201)).body.note;
    await db.client.session.update({ where: { id: a.sessionId }, data: state === 'revoked' ? { revokedAt: new Date() } : { expiresAt: new Date(0) } });
    await http(a, 'post', path, { content: 'Private' }, key).expect(401);
    await http(a, 'get', `${path}/${note.id}`).expect(401);
    await expect(app.get(NotesService).read(a, coupleId, note.id)).rejects.toMatchObject({ code: 'SESSION_REVOKED' });
    await expect(app.get(NotesService).create(a, coupleId, { content: 'Private' }, key)).rejects.toMatchObject({ code: 'SESSION_REVOKED' });
    expect(await db.client.note.count({ where: { coupleId } })).toBe(1);
  });

  it('recovers a lost acknowledgement after same-account reauthentication without another note or partner signal', async () => {
    const { a, b, path, coupleId } = await pair(); const operationId = randomUUID();
    const content = 'PRIVATE_SENTINEL_OFFLINE_OPERATION';
    // Discard the first response, as if transport failed after the commit.
    await http(a, 'post', path, { content }, operationId).expect(201);
    const accepted = await snapshot(coupleId);
    const polled = (await http(a, 'get', path).expect(200)).body.items[0];
    expect(polled.operationId).toBe(operationId); // Poll may arrive before ack.
    await db.client.idempotencyRecord.update({ where: { scope_key: { scope: `note-create:${a.userId}`, key: operationId } }, data: { expiresAt: new Date(0) } });
    await db.client.session.update({ where: { id: a.sessionId }, data: { revokedAt: new Date() } });
    await http(a, 'post', path, { content }, operationId).expect(401);
    const resumed = await newSession(a.userId);
    const retries = await Promise.all(Array.from({ length: 3 }, () => http(resumed, 'post', path, { content }, operationId).expect(201)));
    for (const retry of retries) expect(retry.body).toMatchObject({ version: 1, note: { id: polled.id, operationId, content } });
    const partner = (await http(b, 'get', path).expect(200)).body;
    expect(partner.version).toBe(1); expect(partner.items).toHaveLength(1);
    expect(partner.items[0]).not.toHaveProperty('operationId');
    expect(JSON.stringify(partner)).not.toContain('PRIVATE_SENTINEL');
    expect(await snapshot(coupleId)).toEqual(accepted);
    expect(await db.client.noteCreationReceipt.count({ where: { authorUserId: a.userId } })).toBe(1);
  });

  it('refuses a never-accepted queued deposit after separation, including with a new same-account session', async () => {
    const { a, coupleId, path } = await pair(); const operationId = randomUUID();
    await end(coupleId);
    const resumed = await newSession(a.userId);
    const next = await pair(2, resumed);
    const before = await snapshot(coupleId); const newBefore = await snapshot(next.coupleId);
    expect((await http(resumed, 'post', path, { content: 'Queued before separation' }, operationId).expect(403)).body.error.code).toBe('COUPLE_ACCESS_REVOKED');
    expect(await snapshot(coupleId)).toEqual(before);
    expect(await snapshot(next.coupleId)).toEqual(newBefore);
    expect(await db.client.noteCreationReceipt.count({ where: { authorUserId: a.userId, key: operationId } })).toBe(0);
  });

  it('revokes old-space reads and mutation replays after separation and isolates the next couple', async () => {
    const { a, b, path, coupleId } = await pair(); const createKey = randomUUID(); const editKey = randomUUID(); const requestKey = randomUUID();
    const note = (await http(a, 'post', path, { content: 'Original' }, createKey).expect(201)).body.note;
    await http(a, 'put', `${path}/${note.id}`, { content: 'Edited', expectedVersion: 1 }, editKey).expect(200);
    await http(b, 'post', `${path}/${note.id}/share-request`, {}, requestKey).expect(201);
    await end(coupleId);
    const before = await snapshot(coupleId);
    for (const operation of [http(a, 'get', path), http(a, 'get', `${path}/${note.id}`), http(a, 'post', path, { content: 'Original' }, createKey),
      http(a, 'put', `${path}/${note.id}`, { content: 'Edited', expectedVersion: 1 }, editKey), http(b, 'post', `${path}/${note.id}/share-request`, {}, requestKey)]) {
      expect((await operation.expect(403)).body.error.code).toBe('COUPLE_ACCESS_REVOKED');
    }
    const next = await pair(2, a);
    expect((await http(a, 'get', next.path).expect(200)).body.items).toEqual([]);
    await http(a, 'get', `${next.path}/${note.id}`).expect(404);
    expect((await http(a, 'post', next.path, { content: 'Original' }, createKey).expect(409)).body.error.code).toBe('IDEMPOTENCY_CONFLICT');
    await db.client.idempotencyRecord.deleteMany({ where: { scope: `note-create:${a.userId}`, key: createKey } });
    expect((await http(a, 'post', next.path, { content: 'Original' }, createKey).expect(409)).body.error.code).toBe('IDEMPOTENCY_CONFLICT');
    expect(await snapshot(coupleId)).toEqual(before);
    expect(await db.client.note.count({ where: { coupleId: next.coupleId } })).toBe(0);
  });

  it.each([
    ['create', 'user', 20], ['create', 'origin', 60], ['update', 'user', 30],
    ['update', 'origin', 90], ['request', 'user', 30], ['request', 'origin', 90],
  ] as const)('limits %s by %s at the HTTP boundary without extra persistence', async (action, dimension, maximum) => {
    const { a, b, path, coupleId } = await pair();
    const note = action === 'create' ? null : (await http(a, 'post', path, { content: 'Initial' }).expect(201)).body.note;
    const actor = action === 'request' ? b : a;
    const redis = app.get(RedisService).client;
    const userKey = `auth-rate:note-${action}-user:${config.crypto.digest('rate', actor.userId)}`;
    const originKey = `auth-rate:note-${action}-origin:${config.crypto.digest('rate', actor.origin)}`;
    await redis.del(userKey, originKey);
    await redis.set(dimension === 'user' ? userKey : originKey, maximum - 1, 'PX', 60_000);
    const keys = [randomUUID(), randomUUID()];
    const send = (index: number) => action === 'create' ? http(actor, 'post', path, { content: `New ${index}` }, keys[index])
      : action === 'update' ? http(actor, 'put', `${path}/${note.id}`, { content: `Edit ${index}`, expectedVersion: 1 + index }, keys[index])
        : http(actor, 'post', `${path}/${note.id}/share-request`, {}, keys[index]);
    try {
      await send(0).expect(action === 'update' ? 200 : 201);
      const before = await snapshot(coupleId);
      const response = await send(1).expect(429);
      expect(response.body.error.code).toBe('RATE_LIMITED');
      expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
      expect(response.body.error.retryAt).toBeDefined();
      expect(await snapshot(coupleId)).toEqual(before);
      expect(await db.client.idempotencyRecord.count({ where: { scope: `note-${action}:${actor.userId}`, key: keys[1] } })).toBe(0);
    } finally { await redis.del(userKey, originKey); }
  });
});
