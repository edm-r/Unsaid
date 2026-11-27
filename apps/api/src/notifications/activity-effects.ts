import { randomUUID } from 'node:crypto';
import type { ActivityKind } from '@unsaid/contracts';
import type { Prisma } from '../generated/prisma/client.js';
import { lock, lockUsers, type Transaction } from '../database/transactions.js';

export type ActivityIntent = { recipientUserId: string; kind: ActivityKind; sourceKey: string; createdAt: Date;
  coupleId?: string; noteId?: string; discussionId?: string; accountEpoch?: number };

/** Called inside the authorized business transaction, never from WS invalidations. */
export async function recordActivity(tx: Transaction, intent: ActivityIntent) {
  const user = await tx.user.findUnique({ where: { id: intent.recipientUserId } });
  if (!user) return;
  const id = randomUUID();
  const created = await tx.activity.createMany({ data: [{ id, ...intent }], skipDuplicates: true });
  if (!created.count) return;
  await tx.user.update({ where: { id: user.id }, data: { activityVersion: { increment: 1 } } });
  // Freeze eligibility now. Enabling push or registering later never sends a backlog.
  if (!user.pushEnabled) return;
  const devices = await tx.pushDevice.findMany({ where: { userId: user.id, revokedAt: null, permission: 'GRANTED', tokenEnvelope: { not: null },
    session: { revokedAt: null, expiresAt: { gt: intent.createdAt } } }, select: { id: true, version: true } });
  if (devices.length) await tx.pushDelivery.createMany({ data: devices.map(device => ({ activityId: id, deviceId: device.id,
    deviceVersion: device.version, preferenceVersion: user.pushVersion, availableAt: intent.createdAt })), skipDuplicates: true });
}

export async function recordPartnerActivity(tx: Transaction, coupleId: string, authorUserId: string,
  value: Omit<ActivityIntent, 'recipientUserId' | 'coupleId'>) {
  const partner = await tx.membership.findFirst({ where: { coupleId, userId: { not: authorUserId }, endedAt: null }, select: { userId: true } });
  if (partner) await recordActivity(tx, { ...value, coupleId, recipientUserId: partner.userId });
}

/** Remove references at logical denial, before physical content cascades. */
export async function purgeActivities(tx: Transaction, where: Prisma.ActivityWhereInput) {
  const recipients = await tx.activity.findMany({ where, distinct: ['recipientUserId'], select: { recipientUserId: true } });
  if (recipients.length) {
    // Cascading Activity deletion also locks delivery rows. Coordinate that
    // cascade with late provider callbacks, after canonical domain/user locks.
    await lockUsers(tx, recipients.map(row => row.recipientUserId));
    const devices = await tx.pushDelivery.findMany({ where: { activity: where }, distinct: ['deviceId'], select: { deviceId: true }, orderBy: { deviceId: 'asc' } });
    for (const device of devices) await lock(tx, `push-device:${device.deviceId}`);
  }
  await tx.activity.deleteMany({ where });
  if (recipients.length) await tx.user.updateMany({ where: { id: { in: recipients.map(row => row.recipientUserId) } }, data: { activityVersion: { increment: 1 } } });
}

export async function revokeSessionDevices(tx: Transaction, sessionId: string, time: Date) {
  // Caller holds Session FOR UPDATE. Sorted device gates also serialize late
  // provider callbacks, which do not retain a session lock during network I/O.
  const devices = await tx.pushDevice.findMany({ where: { sessionId }, select: { id: true }, orderBy: { id: 'asc' } });
  for (const device of devices) await lock(tx, `push-device:${device.id}`);
  for (const device of devices) {
    await tx.pushDelivery.updateMany({ where: { deviceId: device.id, state: { in: ['PENDING', 'SUBMITTING', 'EXPO_ACCEPTED'] } },
      data: { state: 'CANCELLED', leaseId: null, leaseUntil: null } });
    await tx.pushDevice.updateMany({ where: { id: device.id, sessionId, revokedAt: null }, data: { revokedAt: time, tokenEnvelope: null, tokenDigest: null, version: { increment: 1 } } });
  }
}
