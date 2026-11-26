import { randomUUID } from 'node:crypto';
import type { AuthConfig } from '../src/auth/auth-config.js';
import type { DatabaseService } from '../src/database/database.service.js';
import type { Transaction } from '../src/database/transactions.js';
import type { NotificationsConfig } from '../src/notifications/notifications-config.js';
import { PushDevicesService } from '../src/notifications/push-devices.service.js';
import { revokeSessionDevices } from '../src/notifications/activity-effects.js';

const time = new Date('2026-11-26T23:00:00Z');
function fixture(revoked = false) {
  const actor = { userId: randomUUID(), sessionId: randomUUID() }; const installationId = randomUUID();
  const writes: string[] = []; const gates: string[] = [];
  const tx = {
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join('');
      if (sql.includes('pg_advisory_xact_lock')) gates.push(String(values[0]));
      return sql.includes('clock_timestamp') ? [{ now: time }] : [];
    },
    session: { findUnique: async () => ({ userId: actor.userId, revokedAt: null, expiresAt: new Date(time.getTime() + 60_000) }) },
    pushDevice: {
      findFirst: async () => ({ id: installationId, revokedAt: revoked ? time : null, permission: 'GRANTED', version: 1 }),
      findMany: async () => [{ id: installationId }],
      update: async () => { writes.push('device'); return {}; },
      updateMany: async () => { writes.push('device'); return { count: 1 }; },
    },
    pushDelivery: { updateMany: async () => { writes.push('delivery'); return { count: 1 }; } },
  };
  const database = { client: { $transaction: async (work: (tx: Transaction) => Promise<unknown>) => work(tx as unknown as Transaction) } } as unknown as DatabaseService;
  return { actor, installationId, writes, gates, tx: tx as unknown as Transaction,
    service: new PushDevicesService(database, {} as AuthConfig, {} as NotificationsConfig) };
}
it('gates DELETE by installation and cancels delivery rows before revoking the device row', async () => {
  const f = fixture(); await f.service.remove(f.actor, f.installationId);
  expect(f.gates).toEqual([`push-device:${f.installationId}`]);
  expect(f.writes).toEqual(['delivery', 'device']);
});
it('keeps a repeated DELETE idempotent without reacquiring delivery/device write locks', async () => {
  const f = fixture(true); expect(await f.service.remove(f.actor, f.installationId)).toMatchObject({ registered: false, version: 1 });
  expect(f.writes).toEqual([]);
});
it('uses the same device gate and delivery-before-device order during session revocation', async () => {
  const f = fixture(); await revokeSessionDevices(f.tx, f.actor.sessionId, time);
  expect(f.gates).toEqual([`push-device:${f.installationId}`]);
  expect(f.writes).toEqual(['delivery', 'device']);
});
