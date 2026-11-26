import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import { now, transaction, type Transaction } from '../database/transactions.js';
import { readyCouple } from './note-access.js';
import { recordActivity } from '../notifications/activity-effects.js';

export async function enqueueNoteChange(tx: Transaction, coupleId: string, noteId: string, time: Date) {
  await tx.noteOutbox.create({ data: { coupleId, noteId, kind: 'CHANGE', dueAt: time, availableAt: time } });
}

@Injectable()
export class NoteOutboxService {
  constructor(private readonly database: DatabaseService) {}

  /** DB commit precedes publish; a repeated publish never repeats the transition. */
  async process(eventId: string): Promise<{ coupleId: string; version: number } | null> {
    const identity = await this.database.client.noteOutbox.findUnique({ where: { id: eventId }, select: { coupleId: true } });
    if (!identity) return null;
    return transaction(this.database.client, async (tx) => {
      // Same lock order as HTTP mutations. A queued event is not an authority.
      await tx.$queryRaw`SELECT id FROM "Couple" WHERE id = ${identity.coupleId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "NoteOutbox" WHERE id = ${eventId}::uuid FOR UPDATE`;
      const event = await tx.noteOutbox.findUnique({ where: { id: eventId }, include: { note: { select: { id: true, authorUserId: true, visibility: true, revealAt: true, updatedAt: true, discussion: { select: { id: true, state: true } } } } } });
      if (!event || event.completedAt) return null;
      const time = await now(tx);
      if (event.dueAt > time) return null;
      const couple = await tx.couple.findUnique({ where: { id: event.coupleId }, include: { memberships: true, nicknames: true } });
      const note = event.note;
      if ((note.visibility !== 'PRIVATE' && !note.discussion) || note.discussion?.state === 'DELETING' || !readyCouple(couple) || !couple.memberships.some((member) => member.userId === note.authorUserId && !member.endedAt)
        || (event.kind === 'REVEAL' && (!note.discussion || note.discussion.id !== event.discussionId
          || !note.revealAt || note.revealAt.getTime() !== event.dueAt.getTime() || note.visibility === 'PRIVATE'))) {
        await tx.noteOutbox.update({ where: { id: event.id }, data: { completedAt: time, leaseId: null, leaseUntil: null } });
        return null;
      }
      if (event.kind === 'REVEAL' && note.visibility === 'SCHEDULED') {
        await tx.note.update({ where: { id: note.id }, data: { visibility: 'SHARED', sharedAt: note.revealAt, updatedAt: note.updatedAt } });
        await tx.noteShareRequest.updateMany({ where: { noteId: note.id, resolvedAt: null }, data: { resolvedAt: note.revealAt } });
        await tx.couple.update({ where: { id: couple.id }, data: { notesVersion: { increment: 1 } } });
        for (const member of [...couple.memberships].filter(member => !member.endedAt).sort((a, b) => a.userId.localeCompare(b.userId))) {
          await recordActivity(tx, { recipientUserId: member.userId, kind: 'NOTE_REVEALED', sourceKey: `reveal:${note.id}`,
            coupleId: couple.id, noteId: note.id, discussionId: note.discussion!.id, createdAt: note.revealAt! });
        }
      }
      const current = await tx.couple.findUniqueOrThrow({ where: { id: event.coupleId }, select: { notesVersion: true } });
      return { coupleId: event.coupleId, version: current.notesVersion };
    });
  }

  async markCompleted(eventId: string): Promise<void> {
    await transaction(this.database.client, async (tx) => {
      await tx.noteOutbox.updateMany({ where: { id: eventId, completedAt: null }, data: { completedAt: await now(tx), leaseId: null, leaseUntil: null } });
    });
  }
}
