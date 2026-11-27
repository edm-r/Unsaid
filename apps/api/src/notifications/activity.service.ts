import { Injectable } from '@nestjs/common';
import type { Activity as ActivityWire, ActivityDestination, ActivityPage, ActivityReadResponse, ActivityOpenResponse, ListActivityInput } from '@unsaid/contracts';
import type { Activity } from '../generated/prisma/client.js';
import type { AuthenticatedRequest } from '../auth/auth.guard.js';
import { requireCoupleSession } from '../couples/couple-session.js';
import { userSeparationPending } from '../couples/separation-barrier.js';
import { DomainError } from '../common/domain-error.js';
import { DatabaseService } from '../database/database.service.js';
import { now, transaction, type Transaction } from '../database/transactions.js';
import { activityAccessible, visibleActivities } from './activity-access.js';

type Actor = AuthenticatedRequest['auth'];
export function activityProjection(row: Activity): ActivityWire {
  return { id: row.id, kind: row.kind, createdAt: row.createdAt.toISOString(), readAt: row.readAt?.toISOString() ?? null };
}
@Injectable()
export class ActivityService {
  constructor(private readonly database: DatabaseService) {}
  private async authorize(tx: Transaction, actor: Actor) {
    const time = await requireCoupleSession(tx, actor);
    if (userSeparationPending(actor.userId)) throw new DomainError('SERVICE_UNAVAILABLE', 503);
    // Preserve session -> couple -> user ordering used by business writers.
    await tx.$queryRaw`SELECT c.id FROM "Couple" c JOIN "Membership" m ON m."coupleId" = c.id WHERE m."userId" = ${actor.userId}::uuid AND m."endedAt" IS NULL FOR SHARE OF c`;
    const user = await tx.user.findUniqueOrThrow({ where: { id: actor.userId } });
    return { time, user };
  }
  list(actor: Actor, input: ListActivityInput): Promise<ActivityPage> {
    return transaction(this.database.client, async tx => {
      const { time, user } = await this.authorize(tx, actor);
      const where = visibleActivities(actor.userId, user.invitationEpoch, time);
      const cursor = input.cursor ? await tx.activity.findFirst({ where: { id: input.cursor, AND: [where] } }) : null;
      if (input.cursor && !cursor) throw new DomainError('ACTIVITY_UNAVAILABLE', 404);
      const candidates = await tx.activity.findMany({ where: { AND: [where, ...(cursor ? [{ OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }] }] : [])] },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: input.limit + 1 });
      // Pending ledger barriers live outside SQL during the narrow S3/SQL handoff.
      for (const row of candidates) if (!await activityAccessible(tx, row, time)) throw new DomainError('SERVICE_UNAVAILABLE', 503);
      const rows = candidates.slice(0, input.limit);
      return { items: rows.map(activityProjection), unreadCount: await tx.activity.count({ where: { AND: [where], readAt: null } }),
        revision: user.activityVersion, nextCursor: candidates.length > input.limit ? rows.at(-1)!.id : null, serverNow: time.toISOString() };
    });
  }
  private async owned(tx: Transaction, actor: Actor, id: string, time: Date) {
    const row = await tx.activity.findFirst({ where: { id, recipientUserId: actor.userId } });
    if (!row || !await activityAccessible(tx, row, time)) throw new DomainError('ACTIVITY_UNAVAILABLE', 404);
    return row;
  }
  read(actor: Actor, id: string): Promise<ActivityReadResponse> {
    return transaction(this.database.client, async tx => {
      const { time } = await this.authorize(tx, actor); const row = await this.owned(tx, actor, id, time);
      // owned() acquires the resource's domain locks first. User must then
      // precede Activity, including solo END reads racing a new acceptance.
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${actor.userId}::uuid FOR UPDATE`;
      const updated = await tx.activity.updateMany({ where: { id, recipientUserId: actor.userId, readAt: null }, data: { readAt: time } });
      if (updated.count) await tx.user.update({ where: { id: actor.userId }, data: { activityVersion: { increment: 1 } } });
      const user = await tx.user.findUniqueOrThrow({ where: { id: actor.userId }, select: { activityVersion: true } });
      return { activity: activityProjection({ ...row, readAt: row.readAt ?? time }), revision: user.activityVersion, serverNow: time.toISOString() };
    });
  }
  open(actor: Actor, id: string): Promise<ActivityOpenResponse> {
    return transaction(this.database.client, async tx => {
      const { time } = await this.authorize(tx, actor); const row = await this.owned(tx, actor, id, time);
      let destination: ActivityDestination = { screen: 'CONNECTION' };
      if (row.coupleId && row.kind !== 'INVITATION_ACCEPTED') {
        // A formerly private-note activity may now lead to its revealed thread.
        const thread = row.noteId ? await tx.discussion.findFirst({ where: { noteId: row.noteId, coupleId: row.coupleId, state: 'OPEN', openedAt: { lte: time } },
          include: { note: { select: { visibility: true, revealAt: true } } } }) : null;
        destination = thread && thread.note.visibility !== 'PRIVATE' && thread.note.revealAt && thread.note.revealAt <= time
          ? { screen: 'DISCUSSION', coupleId: row.coupleId, discussionId: thread.id } : { screen: 'SPACE', coupleId: row.coupleId };
      } else if (row.kind === 'INVITATION_ACCEPTED' && row.coupleId) {
        const couple = await tx.couple.findUnique({ where: { id: row.coupleId }, select: { status: true } });
        if (couple?.status === 'ACTIVE') destination = { screen: 'SPACE', coupleId: row.coupleId };
      }
      return { destination, serverNow: (await now(tx)).toISOString() };
    });
  }
}
