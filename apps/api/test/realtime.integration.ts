import 'reflect-metadata';
import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { Client } from 'pg';
import { io, type Socket } from 'socket.io-client';
import { RedisService } from '../src/queue/redis.service.js';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/create-app.js';
import { runtimeConfig } from '../src/config/runtime-config.js';
import { DatabaseService } from '../src/database/database.service.js';
import { AuthConfig } from '../src/auth/auth-config.js';
import { transaction } from '../src/database/transactions.js';
import { configureRuntimeRole } from '../src/operations/configure-runtime-role.js';

const runtime = runtimeConfig();
if (process.env.ALLOW_SERVER_INTEGRATION_TESTS !== '1' || process.env.NODE_ENV !== 'test'
  || !/^\/unsaid_test_[a-z0-9_]+$/.test(new URL(runtime.databaseUrl).pathname) || !runtime.queuePrefix.startsWith('unsaid-test-')) {
  throw Error('Notes integration requires isolated server test services');
}
type Account = { userId: string; sessionId: string; token: string; origin: string };

describe('authenticated Socket.IO invalidations over real Redis and PostgreSQL', () => {
  let app: Awaited<ReturnType<typeof createApp>>;
  let db: DatabaseService;
  let config: AuthConfig;
  let sequence = 0;
  const sockets: Socket[] = [];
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
  afterEach(() => { for (const socket of sockets.splice(0)) socket.disconnect(); });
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
  function connect(auth: unknown) {
    const port = (app.getHttpServer().address() as AddressInfo).port;
    const socket = io(`http://127.0.0.1:${port}`, { path: '/v1/realtime', transports: ['websocket'],
      auth: auth as Record<string, unknown>, autoConnect: false, reconnection: false, timeout: 3000 });
    sockets.push(socket); return socket;
  }
  function next<T>(socket: Socket, event: string): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { socket.off(event, receive); reject(Error('Isolated realtime event unavailable')); }, 5000);
      const receive = (value: T) => { clearTimeout(timer); socket.off(event, receive); resolve(value); };
      socket.once(event, receive);
    });
  }
  async function subscribed(a: Account, coupleId: string) {
    const socket = connect({ accessToken: a.token, coupleId });
    const initial = next<{ coupleId: string; version: number }>(socket, 'notes:changed');
    socket.connect();
    expect(await initial).toEqual({ coupleId, version: 0 });
    return socket;
  }
  async function publish(payload: unknown) {
    const redis = app.get(RedisService).client; const channel = `${runtime.queuePrefix}:notes-changed`;
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      const [, count] = await redis.pubsub('NUMSUB', channel) as [string, number];
      if (Number(count) > 0) { await redis.publish(channel, JSON.stringify(payload)); return; }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw Error('Isolated Redis subscription unavailable');
  }

  it('rejects missing, forged, foreign-couple and extra-field handshake credentials', async () => {
    const { a, coupleId } = await pair(); const outsider = await account();
    for (const auth of [{}, { accessToken: 'invalid', coupleId }, { accessToken: outsider.token, coupleId },
      { accessToken: a.token, coupleId, content: 'PRIVATE_HANDSHAKE_SENTINEL' }]) {
      const socket = connect(auth); const error = next<Error>(socket, 'connect_error');
      socket.connect();
      expect((await error).message).toBe('REALTIME_UNAVAILABLE');
      expect(socket.connected).toBe(false);
      socket.disconnect();
    }
  });

  it('emits only authorized canonical version metadata, and reconnects at the current DB version', async () => {
    const { a, b, coupleId } = await pair();
    const first = await subscribed(a, coupleId); const second = await subscribed(b, coupleId);
    await db.client.couple.update({ where: { id: coupleId }, data: { notesVersion: 4 } });
    const receivedA = next<unknown>(first, 'notes:changed'); const receivedB = next<unknown>(second, 'notes:changed');
    await publish({ coupleId, version: 2 }); // Redis cannot select private content or overwrite the current version.
    expect(await receivedA).toEqual({ coupleId, version: 4 });
    expect(await receivedB).toEqual({ coupleId, version: 4 });
    first.disconnect();
    const reconnected = connect({ accessToken: a.token, coupleId });
    const initial = next<unknown>(reconnected, 'notes:changed'); reconnected.connect();
    expect(await initial).toEqual({ coupleId, version: 4 });
  });

  it('drops malformed or inflated Redis events and never emits to a different couple', async () => {
    const { a, coupleId } = await pair(); const foreign = await pair();
    const socket = await subscribed(a, coupleId); const received: unknown[] = [];
    socket.on('notes:changed', (value) => received.push(value));
    await publish({ coupleId, version: 1 }); // Greater than DB=0 is ignored.
    await publish({ coupleId, version: 0, content: 'PRIVATE_REDIS_SENTINEL' });
    await publish({ coupleId, version: -1 });
    await publish({ coupleId: foreign.coupleId, version: 0 });
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(received).toEqual([]);
    const nextValid = next<unknown>(socket, 'notes:changed');
    await publish({ coupleId, version: 0 });
    expect(await nextValid).toEqual({ coupleId, version: 0 });
  });

  it.each(['session', 'couple'] as const)('disconnects an existing socket after %s revocation without delivering its next event', async (kind) => {
    const { a, coupleId } = await pair(); const socket = await subscribed(a, coupleId);
    if (kind === 'session') await db.client.session.update({ where: { id: a.sessionId }, data: { revokedAt: new Date() } });
    else await transaction(db.client, async (tx) => {
      await tx.couple.update({ where: { id: coupleId }, data: { status: 'ENDED', endedAt: new Date() } });
      await tx.membership.updateMany({ where: { coupleId }, data: { endedAt: new Date() } });
    });
    const received: unknown[] = []; socket.on('notes:changed', (value) => received.push(value));
    const disconnected = next<string>(socket, 'disconnect');
    await publish({ coupleId, version: 0 });
    expect(await disconnected).toBe('io server disconnect');
    expect(received).toEqual([]);
    const replacement = connect({ accessToken: a.token, coupleId });
    const error = next<Error>(replacement, 'connect_error'); replacement.connect();
    expect((await error).message).toBe('REALTIME_UNAVAILABLE');
  });
});
