import 'reflect-metadata';
import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { Client } from 'pg';
import { authorNoteResponseSchema, discussionResponseSchema, noteResponseSchema, notesPageSchema, scheduleChoices } from '@unsaid/contracts';
import { createApp } from '../src/create-app.js';
import { runtimeConfig } from '../src/config/runtime-config.js';
import { DatabaseService } from '../src/database/database.service.js';
import { AuthConfig } from '../src/auth/auth-config.js';
import { NoteOutboxService } from '../src/notes/note-outbox.service.js';
import { transaction } from '../src/database/transactions.js';
import { configureRuntimeRole } from '../src/operations/configure-runtime-role.js';

const runtime = runtimeConfig();
if (process.env.ALLOW_SERVER_INTEGRATION_TESTS !== '1' || process.env.NODE_ENV !== 'test'
  || !/^\/unsaid_test_[a-z0-9_]+$/.test(new URL(runtime.databaseUrl).pathname) || !runtime.queuePrefix.startsWith('unsaid-test-')) {
  throw Error('Notes integration requires isolated server test services');
}
type Account = { userId: string; sessionId: string; token: string; origin: string };

describe('immediate and scheduled sharing with authoritative PostgreSQL time', () => {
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

  async function deposit(actor: Account, path: string, content = 'PRIVATE_SHARING_SENTINEL') {
    const key = randomUUID();
    const response = await http(actor, 'post', path, { content }, key).expect(201);
    return { note: response.body.note, key, content };
  }
  async function futureInput(expectedVersion = 1) {
    const rows = await db.client.$queryRaw<{ instant: Date }[]>`SELECT clock_timestamp() + interval '2 minutes' AS instant`;
    const instant = rows[0]!.instant;
    const localDateTime = instant!.toISOString().slice(0, 16);
    return { expectedVersion, localDateTime, timeZone: 'UTC', ...scheduleChoices(localDateTime, 'UTC')[0]! };
  }
  // An isolated database fixture lets the boundary run in seconds rather than
  // requiring a production-only clock override or waiting a full local minute.
  async function dueFixture(pairing: Awaited<ReturnType<typeof pair>>, milliseconds = 600) {
    return transaction(db.client, async (tx) => {
      const rows = await tx.$queryRaw<{ instant: Date }[]>`SELECT clock_timestamp() AS instant`;
      const instant = rows[0]!.instant;
      const due = new Date(instant!.getTime() + milliseconds); const operationId = randomUUID();
      const record = await tx.note.create({ data: { coupleId: pairing.coupleId, authorUserId: pairing.a.userId,
        content: 'DUE_PRIVATE_SENTINEL', visibility: 'SCHEDULED', revealAt: due, scheduledLocalDateTime: due.toISOString().slice(0, 16),
        scheduledTimeZone: 'UTC', scheduledOffsetMinutes: 0, sharingKey: randomUUID(), sharingRequestDigest: '0'.repeat(64),
      } });
      const discussion = await tx.discussion.create({ data: { noteId: record.id, coupleId: pairing.coupleId, openedAt: due } });
      const note = { ...record, discussion };
      await tx.noteCreationReceipt.create({ data: { authorUserId: pairing.a.userId, key: operationId, noteId: note.id, requestDigest: '0'.repeat(64) } });
      const event = await tx.noteOutbox.create({ data: { noteId: note.id, coupleId: pairing.coupleId,
        discussionId: note.discussion!.id, kind: 'REVEAL', dueAt: due } });
      return { note, event, due, operationId };
    });
  }
  async function waitUntil(due: Date) {
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline) {
      const rows = await db.client.$queryRaw<{ due: boolean }[]>`SELECT clock_timestamp() >= ${due}::timestamptz AS due`;
      if (rows[0]?.due) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw Error('Isolated DB deadline not reached');
  }

  it('shares exactly once, resolves the pending request and opens the same discussion for both partners', async () => {
    const { a, b, path, coupleId } = await pair(); const { note, key: depositKey, content } = await deposit(a, path);
    await http(b, 'post', `${path}/${note.id}/share-request`, {}).expect(201);
    const key = randomUUID();
    const shares = await Promise.all(Array.from({ length: 3 }, () => http(a, 'post', `${path}/${note.id}/share`, { expectedVersion: 1 }, key).expect(201)));
    const shared = authorNoteResponseSchema.parse(shares[0]!.body);
    expect(shared.note).toMatchObject({ visibility: 'SHARED', operationId: depositKey, content, shareRequest: null, version: 1 });
    expect(shared.note.discussionId).not.toBeNull();
    expect((await db.client.noteShareRequest.findUniqueOrThrow({ where: { noteId: note.id } })).resolvedAt).not.toBeNull();
    expect(shares.every((response) => response.body.note.discussionId === shared.note.discussionId)).toBe(true);
    expect(await db.client.discussion.count({ where: { coupleId } })).toBe(1);
    expect((await db.client.couple.findUniqueOrThrow({ where: { id: coupleId } })).notesVersion).toBe(3);
    for (const actor of [a, b]) {
      const response = discussionResponseSchema.parse((await http(actor, 'get', `/v1/couples/${coupleId}/discussions/${shared.note.discussionId}`).expect(200)).body);
      expect(response.discussion.note.content).toBe(content);
      expect(response.discussion.note.visibility).toBe('SHARED');
    }
    const partner = noteResponseSchema.parse((await http(b, 'get', `${path}/${note.id}`).expect(200)).body);
    expect(partner.note).toMatchObject({ ownership: 'PARTNER', visibility: 'SHARED', content });
    expect(partner.note).not.toHaveProperty('operationId');
    expect(notesPageSchema.parse((await http(b, 'get', path).expect(200)).body).items[0]).toMatchObject({ excerpt: content });
    expect((await http(a, 'post', path, { content }, depositKey).expect(201)).body.note.visibility).toBe('SHARED');
    const events = await db.client.noteOutbox.findMany({ where: { coupleId } });
    expect(events).toHaveLength(3);
    expect(JSON.stringify(events)).not.toContain(content);
  });

  it('precreates a locked discussion and freezes the date and text immediately on scheduling', async () => {
    const { a, b, path, coupleId } = await pair(); const { note, content } = await deposit(a, path);
    const input = await futureInput(); const key = randomUUID();
    const scheduled = authorNoteResponseSchema.parse((await http(a, 'post', `${path}/${note.id}/schedule`, input, key).expect(201)).body);
    expect(scheduled.note).toMatchObject({ visibility: 'SCHEDULED', revealAt: input.revealAt, content });
    for (const actor of [a, b]) await http(actor, 'get', `/v1/couples/${coupleId}/discussions/${scheduled.note.discussionId}`).expect(404);
    await http(b, 'get', `${path}/${note.id}`).expect(404);
    const hidden = notesPageSchema.parse((await http(b, 'get', path).expect(200)).body).items[0]!;
    expect(hidden).toMatchObject({ visibility: 'SCHEDULED', revealAt: input.revealAt, discussionId: null });
    for (const property of ['content', 'excerpt', 'operationId']) expect(hidden).not.toHaveProperty(property);
    const requestKey = randomUUID();
    const requests = await Promise.all(Array.from({ length: 2 }, () => http(b, 'post', `${path}/${note.id}/share-request`, {}, requestKey).expect(201)));
    expect(requests[0]!.body.note).toMatchObject({ visibility: 'SCHEDULED', revealAt: input.revealAt, shareRequest: { status: 'PENDING' } });
    expect(await db.client.noteShareRequest.count({ where: { noteId: note.id } })).toBe(1);
    const before = await snapshot(coupleId);
    await http(a, 'put', `${path}/${note.id}`, { expectedVersion: 1, content: 'Changed' }).expect(409);
    await http(a, 'post', `${path}/${note.id}/share`, { expectedVersion: 1 }).expect(409);
    await http(a, 'post', `${path}/${note.id}/schedule`, await futureInput()).expect(409);
    expect(await snapshot(coupleId)).toEqual(before);
    const reveal = await db.client.noteOutbox.findFirstOrThrow({ where: { noteId: note.id, kind: 'REVEAL' } });
    expect(await app.get(NoteOutboxService).process(reveal.id)).toBeNull();
    expect((await db.client.noteOutbox.findUniqueOrThrow({ where: { id: reveal.id } })).completedAt).toBeNull();
    // DB constraints also reject accidental non-HTTP attempts to unfreeze.
    await expect(db.client.note.update({ where: { id: note.id }, data: { content: 'Wrong' } })).rejects.toBeDefined();
    await expect(db.client.note.update({ where: { id: note.id }, data: { revealAt: new Date(0) } })).rejects.toBeDefined();
  });

  it('uses DB time to reveal before the worker runs, then materializes once despite repeated deliveries', async () => {
    const pairing = await pair(); const fixture = await dueFixture(pairing, 3000);
    await http(pairing.b, 'get', `${pairing.path}/${fixture.note.id}`).expect(404);
    await http(pairing.b, 'get', `/v1/couples/${pairing.coupleId}/discussions/${fixture.note.discussion!.id}`).expect(404);
    await waitUntil(fixture.due);
    expect((await db.client.note.findUniqueOrThrow({ where: { id: fixture.note.id } })).visibility).toBe('SCHEDULED');
    await http(pairing.b, 'post', `${pairing.path}/${fixture.note.id}/share-request`, {}).expect(409);
    const open = await http(pairing.b, 'get', `${pairing.path}/${fixture.note.id}`).expect(200);
    expect(open.body.note).toMatchObject({ visibility: 'SHARED', content: fixture.note.content, shareRequest: null });
    await http(pairing.b, 'get', `/v1/couples/${pairing.coupleId}/discussions/${fixture.note.discussion!.id}`).expect(200);
    const results = await Promise.all(Array.from({ length: 3 }, () => app.get(NoteOutboxService).process(fixture.event.id)));
    expect(results).toEqual(Array.from({ length: 3 }, () => ({ coupleId: pairing.coupleId, version: 1 })));
    expect((await db.client.note.findUniqueOrThrow({ where: { id: fixture.note.id } })).sharedAt).toEqual(fixture.due);
    expect(await db.client.discussion.count({ where: { noteId: fixture.note.id } })).toBe(1);
    expect((await db.client.noteOutbox.findUniqueOrThrow({ where: { id: fixture.event.id } })).completedAt).toBeNull();
    await app.get(NoteOutboxService).markCompleted(fixture.event.id);
    expect(await app.get(NoteOutboxService).process(fixture.event.id)).toBeNull();
  });

  it('rejects incoherent and past schedules with no discussion or events committed', async () => {
    const { a, path, coupleId } = await pair(); const { note } = await deposit(a, path); const input = await futureInput();
    const before = await snapshot(coupleId);
    const invalid = [
      { ...input, offsetMinutes: 60 }, { ...input, timeZone: 'Not/AZone' },
      { ...input, localDateTime: '2027-03-28T02:30', timeZone: 'Europe/Paris', offsetMinutes: 60, revealAt: '2027-03-28T01:30:00.000Z' },
      { ...input, revealAt: input.revealAt.replace('.000Z', '.001Z') }, { ...input, expectedVersion: 0 },
    ];
    for (const body of invalid) await http(a, 'post', `${path}/${note.id}/schedule`, body).expect(400);
    const past = { expectedVersion: 1, localDateTime: '2001-01-01T12:00', timeZone: 'UTC', offsetMinutes: 0, revealAt: '2001-01-01T12:00:00.000Z' };
    expect((await http(a, 'post', `${path}/${note.id}/schedule`, past).expect(409)).body.error.code).toBe('SCHEDULE_NOT_FUTURE');
    expect(await snapshot(coupleId)).toEqual(before);
    expect(await db.client.discussion.count({ where: { coupleId } })).toBe(0);
    expect(await db.client.noteOutbox.count({ where: { coupleId } })).toBe(1); // Deposit only.
  });

  it('preserves the selected repeated-hour occurrence and rejects a different payload under its durable key', async () => {
    const { a, path, coupleId } = await pair(); const { note } = await deposit(a, path);
    const input = { expectedVersion: 1, localDateTime: '2030-10-27T02:30', timeZone: 'Europe/Paris',
      ...scheduleChoices('2030-10-27T02:30', 'Europe/Paris')[1]! }; const key = randomUUID();
    const first = await http(a, 'post', `${path}/${note.id}/schedule`, input, key).expect(201);
    expect(first.body.note.revealAt).toBe(input.revealAt);
    await db.client.idempotencyRecord.update({ where: { scope_key: { scope: `note-sharing:${a.userId}`, key } }, data: { expiresAt: new Date(0), responseEnvelope: '' } });
    const second = await http(a, 'post', `${path}/${note.id}/schedule`, input, key).expect(201);
    expect(second.body.note).toEqual(first.body.note);
    expect((await http(a, 'post', `${path}/${note.id}/schedule`, { ...input, ...scheduleChoices(input.localDateTime, input.timeZone)[0]! }, key).expect(409)).body.error.code).toBe('IDEMPOTENCY_CONFLICT');
    expect((await http(a, 'post', `${path}/${note.id}/share`, { expectedVersion: 1 }, key).expect(409)).body.error.code).toBe('IDEMPOTENCY_CONFLICT');
    expect(await db.client.discussion.count({ where: { coupleId } })).toBe(1);
  });

  it('serializes concurrent edit/share and simultaneous share/schedule without altering an accepted promise', async () => {
    const { a, path, coupleId } = await pair(); const { note } = await deposit(a, path);
    const competing = await Promise.all([
      http(a, 'put', `${path}/${note.id}`, { content: 'Concurrent edition', expectedVersion: 1 }),
      http(a, 'post', `${path}/${note.id}/share`, { expectedVersion: 1 }),
    ]);
    expect(competing.map((response) => response.status).sort()).toEqual([competing[0]!.status === 200 ? 200 : 201, 409]);
    const actual = await db.client.note.findUniqueOrThrow({ where: { id: note.id } });
    if (actual.visibility === 'PRIVATE') {
      expect(actual.version).toBe(2);
      expect(competing[1]!.body.error.code).toBe('NOTE_VERSION_CONFLICT');
    } else { expect(actual.content).toBe('PRIVATE_SHARING_SENTINEL'); expect(actual.version).toBe(1); }
    const second = await deposit(a, path); const schedule = await futureInput();
    const results = await Promise.all([
      http(a, 'post', `${path}/${second.note.id}/share`, { expectedVersion: 1 }),
      http(a, 'post', `${path}/${second.note.id}/schedule`, schedule),
    ]);
    expect(results.map((response) => response.status).sort()).toEqual([201, 409]);
    expect(await db.client.discussion.count({ where: { noteId: second.note.id, coupleId } })).toBe(1);
  });

  it('enforces author, session, active-couple and target identity for both share mutations and discussion reads', async () => {
    const { a, b, path, coupleId } = await pair(); const other = await account(); const { note } = await deposit(a, path);
    for (const suffix of ['share', 'schedule']) {
      const body = suffix === 'share' ? { expectedVersion: 1 } : await futureInput();
      expect((await http(b, 'post', `${path}/${note.id}/${suffix}`, body).expect(403)).body.error.code).toBe('NOTE_ACTION_FORBIDDEN');
      await http(other, 'post', `${path}/${note.id}/${suffix}`, body).expect(403);
      await http(a, 'post', `${path}/${randomUUID()}/${suffix}`, body).expect(404);
    }
    const shared = await http(a, 'post', `${path}/${note.id}/share`, { expectedVersion: 1 }).expect(201);
    const discussionPath = `/v1/couples/${coupleId}/discussions/${shared.body.note.discussionId}`;
    await http(other, 'get', discussionPath).expect(403);
    await db.client.session.update({ where: { id: a.sessionId }, data: { revokedAt: new Date() } });
    await http(a, 'get', discussionPath).expect(401);
    await end(coupleId);
    await http(b, 'get', discussionPath).expect(403);
    await http(b, 'get', `${path}/${note.id}`).expect(403);
  });

  it('neutralizes old events after separation or deletion instead of recreating a note/discussion', async () => {
    const pairing = await pair(); const fixture = await dueFixture(pairing, -1000);
    await end(pairing.coupleId);
    expect(await app.get(NoteOutboxService).process(fixture.event.id)).toBeNull();
    expect((await db.client.note.findUniqueOrThrow({ where: { id: fixture.note.id } })).visibility).toBe('SCHEDULED');
    expect((await db.client.noteOutbox.findUniqueOrThrow({ where: { id: fixture.event.id } })).completedAt).not.toBeNull();
    const other = await pair(); const deleted = await dueFixture(other, -1000);
    await db.client.discussion.delete({ where: { id: deleted.note.discussion!.id } });
    expect(await app.get(NoteOutboxService).process(deleted.event.id)).toBeNull();
    expect(await db.client.discussion.count({ where: { noteId: deleted.note.id } })).toBe(0);
    for (const actor of [other.a, other.b]) {
      await http(actor, 'get', `${other.path}/${deleted.note.id}`).expect(404);
      expect((await http(actor, 'get', other.path).expect(200)).body.items).toEqual([]);
    }
    const purged = await dueFixture(other, -1000);
    await db.client.note.delete({ where: { id: purged.note.id } });
    expect(await app.get(NoteOutboxService).process(purged.event.id)).toBeNull();
    expect(await db.client.discussion.count({ where: { noteId: purged.note.id } })).toBe(0);
    await http(other.a, 'post', `${other.path}/${purged.note.id}/share`, { expectedVersion: 1 }).expect(404);
  });
});
