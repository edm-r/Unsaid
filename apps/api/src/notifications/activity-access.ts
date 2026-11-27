import type { Activity, Prisma } from '../generated/prisma/client.js';
import type { Transaction } from '../database/transactions.js';
import { deletionPending } from '../discussions/deletion-barrier.js';
import { separationPending, userSeparationPending } from '../couples/separation-barrier.js';

export function visibleActivities(userId: string, accountEpoch: number, time: Date): Prisma.ActivityWhereInput {
  return { recipientUserId: userId, OR: [
    { kind: 'COUPLE_ENDED', accountEpoch, recipient: { memberships: { none: { endedAt: null } } } },
    { kind: { not: 'COUPLE_ENDED' }, couple: { endedAt: null, status: { not: 'ENDED' }, memberships: { some: { userId, endedAt: null } } },
      AND: [
        { OR: [{ kind: 'INVITATION_ACCEPTED' }, { couple: { status: 'ACTIVE' } }] },
        { OR: [{ noteId: null }, { note: { OR: [{ visibility: 'PRIVATE' }, { discussion: { state: 'OPEN' } }] } }] },
        { OR: [{ discussionId: null }, { discussion: { state: 'OPEN', openedAt: { lte: time } } }] },
      ] },
  ] };
}

/** Also used by the worker. No provider payload is an authorization. */
export async function activityAccessible(tx: Transaction, activity: Activity, time: Date): Promise<boolean> {
  if (userSeparationPending(activity.recipientUserId)) return false;
  if (activity.coupleId) {
    await tx.$queryRaw`SELECT id FROM "Couple" WHERE id = ${activity.coupleId}::uuid FOR SHARE`;
    if (separationPending(activity.coupleId) || deletionPending(activity.coupleId)) return false;
    if (activity.discussionId) await tx.$queryRaw`SELECT id FROM "Discussion" WHERE id = ${activity.discussionId}::uuid FOR SHARE`;
  }
  const user = await tx.user.findUnique({ where: { id: activity.recipientUserId }, select: { invitationEpoch: true } });
  if (!user) return false;
  return !!await tx.activity.findFirst({ where: { id: activity.id, AND: [visibleActivities(activity.recipientUserId, user.invitationEpoch, time)] }, select: { id: true } });
}
