import { randomUUID } from 'node:crypto';
import type { DatabaseService } from '../src/database/database.service.js';
import type { Transaction } from '../src/database/transactions.js';
import { ActivityService } from '../src/notifications/activity.service.js';

const time = new Date('2026-11-26T23:30:00Z');
function fixture(read = false, exists = true) {
  const actor = { userId: randomUUID(), sessionId: randomUUID() }; const id = randomUUID(); const order: string[] = [];
  let version = 1;
  const row = { id, recipientUserId: actor.userId, kind: 'COUPLE_ENDED', coupleId: null, noteId: null, discussionId: null,
    accountEpoch: 1, sourceKey: 'synthetic-end', createdAt: time, readAt: read ? time : null };
  const tx = {
    $queryRaw: async (strings: TemplateStringsArray) => {
      const sql = strings.join('');
      if (sql.includes('"User"') && sql.includes('FOR UPDATE')) order.push('user-lock');
      return sql.includes('clock_timestamp') ? [{ now: time }] : [];
    },
    session: { findUnique: async () => ({ userId: actor.userId, revokedAt: null, expiresAt: new Date(time.getTime() + 60_000) }) },
    user: {
      findUnique: async () => ({ invitationEpoch: 1 }),
      findUniqueOrThrow: async () => ({ id: actor.userId, invitationEpoch: 1, activityVersion: version }),
      update: async () => { order.push('user-version'); version++; },
    },
    activity: {
      findFirst: async () => exists ? row : null,
      updateMany: async () => { order.push('activity'); return { count: read ? 0 : 1 }; },
    },
  };
  const database = { client: { $transaction: async (run: (tx: Transaction) => Promise<unknown>) => run(tx as unknown as Transaction) } } as unknown as DatabaseService;
  return { actor, id, order, service: new ActivityService(database) };
}
it('locks the account before writing a solo END activity and updating its unread revision', async () => {
  const f = fixture(); expect(await f.service.read(f.actor, f.id)).toMatchObject({ revision: 2 });
  expect(f.order).toEqual(['user-lock', 'activity', 'user-version']);
});
it('preserves the same user-before-activity order for an idempotent repeat without bumping the revision', async () => {
  const f = fixture(true); expect(await f.service.read(f.actor, f.id)).toMatchObject({ revision: 1 });
  expect(f.order).toEqual(['user-lock', 'activity']);
});
it('authorizes ownership before taking the account write lock or updating any activity', async () => {
  const f = fixture(false, false); await expect(f.service.read(f.actor, f.id)).rejects.toMatchObject({ code: 'ACTIVITY_UNAVAILABLE' });
  expect(f.order).toEqual([]);
});
