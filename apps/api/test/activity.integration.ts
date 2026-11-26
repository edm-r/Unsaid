import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { activityOpenResponseSchema, activityPageSchema, notificationPreferencesSchema, pushDeviceResponseSchema } from '@unsaid/contracts';
import { chatFixture, type TestAccount } from './chat-fixture.js';
import { DeletionLedgerService, type DeletionManifest } from '../src/discussions/deletion-ledger.service.js';
import { SeparationLedgerService, type SeparationManifest } from '../src/couples/separation-ledger.service.js';
import { NotesService } from '../src/notes/notes.service.js';
import { NoteOutboxService } from '../src/notes/note-outbox.service.js';
import { NotificationsWorker } from '../src/notifications/notifications-worker.js';
import { DatabaseService } from '../src/database/database.service.js';
import { CouplesService } from '../src/couples/couples.service.js';
import { ActivityService } from '../src/notifications/activity.service.js';
import { PushDevicesService } from '../src/notifications/push-devices.service.js';
import { projectDeletion } from '../src/discussions/deletion-projection.js';
import { projectSeparation } from '../src/couples/separation-projection.js';
import { invalidateRestoredPush } from '../src/notifications/restore-push.js';
import { transaction, type Transaction } from '../src/database/transactions.js';

const jest = (import.meta as ImportMeta & { jest: typeof globalThis.jest }).jest;
const consent = { consentVersion: 1, confirmDeletion: true };
describe('activity persistence and push authorization on isolated AWS PostgreSQL/Redis', () => {
  let f: Awaited<ReturnType<typeof chatFixture>>;
  const deleted = new Map<string, DeletionManifest>(); const ended = new Map<string, SeparationManifest>();
  const mocks: { mockRestore(): void }[] = [];
  beforeAll(async () => {
    f = await chatFixture();
    // Only provider boundaries are replaced. Product SQL, HTTP/session checks,
    // commitpoints and deletion projection remain real. This is not push receipt proof.
    const closure = f.app.get(DeletionLedgerService); const separation = f.app.get(SeparationLedgerService);
    mocks.push(jest.spyOn(closure, 'record').mockImplementation(async value => { deleted.set(value.discussionId, value); return value; }),
      jest.spyOn(closure, 'read').mockImplementation(async key => deleted.get(key.split('/').at(-1)!.slice(0, -5)) ?? null),
      jest.spyOn(separation, 'record').mockImplementation(async value => { ended.set(value.coupleId, value); return value; }),
      jest.spyOn(separation, 'read').mockImplementation(async key => ended.get(key.split('/').at(-1)!.slice(0, -5)) ?? null));
  });
  afterAll(async () => { for (const mock of mocks) mock.mockRestore(); if (f) await f.close(); });
  const actor = (value: TestAccount) => ({ userId: value.userId, sessionId: value.sessionId });
  async function page(account: TestAccount) { return activityPageSchema.parse((await f.http(account, 'get', '/v1/me/activity').expect(200)).body); }
  async function enable(account: TestAccount) {
    return notificationPreferencesSchema.parse((await f.http(account, 'put', '/v1/me/notification-preferences', { pushEnabled: true, expectedVersion: 0 }).expect(200)).body);
  }
  async function device(account: TestAccount, installation = randomUUID()) {
    const token = `ExpoPushToken[${randomUUID().replaceAll('-', '')}]`;
    const result = await f.http(account, 'put', `/v1/me/push-devices/${installation}`, { platform: 'android', permission: 'GRANTED', token }).expect(200);
    return { id: installation, token, result: pushDeviceResponseSchema.parse(result.body) };
  }
  it('starts with a persistent empty centre and an account preference disabled by default', async () => {
    const a = await f.account(); expect((await page(a)).items).toEqual([]);
    expect(notificationPreferencesSchema.parse((await f.http(a, 'get', '/v1/me/notification-preferences').expect(200)).body)).toMatchObject({ pushEnabled: false, version: 0 });
  });
  it('records invitation acceptance once before nicknames, accessible only to the inviter', async () => {
    const a = await f.account(); const b = await f.account(); const key = randomUUID();
    const invitation = (await f.http(a, 'post', '/v1/couple/invitations', {}).expect(201)).body.invitation.code as string;
    for (let i = 0; i < 2; i++) await f.http(b, 'post', '/v1/couple/invitations/accept', { code: invitation }, key).expect(201);
    const result = await page(a); expect(result.items.map(row => row.kind)).toEqual(['INVITATION_ACCEPTED']);
    expect((await page(b)).items).toEqual([]);
    const open = (await f.http(a, 'get', `/v1/me/activity/${result.items[0]!.id}/open`).expect(200)).body;
    expect(activityOpenResponseSchema.parse(open).destination).toEqual({ screen: 'CONNECTION' });
  });
  it('atomically deduplicates deposit/request/reveal/message, and never creates another deposit on edit', async () => {
    const p = await f.pair(); const path = `/v1/couples/${p.coupleId}/notes`; const key = randomUUID();
    const first = (await f.http(p.a, 'post', path, { content: 'ACTIVITY_PRIVATE_SENTINEL' }, key).expect(201)).body.note;
    await f.http(p.a, 'post', path, { content: 'ACTIVITY_PRIVATE_SENTINEL' }, key).expect(201);
    await f.http(p.a, 'put', `${path}/${first.id}`, { content: 'UPDATED_PRIVATE_SENTINEL', expectedVersion: first.version }).expect(200);
    expect((await page(p.b)).items.map(row => row.kind)).toEqual(['NOTE_DEPOSITED']);
    expect(JSON.stringify(await page(p.b))).not.toMatch(/SENTINEL|content|sourceKey|token/);
    await Promise.all([1, 2].map(() => f.http(p.b, 'post', `${path}/${first.id}/share-request`, {}).expect(201)));
    expect((await page(p.a)).items.filter(row => row.kind === 'SHARE_REQUESTED')).toHaveLength(1);
    const updated = (await f.http(p.a, 'get', `${path}/${first.id}`).expect(200)).body.note;
    const shared = (await f.http(p.a, 'post', `${path}/${first.id}/share`, { expectedVersion: updated.version }).expect(201)).body.note;
    const textKey = randomUUID(); const chatPath = `/v1/couples/${p.coupleId}/discussions/${shared.discussionId}/messages`;
    await Promise.all([1, 2].map(() => f.http(p.a, 'post', chatPath, { kind: 'TEXT', content: 'CHAT_PRIVATE_SENTINEL' }, textKey).expect(201)));
    expect((await page(p.b)).items.filter(row => row.kind === 'NOTE_REVEALED')).toHaveLength(1);
    expect((await page(p.b)).items.filter(row => row.kind === 'MESSAGE_RECEIVED')).toHaveLength(1);
    const deposit = (await page(p.b)).items.find(row => row.kind === 'NOTE_DEPOSITED')!;
    expect(activityOpenResponseSchema.parse((await f.http(p.b, 'get', `/v1/me/activity/${deposit.id}/open`).expect(200)).body).destination)
      .toEqual({ screen: 'DISCUSSION', coupleId: p.coupleId, discussionId: shared.discussionId });
  });
  it('keeps reading idempotent and denies a forged activity id or foreign ownership', async () => {
    const p = await f.pair(); const outsider = await f.account();
    await f.http(p.a, 'post', `${p.path}/messages`, { kind: 'TEXT', content: 'No private data in activity' }).expect(201);
    const row = (await page(p.b)).items[0]!;
    const first = (await f.http(p.b, 'put', `/v1/me/activity/${row.id}/read`, {}).expect(200)).body;
    expect((await f.http(p.b, 'put', `/v1/me/activity/${row.id}/read`, {}).expect(200)).body.activity.readAt).toBe(first.activity.readAt);
    expect((await page(p.b)).unreadCount).toBe(0);
    await f.http(outsider, 'get', `/v1/me/activity/${row.id}/open`).expect(404);
    await f.http(p.a, 'put', `/v1/me/activity/${row.id}/read`, {}).expect(404);
    await f.http(p.b, 'get', '/v1/me/activity/not-a-uuid/open').expect(400);
  });
  it('writes no activity at schedule time, then records one reveal per member at the actual worker transition', async () => {
    const p = await f.pair(); const notes = f.app.get(NotesService); const outbox = f.app.get(NoteOutboxService);
    const note = await notes.create(actor(p.a), p.coupleId, { content: 'Scheduled fixture' }, randomUUID());
    // The public schedule accepts whole local minutes. Use PostgreSQL's clock
    // returned by the real deposit and retain five seconds for pre-H checks;
    // the selected UTC minute is between five and sixty-five seconds away.
    const minute = new Date(Math.ceil((Date.parse(note.serverNow) + 5000) / 60_000) * 60_000);
    await notes.schedule(actor(p.a), p.coupleId, note.note.id, { expectedVersion: note.note.version, revealAt: minute.toISOString(), localDateTime: minute.toISOString().slice(0, 16), timeZone: 'UTC', offsetMinutes: 0 }, randomUUID());
    const event = await f.db.client.noteOutbox.findFirstOrThrow({ where: { noteId: note.note.id, kind: 'REVEAL' } });
    expect(event.dueAt).toEqual(minute);
    for (const account of [p.a, p.b]) {
      const before = await page(account);
      expect(Date.parse(before.serverNow)).toBeLessThan(minute.getTime());
      expect(before.items.filter(row => row.kind === 'NOTE_REVEALED')).toHaveLength(0);
    }
    expect(await outbox.process(event.id)).toBeNull();
    // Wait for the real server deadline. Never rewrite a scheduled note, its
    // discussion, an outbox deadline, the immutability trigger or a global clock.
    const deadline = performance.now() + 75_000;
    for (;;) {
      const clock = (await f.db.client.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`)[0]!.now;
      if (clock >= minute) break;
      if (performance.now() >= deadline) throw Error('Real scheduled activity deadline was not reached within the bounded wait');
      await new Promise(resolve => setTimeout(resolve, Math.min(1000, minute.getTime() - clock.getTime())));
    }
    expect(await outbox.process(event.id)).toMatchObject({ coupleId: p.coupleId });
    await Promise.all([outbox.process(event.id), outbox.process(event.id)]);
    for (const account of [p.a, p.b]) expect((await page(account)).items.filter(row => row.kind === 'NOTE_REVEALED')).toHaveLength(1);
    expect(await f.db.client.note.findUniqueOrThrow({ where: { id: note.note.id } })).toMatchObject({ visibility: 'SHARED', revealAt: minute, sharedAt: minute });
    expect(await f.db.client.noteOutbox.findUniqueOrThrow({ where: { id: event.id } })).toMatchObject({ dueAt: minute });
  }, 90_000);
  it('purges every discussion activity at the second consent before physical deletion, silently', async () => {
    const p = await f.pair();
    await enable(p.b); await device(p.b);
    await f.http(p.a, 'post', `${p.path}/messages`, { kind: 'TEXT', content: 'Closure activity' }).expect(201);
    await f.http(p.a, 'post', `${p.path}/closure`, consent).expect(201);
    expect((await page(p.b)).items.filter(row => row.kind === 'CLOSURE_REQUESTED')).toHaveLength(1);
    const stale = await f.db.client.activity.findMany({ where: { discussionId: p.discussionId } });
    await f.http(p.b, 'post', `${p.path}/closure`, consent).expect(201);
    expect(await f.db.client.activity.count({ where: { discussionId: p.discussionId } })).toBe(0);
    expect(await f.db.client.pushDelivery.count({ where: { device: { userId: p.b.userId } } })).toBe(0);
    expect((await page(p.b)).items).toEqual([]);
    // Reintroduce only synthetic pre-deletion activity rows, as an isolated old
    // SQL image could. Logical authorization already refuses their references.
    await f.db.client.activity.createMany({ data: stale });
    expect((await page(p.b)).items).toEqual([]);
    await transaction(f.db.client, tx => projectDeletion(tx, deleted.get(p.discussionId)!, true));
    expect((await page(p.b)).items).toEqual([]);
    expect(await f.db.client.activity.count({ where: { discussionId: p.discussionId } })).toBe(0);
  });
  it('encrypts device tokens, versions preference writes and never backfills historical activities', async () => {
    const p = await f.pair();
    await f.http(p.a, 'post', `${p.path}/messages`, { kind: 'TEXT', content: 'Before push opt-in' }).expect(201);
    const preferences = await enable(p.b); const binding = await device(p.b);
    const stored = await f.db.client.pushDevice.findUniqueOrThrow({ where: { id: binding.id } });
    expect(stored.tokenEnvelope).not.toContain(binding.token); expect(stored.tokenDigest).not.toContain(binding.token);
    expect(f.config.crypto.decrypt<{ token: string }>('expo-push-device', binding.id, stored.tokenEnvelope!).token).toBe(binding.token);
    expect(await f.db.client.pushDelivery.count({ where: { deviceId: binding.id } })).toBe(0);
    await f.http(p.b, 'put', '/v1/me/notification-preferences', { pushEnabled: false, expectedVersion: 0 }).expect(409);
    await f.http(p.b, 'put', '/v1/me/notification-preferences', { pushEnabled: false, expectedVersion: preferences.version }).expect(200);
  });
  it('cancels pending delivery on logout and refuses an expired session to register devices', async () => {
    const p = await f.pair(); await enable(p.b); const binding = await device(p.b);
    await f.http(p.a, 'post', `${p.path}/messages`, { kind: 'TEXT', content: 'Pending push' }).expect(201);
    expect(await f.db.client.pushDelivery.count({ where: { deviceId: binding.id, state: 'PENDING' } })).toBe(1);
    await f.http(p.b, 'post', '/v1/auth/session/logout', {}).expect(204);
    expect(await f.db.client.pushDevice.findUniqueOrThrow({ where: { id: binding.id } })).toMatchObject({ tokenEnvelope: null, revokedAt: expect.any(Date) });
    expect(await f.db.client.pushDelivery.findFirstOrThrow({ where: { deviceId: binding.id } })).toMatchObject({ state: 'CANCELLED' });
    await f.http(p.b, 'put', `/v1/me/push-devices/${randomUUID()}`, { platform: 'android', permission: 'DENIED', token: null }).expect(401);
  });
  it('keeps a terminal account activity after separation, but replay does not recreate it or revive old-space notifications', async () => {
    const p = await f.pair(); await enable(p.b); const binding = await device(p.b);
    await f.http(p.a, 'post', `${p.path}/messages`, { kind: 'TEXT', content: 'Old couple' }).expect(201);
    await f.http(p.a, 'post', `/v1/couples/${p.coupleId}/separation`, { consentVersion: 1, confirmSeparation: true }).expect(201);
    expect(await f.db.client.activity.count({ where: { coupleId: p.coupleId } })).toBe(0);
    const rows = await page(p.b); expect(rows.items.map(row => row.kind)).toEqual(['COUPLE_ENDED']);
    const row = rows.items[0]!;
    expect(activityOpenResponseSchema.parse((await f.http(p.b, 'get', `/v1/me/activity/${row.id}/open`).expect(200)).body).destination).toEqual({ screen: 'CONNECTION' });
    await f.db.client.activity.delete({ where: { id: row.id } });
    await transaction(f.db.client, tx => projectSeparation(tx, ended.get(p.coupleId)!, f.config, true));
    expect((await page(p.b)).items).toEqual([]);
    expect(await f.db.client.pushDelivery.count({ where: { deviceId: binding.id } })).toBe(0);
  });
  it('restoration invalidates old bindings and deliveries, fresh registration does not resend old activities', async () => {
    const p = await f.pair(); await enable(p.b); const binding = await device(p.b);
    await f.http(p.a, 'post', `${p.path}/messages`, { kind: 'TEXT', content: 'Restored stale delivery' }).expect(201);
    await invalidateRestoredPush(f.db.client);
    expect(await f.db.client.pushDelivery.count()).toBe(0);
    expect(await f.db.client.pushDevice.findUniqueOrThrow({ where: { id: binding.id } })).toMatchObject({ tokenEnvelope: null, revokedAt: expect.any(Date) });
    await f.app.get(PushDevicesService).register(actor(p.b), binding.id, { platform: 'android', permission: 'GRANTED', token: binding.token });
    expect(await f.db.client.pushDelivery.count({ where: { deviceId: binding.id } })).toBe(0);
  });
  it('only records provider handoff after ticket+receipt and never treats them as physical reception', async () => {
    const p = await f.pair(); await enable(p.b); const binding = await device(p.b);
    await f.http(p.a, 'post', `${p.path}/messages`, { kind: 'TEXT', content: 'Provider boundary fixture' }).expect(201);
    const delivery = await f.db.client.pushDelivery.findFirstOrThrow({ where: { deviceId: binding.id } });
    const worker = f.app.get(NotificationsWorker); const ticketId = randomUUID();
    const transport = { send: jest.fn(async () => ({ status: 'ACCEPTED' as const, ticketId })), receipt: jest.fn(async () => ({ status: 'ACCEPTED' as const })) };
    await worker.deliver(delivery.id, transport); await worker.deliver(delivery.id, transport);
    expect(transport.send).toHaveBeenCalledTimes(1);
    expect(await f.db.client.pushDelivery.findUniqueOrThrow({ where: { id: delivery.id } })).toMatchObject({ state: 'EXPO_ACCEPTED', ticketId });
    await f.db.client.pushDelivery.update({ where: { id: delivery.id }, data: { availableAt: new Date(0) } });
    await worker.checkReceipt(delivery.id, transport);
    expect(await f.db.client.pushDelivery.findUniqueOrThrow({ where: { id: delivery.id } })).toMatchObject({ state: 'PROVIDER_ACCEPTED' });
  });
  it('revokes only the authenticated installation binding through DELETE', async () => {
    const p = await f.pair(); const binding = await device(p.b);
    await request(f.app.getHttpServer()).delete(`/v1/me/push-devices/${binding.id}`).set('Authorization', `Bearer ${p.a.token}`).expect(404);
    await request(f.app.getHttpServer()).delete(`/v1/me/push-devices/${binding.id}`).set('Authorization', `Bearer ${p.b.token}`).expect(200);
    expect(await f.db.client.pushDevice.findUniqueOrThrow({ where: { id: binding.id } })).toMatchObject({ tokenEnvelope: null, tokenDigest: null });
  });
  it('rebinds an explicitly revoked installation to the next account without exposing the previous account', async () => {
    const a = await f.account(); const b = await f.account(); const binding = await device(a);
    await f.http(a, 'post', '/v1/auth/session/logout', {}).expect(204);
    const next = await f.http(b, 'put', `/v1/me/push-devices/${binding.id}`, { platform: 'android', permission: 'GRANTED', token: binding.token }).expect(200);
    expect(JSON.stringify(next.body)).not.toContain(a.userId);
    expect(await f.db.client.pushDevice.findUniqueOrThrow({ where: { id: binding.id } })).toMatchObject({ userId: b.userId, sessionId: b.sessionId });
  });
  it('serializes DELETE against a worker holding a delivery lock without taking the device lock first', async () => {
    const p = await f.pair(); await enable(p.b); const binding = await device(p.b);
    await f.http(p.a, 'post', `${p.path}/messages`, { kind: 'TEXT', content: 'Concurrent device revoke fixture' }).expect(201);
    const delivery = await f.db.client.pushDelivery.findFirstOrThrow({ where: { deviceId: binding.id } });
    const worker = f.app.get(NotificationsWorker); const devices = f.app.get(PushDevicesService);
    const client = f.app.get(DatabaseService).client; const original = client.$transaction.bind(client);
    let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
    let workerHeld = false; let removePid: number | undefined;
    // Instrument timing only: every SQL statement and product method still runs
    // on the restricted application connection and the real PostgreSQL server.
    const spy = jest.spyOn(client, '$transaction').mockImplementation((async (run: (tx: Transaction) => Promise<unknown>, options: object) => original(async tx => {
      const pid = (await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`)[0]!.pid;
      const observed = new Proxy(tx, { get(target, property) {
        if (property !== '$queryRaw') return Reflect.get(target, property);
        return async (strings: TemplateStringsArray, ...values: unknown[]) => {
          const sql = strings.join('');
          if (workerHeld && removePid === undefined && sql.includes('pg_advisory_xact_lock') && values[0] === `push-device:${binding.id}`) removePid = pid;
          const result = await target.$queryRaw(strings, ...values);
          if (!workerHeld && sql.includes('"PushDelivery"') && sql.includes('FOR UPDATE') && values[0] === delivery.id) { workerHeld = true; await gate; }
          return result;
        };
      } });
      return run(observed);
    }, options)) as never);
    const transport = { send: jest.fn(async () => ({ status: 'ACCEPTED' as const, ticketId: randomUUID() })), receipt: jest.fn(async () => ({ status: 'PENDING' as const })) };
    const delivering = worker.deliver(delivery.id, transport); void delivering.catch(() => undefined);
    let removing: ReturnType<PushDevicesService['remove']> | undefined;
    let settled: PromiseSettledResult<unknown>[] = [];
    let gateExpired = false;
    const timeout = setTimeout(() => { gateExpired = true; release(); }, 6000);
    const until = async (check: () => Promise<boolean>) => {
      for (let attempt = 0; attempt < 100; attempt++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 20)); }
      throw Error('Concurrent lock observation did not become ready');
    };
    try {
      await until(async () => workerHeld);
      removing = devices.remove(actor(p.b), binding.id); void removing.catch(() => undefined);
      await until(async () => {
        if (removePid === undefined) return false;
        const rows = await f.db.client.$queryRaw<{ waiting: boolean }[]>`SELECT wait_event_type = 'Lock' AS waiting FROM pg_stat_activity WHERE pid = ${removePid}`;
        return rows[0]?.waiting === true;
      });
      expect(gateExpired).toBe(false);
      // Before the fix DELETE already held this row while waiting for the
      // worker's delivery; NOWAIT would fail and expose the inversion directly.
      await f.db.client.$transaction(async tx => {
        expect(await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "PushDevice" WHERE id = ${binding.id}::uuid FOR UPDATE NOWAIT`).toEqual([{ id: binding.id }]);
      });
    } finally {
      release(); clearTimeout(timeout);
      settled = await Promise.allSettled([delivering, ...(removing ? [removing] : [])]); spy.mockRestore();
    }
    expect(settled.map(value => value.status)).toEqual(['fulfilled', 'fulfilled']);
    expect(transport.send.mock.calls.length).toBeLessThanOrEqual(1);
    expect(await f.db.client.pushDevice.findUniqueOrThrow({ where: { id: binding.id } })).toMatchObject({ revokedAt: expect.any(Date), tokenEnvelope: null });
    expect(await f.db.client.pushDelivery.findUniqueOrThrow({ where: { id: delivery.id } })).toMatchObject({ state: 'CANCELLED' });
  });
  it('serializes a solo END read against a new acceptance without holding Activity while waiting for User', async () => {
    const p = await f.pair();
    await f.http(p.a, 'post', `/v1/couples/${p.coupleId}/separation`, { consentVersion: 1, confirmSeparation: true }).expect(201);
    const end = (await page(p.b)).items.find(row => row.kind === 'COUPLE_ENDED')!;
    const nextPartner = await f.account();
    const invitation = (await f.http(nextPartner, 'post', '/v1/couple/invitations', {}).expect(201)).body.invitation.code as string;
    const lastUser = [p.b.userId, nextPartner.userId].sort().at(-1)!;
    const couples = f.app.get(CouplesService); const activity = f.app.get(ActivityService);
    const client = f.app.get(DatabaseService).client; const original = client.$transaction.bind(client);
    let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
    let acceptHeld = false; let acceptPid: number | undefined; let readPid: number | undefined;
    // Pause only after PostgreSQL granted both acceptance account locks. The
    // reader runs the real authorization/SQL against this concurrently open act.
    const spy = jest.spyOn(client, '$transaction').mockImplementation((async (run: (tx: Transaction) => Promise<unknown>, options: object) => original(async tx => {
      const pid = (await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`)[0]!.pid;
      if (acceptHeld && readPid === undefined && pid !== acceptPid) readPid = pid;
      const observed = new Proxy(tx, { get(target, property) {
        if (property !== '$queryRaw') return Reflect.get(target, property);
        return async (strings: TemplateStringsArray, ...values: unknown[]) => {
          const result = await target.$queryRaw(strings, ...values); const sql = strings.join('');
          if (!acceptHeld && sql.includes('"User"') && sql.includes('FOR UPDATE') && values[0] === lastUser) {
            acceptHeld = true; acceptPid = pid; await gate;
          }
          return result;
        };
      } });
      return run(observed);
    }, options)) as never);
    const accepting = couples.accept(actor(p.b), invitation, randomUUID()); void accepting.catch(() => undefined);
    let reading: ReturnType<ActivityService['read']> | undefined;
    let settled: PromiseSettledResult<unknown>[] = []; let gateExpired = false;
    const timeout = setTimeout(() => { gateExpired = true; release(); }, 6000);
    const until = async (check: () => Promise<boolean>) => {
      for (let attempt = 0; attempt < 100; attempt++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 20)); }
      throw Error('Concurrent END read observation did not become ready');
    };
    try {
      await until(async () => acceptHeld);
      reading = activity.read(actor(p.b), end.id); void reading.catch(() => undefined);
      await until(async () => {
        if (readPid === undefined) return false;
        const rows = await f.db.client.$queryRaw<{ waiting: boolean }[]>`SELECT wait_event_type = 'Lock' AS waiting FROM pg_stat_activity WHERE pid = ${readPid}`;
        return rows[0]?.waiting === true;
      });
      expect(gateExpired).toBe(false);
      // The old order held Activity while waiting for User, so this real NOWAIT
      // probe would fail before the acceptance could purge that same activity.
      await f.db.client.$transaction(async tx => {
        expect(await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Activity" WHERE id = ${end.id}::uuid FOR UPDATE NOWAIT`).toEqual([{ id: end.id }]);
      });
    } finally {
      release(); clearTimeout(timeout);
      settled = await Promise.allSettled([accepting, ...(reading ? [reading] : [])]); spy.mockRestore();
    }
    expect(settled[0]?.status).toBe('fulfilled');
    const readResult = settled[1]; expect(readResult).toBeDefined();
    if (readResult?.status === 'rejected') expect(readResult.reason).toMatchObject({ code: 'ACTIVITY_UNAVAILABLE' });
    else expect(readResult?.status).toBe('fulfilled');
    expect(await f.db.client.activity.findUnique({ where: { id: end.id } })).toBeNull();
    expect((await page(p.b)).items.some(row => row.kind === 'COUPLE_ENDED')).toBe(false);
    const bootstrap = (await f.http(p.b, 'get', '/v1/me/bootstrap').expect(200)).body;
    expect(bootstrap.couple.id).not.toBe(p.coupleId); expect(bootstrap.gate).toBe('NICKNAME_REQUIRED');
  });
});
