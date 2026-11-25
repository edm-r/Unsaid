import { EventEmitter } from 'node:events';
import type { Server as HttpServer } from 'node:http';
import type { Socket } from 'socket.io';
import type { AuthService } from '../src/auth/auth.service.js';
import type { RateLimitService } from '../src/auth/rate-limit.service.js';
import type { ConfigService } from '../src/config/config.service.js';
import type { DatabaseService } from '../src/database/database.service.js';
import type { Transaction } from '../src/database/transactions.js';
import type { RedisService } from '../src/queue/redis.service.js';
import { RevocationService } from '../src/auth/revocation.service.js';

// Jest 30.5 exposes this ESM API; @types/jest 30.0 omits its declaration.
const jest = (import.meta as ImportMeta & { jest: typeof globalThis.jest & {
  unstable_mockModule: (name: string, factory: () => unknown) => void;
} }).jest;

type Middleware = (socket: Socket, next: (error?: Error) => void) => void;
class FakeServer extends EventEmitter {
  middleware!: Middleware;
  close = jest.fn((done: () => void) => done());
  use(callback: Middleware) { this.middleware = callback; }
}
let io: FakeServer;
jest.unstable_mockModule('socket.io', () => ({ Server: class { constructor() { io = new FakeServer(); return io; } } }));
const { NotesRealtimeService, notesChangedSchema } = await import('../src/realtime/notes-realtime.service.js');
const coupleId = 'ad41ca72-de1d-4fd2-b285-41dd75dfd92e';
const otherCouple = '281f9501-dd31-4611-9438-0938536cf216';
const userId = '4c607ccb-be63-4882-8f83-c52b447b033a';
const partnerId = '15966ad2-6564-497c-8a52-8f5fbbf290ea';
const sessionId = '91583121-2cef-4dd3-9528-447c69222a0a';
const token = 'a'.repeat(43); // Entirely synthetic, never a real credential.
function fakeSocket(auth: unknown = { accessToken: token, coupleId }) {
  const events = new EventEmitter();
  const conn = Object.assign(new EventEmitter(), { readyState: 'open' });
  const socket = { conn, handshake: { auth }, connected: false,
    on: events.on.bind(events), emit: jest.fn(),
    disconnect: jest.fn(() => { socket.connected = false; events.emit('disconnect'); }),
  };
  return { socket, cast: socket as unknown as Socket, close: () => { conn.readyState = 'closed'; conn.emit('close'); } };
}
const settle = async () => { for (let index = 0; index < 12; index++) await Promise.resolve(); };
function fixture() {
  const auth = { authenticate: jest.fn(async () => ({ userId, sessionId })) };
  const rate = { check: jest.fn(async () => undefined) };
  const session = { userId, revokedAt: null as Date | null, expiresAt: new Date('2099-01-01') };
  const couple = { id: coupleId, status: 'ACTIVE', endedAt: null as Date | null, notesVersion: 4,
    memberships: [{ userId, endedAt: null }, { userId: partnerId, endedAt: null }],
    nicknames: [{ authorUserId: userId, targetUserId: partnerId }, { authorUserId: partnerId, targetUserId: userId }] };
  const tx = { $queryRaw: jest.fn(async (query: TemplateStringsArray) => query.join('').includes('clock_timestamp') ? [{ now: new Date('2026-11-02') }] : []),
    coupleSeparation: { findUnique: jest.fn(async (): Promise<{ memberAId: string; memberBId: string } | null> => null) },
    session: { findUnique: jest.fn(async () => session) }, couple: { findUnique: jest.fn(async () => couple) } };
  const database = { client: { $transaction: async <T>(run: (value: Transaction) => Promise<T>) => run(tx as unknown as Transaction) } };
  const subscriber = Object.assign(new EventEmitter(), { connect: jest.fn(async () => undefined), subscribe: jest.fn(async () => undefined), disconnect: jest.fn() });
  const service = new NotesRealtimeService(auth as unknown as AuthService, rate as unknown as RateLimitService, database as unknown as DatabaseService,
    { client: { duplicate: () => subscriber } } as unknown as RedisService, { values: { queuePrefix: 'unit' } } as ConfigService, new RevocationService());
  service.attach({} as HttpServer);
  const size = () => (service as unknown as { subscriptions: Map<Socket, unknown> }).subscriptions.size;
  const authorize = (socket: ReturnType<typeof fakeSocket>) => new Promise<Error | undefined>((resolve) => io.middleware(socket.cast, resolve));
  const connect = async (socket: ReturnType<typeof fakeSocket>) => { expect(await authorize(socket)).toBeUndefined(); socket.socket.connected = true; io.emit('connection', socket.cast); await settle(); };
  return { service, auth, rate, session, couple, tx, subscriber, size, authorize, connect };
}
let f: ReturnType<typeof fixture>;
beforeEach(() => { jest.useFakeTimers(); f = fixture(); });
afterEach(async () => { await f.service.beforeApplicationShutdown(); jest.useRealTimers(); });

test('strict handshake and publication payloads reject private fields without retaining credentials', async () => {
  for (const value of [{ accessToken: token, coupleId, content: 'PRIVATE_SENTINEL' }, { accessToken: 'invalid', coupleId }]) {
    const socket = fakeSocket(value);
    expect((await f.authorize(socket))?.message).toBe('REALTIME_UNAVAILABLE');
    expect(socket.socket.handshake.auth).toEqual({}); expect(f.size()).toBe(0);
  }
  expect(f.auth.authenticate).not.toHaveBeenCalled();
  expect(notesChangedSchema.safeParse({ coupleId, version: 1, content: 'PRIVATE_SENTINEL' }).success).toBe(false);
  expect(notesChangedSchema.safeParse({ coupleId, version: 1, accessToken: token }).success).toBe(false);
});
test('closing the transport during DB authorization leaves no subscription or late acceptance', async () => {
  let release!: (value: typeof f.couple) => void;
  f.tx.couple.findUnique.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
  const socket = fakeSocket(); const accepted = f.authorize(socket); await settle();
  socket.close(); release(f.couple);
  expect((await accepted)?.message).toBe('REALTIME_UNAVAILABLE');
  expect(f.size()).toBe(0); expect(socket.socket.emit).not.toHaveBeenCalled();
});
test('socket emits only its authorized couple/version, rechecking current DB authority on every event', async () => {
  const socket = fakeSocket(); await f.connect(socket);
  expect(socket.socket.emit).toHaveBeenLastCalledWith('notes:changed', { coupleId, version: 4 });
  socket.socket.emit.mockClear();
  for (const value of [{ coupleId: otherCouple, version: 5 }, { coupleId, version: 4, content: 'PRIVATE_SENTINEL' }, { coupleId, version: 999 }]) {
    f.subscriber.emit('message', 'unit:notes-changed', JSON.stringify(value)); await settle();
  }
  expect(socket.socket.emit).not.toHaveBeenCalled();
  f.couple.notesVersion = 5;
  f.subscriber.emit('message', 'unit:notes-changed', JSON.stringify({ coupleId, version: 4 })); await settle();
  expect(socket.socket.emit).toHaveBeenLastCalledWith('notes:changed', { coupleId, version: 5 });
  expect(f.tx.$queryRaw.mock.calls.some(([query]) => query.join('').includes('FOR SHARE'))).toBe(true);
});
test.each(['session', 'couple'] as const)('revoked %s closes and removes an existing subscription without emitting', async (kind) => {
  const socket = fakeSocket(); await f.connect(socket); socket.socket.emit.mockClear();
  if (kind === 'session') f.session.revokedAt = new Date(); else f.couple.endedAt = new Date();
  f.subscriber.emit('message', 'unit:notes-changed', JSON.stringify({ coupleId, version: 4 })); await settle();
  expect(socket.socket.disconnect).toHaveBeenCalledWith(true);
  expect(socket.socket.emit).not.toHaveBeenCalled(); expect(f.size()).toBe(0);
});
test('idle revalidation expires credentials and removes disconnected entries', async () => {
  const expired = fakeSocket(); await f.connect(expired);
  f.auth.authenticate.mockRejectedValueOnce(new Error('AUTH_REJECTED'));
  await jest.advanceTimersByTimeAsync(30_000);
  expect(expired.socket.disconnect).toHaveBeenCalledWith(true); expect(f.size()).toBe(0);
  const disconnected = fakeSocket(); await f.connect(disconnected); disconnected.socket.connected = false;
  await jest.advanceTimersByTimeAsync(30_000); expect(f.size()).toBe(0);
});
test('an authenticated former-member END hint closes only the old room and never sends invitation data', async () => {
  const socket = fakeSocket(); await f.connect(socket); socket.socket.emit.mockClear();
  f.couple.endedAt = new Date();
  f.tx.coupleSeparation.findUnique.mockResolvedValue({ memberAId: userId, memberBId: partnerId });
  f.subscriber.emit('message', 'unit:couples-lifecycle', JSON.stringify({ coupleId, state: 'ENDED' })); await settle();
  expect(socket.socket.emit).toHaveBeenCalledTimes(1);
  expect(socket.socket.emit).toHaveBeenCalledWith('couples:lifecycle', { coupleId, state: 'ENDED' });
  expect(socket.socket.disconnect).toHaveBeenCalledWith(true); expect(f.size()).toBe(0);
});
test('a malformed, uncommitted or foreign separation hint cannot assert ENDED', async () => {
  const socket = fakeSocket(); await f.connect(socket); socket.socket.emit.mockClear();
  for (const value of [{ coupleId, state: 'ENDED', code: 'PRIVATE' }, { coupleId, state: 'ENDED' }]) {
    f.subscriber.emit('message', 'unit:couples-lifecycle', JSON.stringify(value)); await settle();
  }
  f.tx.coupleSeparation.findUnique.mockResolvedValue({ memberAId: partnerId, memberBId: otherCouple });
  f.subscriber.emit('message', 'unit:couples-lifecycle', JSON.stringify({ coupleId, state: 'ENDED' })); await settle();
  expect(socket.socket.emit).not.toHaveBeenCalled(); expect(socket.socket.disconnect).not.toHaveBeenCalled();
});
test('shutdown clears subscriptions, timer and both socket/Redis transports', async () => {
  const socket = fakeSocket(); await f.connect(socket); f.auth.authenticate.mockClear();
  await f.service.beforeApplicationShutdown();
  expect(f.size()).toBe(0); expect(f.subscriber.disconnect).toHaveBeenCalled(); expect(io.close).toHaveBeenCalled();
  await jest.advanceTimersByTimeAsync(60_000); expect(f.auth.authenticate).not.toHaveBeenCalled();
});
