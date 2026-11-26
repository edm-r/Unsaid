import { AuthCrypto } from '../src/auth/auth-crypto.js';
import type { AuthConfig } from '../src/auth/auth-config.js';
import type { DatabaseService } from '../src/database/database.service.js';
import type { Transaction } from '../src/database/transactions.js';
import type { Activity, PushDelivery, PushDevice, Session, User } from '../src/generated/prisma/client.js';
import type { NotificationsConfig } from '../src/notifications/notifications-config.js';
import { NotificationsWorker } from '../src/notifications/notifications-worker.js';
import type { PushReceiptResult, PushSendResult, PushTransport } from '../src/notifications/expo-push-transport.js';

const testClock = (import.meta as ImportMeta & { jest: typeof jest }).jest;
const epoch = new Date('2026-11-26T20:00:00.000Z');
const id = (n: number) => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`;
const token = 'ExpoPushToken[synthetic_worker_registration]';
type Fields = Record<string, unknown>;
const isDate = (value: unknown): value is Date => Object.prototype.toString.call(value) === '[object Date]';

function matches(row: Fields, where: Fields): boolean {
  return Object.entries(where).every(([key, wanted]) => {
    if (key === 'OR') return (wanted as Fields[]).some(branch => matches(row, branch));
    const actual = row[key];
    if (wanted && typeof wanted === 'object' && !isDate(wanted)) {
      const predicate = wanted as Fields;
      return Object.entries(predicate).every(([operator, value]) => {
        if (operator === 'in') return (value as unknown[]).includes(actual);
        if (operator === 'lte') return isDate(actual) && isDate(value) && actual.getTime() <= value.getTime();
        throw Error(`Unsupported fake predicate ${operator}`);
      });
    }
    return actual === wanted;
  });
}

function apply<T extends object>(row: T, data: Fields): void {
  for (const [key, value] of Object.entries(data)) {
    const fields = row as Fields;
    fields[key] = value && typeof value === 'object' && 'increment' in value
      ? Number(fields[key]) + Number(value.increment) : structuredClone(value);
  }
}

// Detached reads and guarded updates model the worker's state transitions. Visibility
// is an explicit fixture input; these tests do not validate PostgreSQL authorization.
function fixture(enabled = true) {
  let time = new Date(epoch);
  const crypto = new AuthCrypto(Buffer.alloc(32, 1), Buffer.alloc(32, 2));
  const user: User = { id: id(1), email: 'worker@example.invalid', version: 1, activityVersion: 1,
    pushEnabled: true, pushVersion: 2, invitationEpoch: 0, separatedCoupleId: null, separatedAt: null, createdAt: time };
  const session: Session = { id: id(2), userId: user.id, createdAt: time,
    expiresAt: new Date(time.getTime() + 48 * 3600_000), revokedAt: null };
  const activity: Activity = { id: id(3), recipientUserId: user.id, kind: 'MESSAGE_RECEIVED', sourceKey: 'synthetic-message',
    coupleId: id(4), discussionId: id(5), noteId: null, accountEpoch: null, createdAt: time, readAt: null };
  const device: PushDevice = { id: id(6), userId: user.id, sessionId: session.id, platform: 'android', permission: 'GRANTED',
    tokenDigest: crypto.digest('expo-push-token', token), tokenEnvelope: crypto.encrypt('expo-push-device', id(6), { token }),
    version: 1, revokedAt: null, createdAt: time, updatedAt: time };
  const initial: PushDelivery = { id: id(7), activityId: activity.id, deviceId: device.id, deviceVersion: 1, preferenceVersion: 2,
    state: 'PENDING', ticketId: null, errorCode: null, createdAt: time, availableAt: time, attempts: 0, receiptAttempts: 0,
    leaseId: null, leaseUntil: null };
  const deliveries = new Map<string, PushDelivery>([[initial.id, initial]]);
  const state = { accessible: true, userExists: true, sendResult: { status: 'ACCEPTED', ticketId: id(8) } as PushSendResult,
    receiptResult: { status: 'ACCEPTED' } as PushReceiptResult };
  const sends: { token: string; activityId: string; claimed: PushDelivery }[] = [];
  const receipts: string[] = [];
  const queries: string[] = [];
  const writes: { model: string; where: Fields; data: Fields }[] = [];
  let sendHook: (() => Promise<PushSendResult>) | undefined;
  let receiptHook: (() => Promise<PushReceiptResult>) | undefined;
  let failAcceptanceWrite = false;
  const transport: PushTransport = {
    async send(value, activityId) {
      sends.push({ token: value, activityId, claimed: structuredClone(initial) });
      return sendHook ? sendHook() : state.sendResult;
    },
    async receipt(ticketId) { receipts.push(ticketId); return receiptHook ? receiptHook() : state.receiptResult; },
  };
  const tx = {
    async $queryRaw(strings: TemplateStringsArray) {
      const query = strings.join('?'); queries.push(query);
      return query.includes('clock_timestamp') ? [{ now: new Date(time) }] : [];
    },
    user: { async findUnique() { return state.userExists ? structuredClone(user) : null; } },
    activity: { async findFirst({ where }: { where: { id: string } }) {
      return state.accessible && where.id === activity.id ? { id: activity.id } : null;
    } },
    pushDelivery: {
      async findUnique({ where, include }: { where: { id: string }; include?: object }) {
        const row = deliveries.get(where.id);
        return row ? structuredClone({ ...row, ...(include ? { device: { ...device, session, user }, activity } : {}) }) : null;
      },
      async findMany({ where, take }: { where: Fields; take: number }) {
        return [...deliveries.values()].filter(row => matches(row as unknown as Fields, where)).slice(0, take).map(row => ({ id: row.id, state: row.state }));
      },
      async update({ where, data }: { where: { id: string }; data: Fields }) {
        const row = deliveries.get(where.id); if (!row) throw Error('Missing fake delivery');
        if (failAcceptanceWrite && data.state === 'EXPO_ACCEPTED') {
          failAcceptanceWrite = false; throw Error('synthetic acceptance write failure');
        }
        writes.push({ model: 'delivery', where, data }); apply(row, data); return structuredClone(row);
      },
      async updateMany({ where, data }: { where: Fields; data: Fields }) {
        writes.push({ model: 'delivery', where, data }); let count = 0;
        for (const row of deliveries.values()) if (matches(row as unknown as Fields, where)) { apply(row, data); count++; }
        return { count };
      },
    },
    pushDevice: { async updateMany({ where, data }: { where: Fields; data: Fields }) {
      writes.push({ model: 'device', where, data });
      if (!matches(device as unknown as Fields, where)) return { count: 0 };
      apply(device, data); return { count: 1 };
    } },
  };
  let tail = Promise.resolve();
  const database = { client: { ...tx, async $transaction<T>(work: (transaction: Transaction) => Promise<T>) {
    let release!: () => void;
    const previous = tail; tail = new Promise<void>(resolve => { release = resolve; });
    await previous;
    try { return await work(tx as unknown as Transaction); } finally { release(); }
  } } } as unknown as DatabaseService;
  const auth = { crypto } as AuthConfig;
  const config = { values: { enabled, accessToken: undefined } } as NotificationsConfig;
  function worker() {
    const instance = new NotificationsWorker(database, auth, config);
    Object.defineProperty(instance, 'transport', { value: transport }); return instance;
  }
  return { worker: worker(), restart: worker, user, session, activity, device, delivery: initial, deliveries, state,
    crypto, sends, receipts, queries, writes, transport,
    advance(ms: number) { time = new Date(time.getTime() + ms); testClock.setSystemTime(time); },
    currentTime: () => new Date(time),
    onSend(hook: () => Promise<PushSendResult>) { sendHook = hook; },
    onReceipt(hook: () => Promise<PushReceiptResult>) { receiptHook = hook; },
    failAcceptanceWrite() { failAcceptanceWrite = true; } };
}

beforeEach(() => { testClock.useFakeTimers({ now: epoch }); });
afterEach(() => { testClock.useRealTimers(); });

describe('notification submission and receipt worker', () => {
  it('persists its one submission lease before sending, then records Expo and provider acceptance separately', async () => {
    const f = fixture();
    await f.worker.deliver(f.delivery.id);
    expect(f.sends).toHaveLength(1);
    expect(f.sends[0]).toMatchObject({ token, activityId: f.activity.id,
      claimed: { state: 'SUBMITTING', attempts: 1, leaseId: expect.any(String), leaseUntil: new Date(epoch.getTime() + 30_000) } });
    expect(f.delivery).toMatchObject({ state: 'EXPO_ACCEPTED', ticketId: id(8), attempts: 1, receiptAttempts: 0,
      availableAt: new Date(epoch.getTime() + 15 * 60_000), leaseId: null, leaseUntil: null });
    await f.worker.checkReceipt(f.delivery.id); expect(f.receipts).toHaveLength(0);
    f.advance(15 * 60_000);
    await f.worker.checkReceipt(f.delivery.id);
    expect(f.receipts).toEqual([id(8)]);
    expect(f.delivery).toMatchObject({ state: 'PROVIDER_ACCEPTED', receiptAttempts: 1, leaseId: null, leaseUntil: null });
    await f.worker.deliver(f.delivery.id); await f.worker.checkReceipt(f.delivery.id);
    expect(f.sends).toHaveLength(1); expect(f.receipts).toHaveLength(1);
  });

  it.each(['returned UNKNOWN', 'transport exception'])('never resubmits after %s, including scans and a worker restart', async mode => {
    const f = fixture();
    f.onSend(async () => { if (mode === 'transport exception') throw Error('private transport failure'); return { status: 'UNKNOWN' }; });
    await f.worker.deliver(f.delivery.id);
    expect(f.delivery).toMatchObject({ state: 'UNKNOWN', errorCode: 'SUBMISSION_ACK_UNKNOWN', attempts: 1, leaseId: null, leaseUntil: null });
    f.advance(60_000);
    await f.worker.deliver(f.delivery.id); await f.worker.checkReceipt(f.delivery.id); await f.worker.run();
    await f.restart().run();
    expect(f.sends).toHaveLength(1); expect(f.receipts).toHaveLength(0);
  });

  it('does not replay a send whose Expo acceptance could not be persisted before restart', async () => {
    const f = fixture(); f.failAcceptanceWrite();
    await expect(f.worker.deliver(f.delivery.id)).rejects.toThrow('synthetic acceptance write failure');
    expect(f.delivery).toMatchObject({ state: 'SUBMITTING', attempts: 1, ticketId: null });
    f.advance(30_001); await f.restart().run();
    expect(f.delivery).toMatchObject({ state: 'UNKNOWN', errorCode: 'SUBMISSION_ACK_UNKNOWN', leaseId: null, leaseUntil: null });
    await f.worker.deliver(f.delivery.id); expect(f.sends).toHaveLength(1); expect(f.receipts).toHaveLength(0);
  });

  it('permits at most five explicit retryable rejections, waiting for each due time', async () => {
    const f = fixture(); f.state.sendResult = { status: 'REJECTED', code: 'MessageRateExceeded', retryable: true };
    let previousDelay = 0;
    for (let attempt = 1; attempt <= 5; attempt++) {
      await f.worker.deliver(f.delivery.id);
      expect(f.sends).toHaveLength(attempt); expect(f.delivery.attempts).toBe(attempt);
      const delay = f.delivery.availableAt.getTime() - f.currentTime().getTime();
      expect(delay).toBeGreaterThan(previousDelay); expect(delay).toBeLessThanOrEqual(60_000); previousDelay = delay;
      expect(f.delivery.state).toBe(attempt < 5 ? 'PENDING' : 'FAILED');
      await f.worker.deliver(f.delivery.id); expect(f.sends).toHaveLength(attempt);
      f.advance(delay);
    }
    await f.worker.run(); expect(f.sends).toHaveLength(5);
    expect(f.delivery).toMatchObject({ state: 'FAILED', errorCode: 'MessageRateExceeded', leaseId: null, leaseUntil: null });
  });

  it('does not retry a definite permanent failure', async () => {
    const f = fixture(); f.state.sendResult = { status: 'REJECTED', code: 'InvalidCredentials', retryable: false };
    await f.worker.deliver(f.delivery.id); f.advance(60_000); await f.worker.run();
    expect(f.sends).toHaveLength(1); expect(f.delivery).toMatchObject({ state: 'FAILED', errorCode: 'InvalidCredentials' });
  });

  it.each(['too old', 'attempt budget exhausted'])('fails a %s submission before touching the provider', async mode => {
    const f = fixture();
    if (mode === 'too old') f.delivery.createdAt = new Date(epoch.getTime() - 3600_001);
    else f.delivery.attempts = 5;
    await f.worker.deliver(f.delivery.id);
    expect(f.delivery).toMatchObject({ state: 'FAILED', errorCode: 'SUBMISSION_EXPIRED' }); expect(f.sends).toHaveLength(0);
  });

  it.each(['invalid envelope', 'different envelope owner', 'invalid token', 'digest mismatch'])(
    'fails a %s token without sending or retaining plaintext in delivery state', async mode => {
      const f = fixture();
      if (mode === 'invalid envelope') f.device.tokenEnvelope = 'unreadable';
      if (mode === 'different envelope owner') f.device.tokenEnvelope = f.crypto.encrypt('expo-push-device', id(99), { token });
      if (mode === 'invalid token') f.device.tokenEnvelope = f.crypto.encrypt('expo-push-device', f.device.id, { token: 'invalid' });
      if (mode === 'digest mismatch') f.device.tokenDigest = '0'.repeat(64);
      await f.worker.deliver(f.delivery.id);
      expect(f.delivery).toMatchObject({ state: 'FAILED', errorCode: 'TOKEN_UNAVAILABLE' });
      expect(f.sends).toHaveLength(0); expect(JSON.stringify(f.delivery)).not.toContain(token);
    });

  it.each(['preference disabled', 'preference version changed', 'revoked session', 'expired session', 'wrong session owner',
    'revoked device', 'new device binding', 'wrong device owner', 'permission denied', 'missing envelope', 'inaccessible activity', 'missing account'])(
    'cancels %s eligibility before sending', async condition => {
      const f = fixture();
      if (condition === 'preference disabled') f.user.pushEnabled = false;
      if (condition === 'preference version changed') f.user.pushVersion++;
      if (condition === 'revoked session') f.session.revokedAt = epoch;
      if (condition === 'expired session') f.session.expiresAt = epoch;
      if (condition === 'wrong session owner') f.session.userId = id(99);
      if (condition === 'revoked device') f.device.revokedAt = epoch;
      if (condition === 'new device binding') f.device.version++;
      if (condition === 'wrong device owner') f.device.userId = id(99);
      if (condition === 'permission denied') f.device.permission = 'DENIED';
      if (condition === 'missing envelope') f.device.tokenEnvelope = null;
      if (condition === 'inaccessible activity') f.state.accessible = false;
      if (condition === 'missing account') f.state.userExists = false;
      await f.worker.deliver(f.delivery.id);
      expect(f.delivery).toMatchObject({ state: 'CANCELLED', attempts: 0, leaseId: null, leaseUntil: null });
      expect(f.sends).toHaveLength(0);
    });

  it.each(['UNKNOWN', 'SUBMITTING', 'PROVIDER_ACCEPTED', 'FAILED', 'CANCELLED'] as const)(
    'does not send an already %s delivery', async state => {
      const f = fixture(); f.delivery.state = state;
      await f.worker.deliver(f.delivery.id); expect(f.delivery.state).toBe(state); expect(f.sends).toHaveLength(0);
    });

  it.each(['future availability', 'live lease'])('does not steal a delivery with %s', async condition => {
    const f = fixture();
    if (condition === 'future availability') f.delivery.availableAt = new Date(epoch.getTime() + 1);
    else { f.delivery.leaseId = id(99); f.delivery.leaseUntil = new Date(epoch.getTime() + 1); }
    await f.worker.deliver(f.delivery.id); expect(f.delivery.state).toBe('PENDING'); expect(f.sends).toHaveLength(0);
  });

  it('does not contact the provider after the delivery was removed with its activity', async () => {
    const f = fixture(); f.deliveries.clear();
    await f.worker.deliver(f.delivery.id); await f.worker.checkReceipt(f.delivery.id);
    expect(f.sends).toHaveLength(0); expect(f.receipts).toHaveLength(0);
  });

  it('serializes two simultaneous claims without duplicating the provider call', async () => {
    const f = fixture(); await Promise.all([f.worker.deliver(f.delivery.id), f.worker.deliver(f.delivery.id)]);
    expect(f.sends).toHaveLength(1); expect(f.delivery.attempts).toBe(1); expect(f.delivery.state).toBe('EXPO_ACCEPTED');
  });

  it('does not let a late submission acknowledgment overwrite cancellation or invalidate its device', async () => {
    const f = fixture();
    f.onSend(async () => {
      f.delivery.state = 'CANCELLED'; f.delivery.leaseId = null; f.delivery.leaseUntil = null;
      return { status: 'REJECTED', code: 'DeviceNotRegistered', retryable: false };
    });
    await f.worker.deliver(f.delivery.id);
    expect(f.delivery).toMatchObject({ state: 'CANCELLED', ticketId: null }); expect(f.device.revokedAt).toBeNull();
  });

  it.each(['submission', 'receipt'])('does not revoke a new device binding after an old %s DeviceNotRegistered result', async phase => {
    const f = fixture();
    const replacement = { ...structuredClone(f.delivery), id: id(20), deviceVersion: 2 };
    async function rebind() {
      f.device.version = 2;
      f.device.tokenEnvelope = f.crypto.encrypt('expo-push-device', f.device.id, { token: 'ExpoPushToken[synthetic_replacement_registration]' });
      f.device.tokenDigest = f.crypto.digest('expo-push-token', 'ExpoPushToken[synthetic_replacement_registration]');
      f.deliveries.set(replacement.id, replacement);
    }
    if (phase === 'submission') {
      f.onSend(async () => { await rebind(); return { status: 'REJECTED', code: 'DeviceNotRegistered', retryable: false }; });
      await f.worker.deliver(f.delivery.id);
    } else {
      f.delivery.state = 'EXPO_ACCEPTED'; f.delivery.ticketId = id(8);
      f.onReceipt(async () => { await rebind(); return { status: 'REJECTED', code: 'DeviceNotRegistered' }; });
      await f.worker.checkReceipt(f.delivery.id);
    }
    expect(f.delivery.state).toBe('FAILED'); expect(f.device.version).toBe(2);
    expect(f.device.revokedAt).toBeNull(); expect(f.device.tokenEnvelope).not.toBeNull();
    expect(replacement.state).toBe('PENDING');
  });

  it('revokes only the unchanged binding on DeviceNotRegistered and cancels its remaining eligible deliveries', async () => {
    const f = fixture();
    const pending = { ...structuredClone(f.delivery), id: id(20) };
    const accepted = { ...structuredClone(f.delivery), id: id(21), state: 'EXPO_ACCEPTED' as const, ticketId: id(22) };
    const newer = { ...structuredClone(f.delivery), id: id(23), deviceVersion: 2 };
    for (const row of [pending, accepted, newer]) f.deliveries.set(row.id, row);
    f.state.sendResult = { status: 'REJECTED', code: 'DeviceNotRegistered', retryable: false };
    await f.worker.deliver(f.delivery.id);
    expect(f.device).toMatchObject({ revokedAt: epoch, tokenEnvelope: null, tokenDigest: null, version: 2 });
    expect(f.delivery.state).toBe('FAILED'); expect(pending.state).toBe('CANCELLED'); expect(accepted.state).toBe('CANCELLED');
    expect(newer.state).toBe('PENDING');
    expect(f.writes.slice(-2).map(write => write.model)).toEqual(['delivery', 'device']);
  });

  it.each(['pending receipt', 'receipt transport error'])('rechecks only the receipt after %s, never sending again', async condition => {
    const f = fixture(); f.delivery.state = 'EXPO_ACCEPTED'; f.delivery.ticketId = id(8);
    f.onReceipt(async () => { if (condition === 'receipt transport error') throw Error('private receipt failure'); return { status: 'PENDING' }; });
    await f.worker.checkReceipt(f.delivery.id);
    expect(f.delivery).toMatchObject({ state: 'EXPO_ACCEPTED', receiptAttempts: 1, availableAt: new Date(epoch.getTime() + 60_000) });
    await f.worker.checkReceipt(f.delivery.id); expect(f.receipts).toHaveLength(1);
    f.advance(60_000); await f.worker.run();
    expect(f.receipts).toEqual([id(8), id(8)]); expect(f.sends).toHaveLength(0);
  });

  it.each(['disabled preference', 'changed binding'])('cancels a receipt lookup after %s revokes eligibility', async condition => {
    const f = fixture(); f.delivery.state = 'EXPO_ACCEPTED'; f.delivery.ticketId = id(8);
    if (condition === 'disabled preference') f.user.pushEnabled = false;
    else f.device.version++;
    await f.worker.checkReceipt(f.delivery.id);
    expect(f.delivery.state).toBe('CANCELLED'); expect(f.receipts).toHaveLength(0); expect(f.sends).toHaveLength(0);
  });

  it.each(['receipt expired', 'ticket absent'])('stops %s lookup as unknown without resubmitting', async condition => {
    const f = fixture(); f.delivery.state = 'EXPO_ACCEPTED'; f.delivery.ticketId = id(8);
    if (condition === 'receipt expired') f.delivery.createdAt = new Date(epoch.getTime() - 23 * 3600_000);
    else f.delivery.ticketId = null;
    await f.worker.checkReceipt(f.delivery.id);
    expect(f.delivery).toMatchObject({ state: 'UNKNOWN', errorCode: 'RECEIPT_UNAVAILABLE', leaseId: null, leaseUntil: null });
    await f.worker.run(); expect(f.sends).toHaveLength(0); expect(f.receipts).toHaveLength(0);
  });

  it('does not let a late receipt failure overwrite a cancellation or revoke its device', async () => {
    const f = fixture(); f.delivery.state = 'EXPO_ACCEPTED'; f.delivery.ticketId = id(8);
    f.onReceipt(async () => { f.delivery.state = 'CANCELLED'; f.delivery.leaseId = null; f.delivery.leaseUntil = null;
      return { status: 'REJECTED', code: 'DeviceNotRegistered' }; });
    await f.worker.checkReceipt(f.delivery.id);
    expect(f.delivery.state).toBe('CANCELLED'); expect(f.device.revokedAt).toBeNull(); expect(f.sends).toHaveLength(0);
  });

  it('turns an expired SUBMITTING lease into UNKNOWN on public scans and preserves live leases', async () => {
    const f = fixture(); f.delivery.state = 'SUBMITTING'; f.delivery.attempts = 1;
    f.delivery.leaseId = id(99); f.delivery.leaseUntil = new Date(epoch.getTime() - 1);
    const live = { ...structuredClone(f.delivery), id: id(20), leaseUntil: new Date(epoch.getTime() + 30_000) };
    f.deliveries.set(live.id, live);
    await f.worker.run();
    expect(f.delivery).toMatchObject({ state: 'UNKNOWN', errorCode: 'SUBMISSION_ACK_UNKNOWN', attempts: 1, leaseId: null, leaseUntil: null });
    expect(live.state).toBe('SUBMITTING'); expect(f.sends).toHaveLength(0); expect(f.receipts).toHaveLength(0);
    f.advance(30_000); await f.restart().run(); expect(live.state).toBe('UNKNOWN'); expect(f.sends).toHaveLength(0);
  });

  it('does not dispatch when provider delivery is disabled, but still resolves expired ambiguous leases', async () => {
    const f = fixture(false);
    const expired = { ...structuredClone(f.delivery), id: id(20), state: 'SUBMITTING' as const, leaseId: id(99), leaseUntil: epoch };
    f.deliveries.set(expired.id, expired);
    await f.worker.run(); expect(f.delivery.state).toBe('PENDING'); expect(expired.state).toBe('UNKNOWN');
    expect(f.sends).toHaveLength(0); expect(f.worker.healthy()).toBe(true);
    await f.worker.close(); await f.worker.run(); expect(f.worker.healthy()).toBe(false); expect(f.sends).toHaveLength(0);
  });
});
