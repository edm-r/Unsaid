import { randomBytes, randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';
import { createApp } from '../src/create-app.js';
import { runtimeConfig } from '../src/config/runtime-config.js';
import { DatabaseService } from '../src/database/database.service.js';
import { AuthConfig } from '../src/auth/auth-config.js';
import { configureRuntimeRole } from '../src/operations/configure-runtime-role.js';
import { transaction } from '../src/database/transactions.js';

export type TestAccount = { userId: string; sessionId: string; token: string; origin: string };
export async function chatFixture() {
  const runtime = runtimeConfig();
  if (process.env.NODE_ENV !== 'test' || process.env.ALLOW_SERVER_INTEGRATION_TESTS !== '1'
    || !/^\/unsaid_test_[a-z0-9_]+$/.test(new URL(runtime.databaseUrl).pathname) || !runtime.queuePrefix.startsWith('unsaid-test-')) {
    throw Error('Chat integration requires isolated AWS services');
  }
  const administrator = new Client({ connectionString: runtime.databaseUrl, connectionTimeoutMillis: 3000 });
  administrator.on('error', () => undefined);
  const password = randomBytes(32).toString('base64');
  try { await administrator.connect(); await configureRuntimeRole(administrator, new URL(runtime.databaseUrl).pathname.slice(1), password); }
  finally { await administrator.end(); }
  const appUrl = new URL(runtime.databaseUrl); appUrl.username = 'unsaid_app'; appUrl.password = password;
  const previous = process.env.DATABASE_URL;
  let app: Awaited<ReturnType<typeof createApp>>;
  try { process.env.DATABASE_URL = appUrl.toString(); app = await createApp(); await app.listen(0, '127.0.0.1'); }
  finally { if (previous === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = previous; }
  const db = new DatabaseService({ values: runtime }); const config = app.get(AuthConfig);
  let sequence = 0;
  async function account(): Promise<TestAccount> {
    const user = await db.client.user.create({ data: { email: `${randomUUID()}@example.test` } });
    const token = config.crypto.token();
    const session = await db.client.session.create({ data: { userId: user.id, expiresAt: new Date(Date.now() + 86400_000),
      accessTokens: { create: { digest: config.crypto.tokenHash(token), expiresAt: new Date(Date.now() + 3600_000) } } } });
    sequence++;
    return { userId: user.id, sessionId: session.id, token, origin: `198.19.${Math.floor(sequence / 250)}.${sequence % 250 + 1}` };
  }
  async function discussion(author: TestAccount, coupleId: string) {
    return transaction(db.client, async (tx) => {
      const time = new Date(Date.now() - 1000);
      const note = await tx.note.create({ data: { coupleId, authorUserId: author.userId, content: 'Synthetic chat origin',
        visibility: 'SHARED', revealAt: time, sharedAt: time, sharingKey: randomUUID(),
        sharingRequestDigest: config.crypto.digest('fixture-note-sharing', randomUUID()) } });
      await tx.noteCreationReceipt.create({ data: { authorUserId: author.userId, noteId: note.id, key: randomUUID(), requestDigest: 'a'.repeat(64) } });
      return tx.discussion.create({ data: { coupleId, noteId: note.id, openedAt: time } });
    });
  }
  async function pair() {
    const a = await account(); const b = await account();
    const couple = await db.client.couple.create({ data: { status: 'ACTIVE',
      memberships: { create: [{ userId: a.userId }, { userId: b.userId }] },
      nicknames: { create: [{ authorUserId: a.userId, targetUserId: b.userId, value: 'Soleil' }, { authorUserId: b.userId, targetUserId: a.userId, value: 'Doudou' }] } } });
    const thread = await discussion(a, couple.id);
    return { a, b, coupleId: couple.id, discussionId: thread.id, noteId: thread.noteId,
      path: `/v1/couples/${couple.id}/discussions/${thread.id}` };
  }
  function http(actor: TestAccount, method: 'get' | 'post' | 'put' | 'head', path: string, body?: object | Buffer, key = randomUUID()) {
    const call = request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${actor.token}`)
      .set('X-Forwarded-For', actor.origin).set('Idempotency-Key', key);
    if (Buffer.isBuffer(body)) return call.set('Content-Type', 'application/octet-stream').send(body);
    return body === undefined ? call : call.send(body);
  }
  return { app, db, config, account, discussion, pair, http, async close() { await app.close(); await db.onApplicationShutdown(); } };
}
