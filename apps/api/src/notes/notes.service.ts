import { Injectable } from '@nestjs/common';
import { coherentSchedule, type AuthorNoteCard, type AuthorNoteResponse, type CreateNoteInput, type DiscussionResponse, type ListNotesInput, type NoteCardResponse, type NoteResponse, type NotesPage, type ScheduleNoteInput, type ShareNoteInput, type UpdateNoteInput } from '@unsaid/contracts';
import type { Prisma } from '../generated/prisma/client.js';
import type { AuthenticatedRequest } from '../auth/auth.guard.js';
import { AuthConfig } from '../auth/auth-config.js';
import { IdempotencyService } from '../auth/idempotency.service.js';
import { DomainError } from '../common/domain-error.js';
import { DatabaseService } from '../database/database.service.js';
import { now, transaction, type Transaction } from '../database/transactions.js';
import { effectiveVisibility, noteCard } from './note-projection.js';
import { requireNotesAccess } from './note-access.js';
import { enqueueNoteChange } from './note-outbox.service.js';
import { recordPartnerActivity } from '../notifications/activity-effects.js';

type Actor = AuthenticatedRequest['auth'];
// Keep the delivered strict V3.03 wire shape readable while new native builds
// are prepared. New clients obtain OPEN/0 from contract defaults and obtain the
// authoritative sequence from /messages; authorization always runs on the API.
type DiscussionWireResponse = Omit<DiscussionResponse, 'discussion'> & {
  discussion: Omit<DiscussionResponse['discussion'], 'state' | 'lastSequence'>;
};
// Partial deletion must fail closed. A stale job can never reconstruct the
// deliberately removed discussion, even if its note awaits physical cleanup.
const availableNotes = { OR: [{ visibility: 'PRIVATE' }, { discussion: { is: { state: 'OPEN' } } }] } satisfies Prisma.NoteWhereInput;
const metadata = {
  id: true, authorUserId: true, version: true, visibility: true, createdAt: true, updatedAt: true,
  revealAt: true, discussion: { select: { id: true, state: true } },
  shareRequest: { select: { createdAt: true } },
} satisfies Prisma.NoteSelect;

@Injectable()
export class NotesService {
  constructor(private readonly database: DatabaseService, private readonly config: AuthConfig,
    private readonly idempotency: IdempotencyService) {}

  private async envelope(tx: Transaction, coupleId: string, time?: Date) {
    const couple = await tx.couple.findUniqueOrThrow({ where: { id: coupleId }, select: { notesVersion: true } });
    return { coupleId, version: couple.notesVersion, serverNow: (time ?? await now(tx)).toISOString() };
  }

  private async authorResponse(tx: Transaction, userId: string, coupleId: string, noteId: string): Promise<AuthorNoteResponse> {
    const note = await tx.note.findFirst({ where: { id: noteId, coupleId, authorUserId: userId }, select: { ...metadata, content: true } });
    if (!note || (note.visibility !== 'PRIVATE' && (!note.discussion || note.discussion.state !== 'OPEN'))) throw new DomainError('NOTE_UNAVAILABLE', 404);
    const receipt = await tx.noteCreationReceipt.findFirst({ where: { noteId, authorUserId: userId }, select: { key: true } });
    const time = await now(tx);
    const card = noteCard(note, userId, time, note.content, receipt?.key) as AuthorNoteCard;
    return { ...await this.envelope(tx, coupleId, time), note: { ...card, content: note.content } };
  }

  list(actor: Actor, coupleId: string, input: ListNotesInput): Promise<NotesPage> {
    return transaction(this.database.client, async (tx) => {
      await requireNotesAccess(tx, actor, coupleId, false);
      const before = input.cursor ? await tx.note.findFirst({ where: { id: input.cursor, coupleId, AND: [availableNotes] }, select: { id: true, createdAt: true } }) : null;
      if (input.cursor && !before) throw new DomainError('NOTE_UNAVAILABLE', 404);
      const notes = await tx.note.findMany({
        where: { coupleId, AND: [availableNotes], ...(before ? { OR: [{ createdAt: { lt: before.createdAt } }, { createdAt: before.createdAt, id: { lt: before.id } }] } : {}) },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: input.limit + 1, select: metadata,
      });
      const page = notes.slice(0, input.limit);
      const time = await now(tx);
      // Hidden partner text is excluded even from the ORM content query.
      const contents = await tx.note.findMany({ where: { id: { in: page.map((note) => note.id) }, coupleId,
        OR: [{ authorUserId: actor.userId }, { visibility: { in: ['SCHEDULED', 'SHARED'] }, revealAt: { lte: time } }],
      }, select: { id: true, content: true } });
      const ownContents = new Map(contents.map((note) => [note.id, note.content]));
      const receipts = await tx.noteCreationReceipt.findMany({ where: { authorUserId: actor.userId, noteId: { in: contents.map((note) => note.id) } }, select: { noteId: true, key: true } });
      const ownOperations = new Map(receipts.map((receipt) => [receipt.noteId, receipt.key]));
      return { ...await this.envelope(tx, coupleId, time), items: page.map((note) => noteCard(note, actor.userId, time, ownContents.get(note.id), ownOperations.get(note.id))),
        nextCursor: notes.length > input.limit ? page.at(-1)!.id : null };
    });
  }

  read(actor: Actor, coupleId: string, noteId: string): Promise<NoteResponse> {
    return transaction(this.database.client, async (tx) => {
      await requireNotesAccess(tx, actor, coupleId, false);
      return this.noteResponse(tx, actor.userId, coupleId, noteId);
    });
  }

  create(actor: Actor, coupleId: string, input: CreateNoteInput, key: string): Promise<AuthorNoteResponse> {
    return transaction(this.database.client, async (tx) => {
      await requireNotesAccess(tx, actor, coupleId, true);
      const body = { coupleId, ...input };
      const requestDigest = this.config.crypto.digest('note-create', JSON.stringify(body));
      const receipt = await tx.noteCreationReceipt.findUnique({ where: { authorUserId_key: { authorUserId: actor.userId, key } } });
      // A mobile outbox may resume long after the one-hour response cache has
      // expired but before its cleanup. The durable receipt is authoritative;
      // it grants no access and never re-creates a purged note.
      if (receipt) {
        if (!this.config.crypto.matches(receipt.requestDigest, requestDigest)) throw new DomainError('IDEMPOTENCY_CONFLICT', 409);
        return this.authorResponse(tx, actor.userId, coupleId, receipt.noteId);
      }
      const result = await this.idempotency.run(tx, `note-create:${actor.userId}`, key, body, async () => {
        const note = await tx.note.create({ data: { coupleId, authorUserId: actor.userId, content: input.content } });
        await enqueueNoteChange(tx, coupleId, note.id, await now(tx));
        await tx.noteCreationReceipt.create({ data: { authorUserId: actor.userId, key, noteId: note.id, requestDigest } });
        await tx.couple.update({ where: { id: coupleId }, data: { notesVersion: { increment: 1 } } });
        await recordPartnerActivity(tx, coupleId, actor.userId, { kind: 'NOTE_DEPOSITED', sourceKey: `deposit:${note.id}`, noteId: note.id, createdAt: note.createdAt });
        return { noteId: note.id };
      });
      // A receipt is never a permission or a snapshot of private content. This
      // lookup also denies retries after purge, even after the TTL cache is gone.
      return this.authorResponse(tx, actor.userId, coupleId, result.noteId);
    });
  }

  update(actor: Actor, coupleId: string, noteId: string, input: UpdateNoteInput, key: string): Promise<AuthorNoteResponse> {
    return transaction(this.database.client, async (tx) => {
      await requireNotesAccess(tx, actor, coupleId, true);
      const note = await tx.note.findFirst({ where: { id: noteId, coupleId }, select: metadata });
      if (!note || (note.visibility !== 'PRIVATE' && (!note.discussion || note.discussion.state !== 'OPEN'))) throw new DomainError('NOTE_UNAVAILABLE', 404);
      if (note.authorUserId !== actor.userId) throw new DomainError('NOTE_ACTION_FORBIDDEN', 403);
      await this.idempotency.run(tx, `note-update:${actor.userId}`, key, { coupleId, noteId, ...input }, async () => {
        if (note.visibility !== 'PRIVATE') throw new DomainError('NOTE_NOT_EDITABLE', 409);
        if (note.version !== input.expectedVersion) throw new DomainError('NOTE_VERSION_CONFLICT', 409);
        await tx.note.update({ where: { id: noteId }, data: { content: input.content, version: { increment: 1 } } });
        await enqueueNoteChange(tx, coupleId, noteId, await now(tx));
        await tx.couple.update({ where: { id: coupleId }, data: { notesVersion: { increment: 1 } } });
        return { applied: true };
      });
      return this.authorResponse(tx, actor.userId, coupleId, noteId);
    });
  }

  requestShare(actor: Actor, coupleId: string, noteId: string, key: string): Promise<NoteCardResponse> {
    return transaction(this.database.client, async (tx) => {
      await requireNotesAccess(tx, actor, coupleId, true);
      const note = await tx.note.findFirst({ where: { id: noteId, coupleId }, select: metadata });
      if (!note || (note.visibility !== 'PRIVATE' && (!note.discussion || note.discussion.state !== 'OPEN'))) throw new DomainError('NOTE_UNAVAILABLE', 404);
      if (note.authorUserId === actor.userId) throw new DomainError('NOTE_ACTION_FORBIDDEN', 403);
      await this.idempotency.run(tx, `note-request:${actor.userId}`, key, { coupleId, noteId }, async () => {
        if (effectiveVisibility(note, await now(tx)) === 'SHARED') throw new DomainError('NOTE_NOT_EDITABLE', 409);
        if (!note.shareRequest) {
          await tx.noteShareRequest.create({ data: { noteId, coupleId, requesterUserId: actor.userId } });
          await enqueueNoteChange(tx, coupleId, noteId, await now(tx));
          await tx.couple.update({ where: { id: coupleId }, data: { notesVersion: { increment: 1 } } });
          await recordPartnerActivity(tx, coupleId, actor.userId, { kind: 'SHARE_REQUESTED', sourceKey: `share-request:${noteId}`, noteId, createdAt: await now(tx) });
        }
        return { applied: true };
      });
      const current = await tx.note.findFirst({ where: { id: noteId, coupleId }, select: metadata });
      if (!current) throw new DomainError('NOTE_UNAVAILABLE', 404);
      const time = await now(tx);
      const shared = effectiveVisibility(current, time) === 'SHARED'
        ? await tx.note.findUniqueOrThrow({ where: { id: noteId }, select: { content: true } }) : null;
      return { ...await this.envelope(tx, coupleId, time), note: noteCard(current, actor.userId, time, shared?.content) };
    });
  }

  private async noteResponse(tx: Transaction, userId: string, coupleId: string, noteId: string): Promise<NoteResponse> {
    const note = await tx.note.findFirst({ where: { id: noteId, coupleId }, select: metadata });
    if (!note || (note.visibility !== 'PRIVATE' && (!note.discussion || note.discussion.state !== 'OPEN'))) throw new DomainError('NOTE_UNAVAILABLE', 404);
    const time = await now(tx);
    if (note.authorUserId !== userId && effectiveVisibility(note, time) !== 'SHARED') throw new DomainError('NOTE_UNAVAILABLE', 404);
    const content = await tx.note.findUniqueOrThrow({ where: { id: noteId }, select: { content: true } });
    const receipt = note.authorUserId === userId
      ? await tx.noteCreationReceipt.findFirst({ where: { noteId, authorUserId: userId }, select: { key: true } }) : null;
    const card = noteCard(note, userId, time, content.content, receipt?.key);
    if (card.ownership === 'PARTNER' && card.visibility !== 'SHARED') throw new DomainError('NOTE_UNAVAILABLE', 404);
    return { ...await this.envelope(tx, coupleId, time), note: { ...card, content: content.content } };
  }

  discussion(actor: Actor, coupleId: string, discussionId: string): Promise<DiscussionWireResponse> {
    return transaction(this.database.client, async (tx) => {
      await requireNotesAccess(tx, actor, coupleId, false);
      const discussion = await tx.discussion.findFirst({ where: { id: discussionId, coupleId }, include: { note: { select: metadata } } });
      const time = await now(tx);
      if (!discussion || discussion.state !== 'OPEN' || discussion.openedAt > time || effectiveVisibility(discussion.note, time) !== 'SHARED') {
        throw new DomainError('DISCUSSION_UNAVAILABLE', 404);
      }
      const response = await this.noteResponse(tx, actor.userId, coupleId, discussion.noteId);
      return { coupleId, version: response.version, serverNow: response.serverNow, discussion: {
        id: discussion.id, noteId: discussion.noteId, createdAt: discussion.createdAt.toISOString(),
        openedAt: discussion.openedAt.toISOString(), note: response.note,
      } };
    });
  }

  share(actor: Actor, coupleId: string, noteId: string, input: ShareNoteInput, key: string) {
    return this.commitSharing(actor, coupleId, noteId, input, key, 'SHARE');
  }

  schedule(actor: Actor, coupleId: string, noteId: string, input: ScheduleNoteInput, key: string) {
    return this.commitSharing(actor, coupleId, noteId, input, key, 'SCHEDULE');
  }

  private commitSharing(actor: Actor, coupleId: string, noteId: string, input: ShareNoteInput | ScheduleNoteInput,
    key: string, kind: 'SHARE' | 'SCHEDULE'): Promise<AuthorNoteResponse> {
    return transaction(this.database.client, async (tx) => {
      await requireNotesAccess(tx, actor, coupleId, true);
      const note = await tx.note.findFirst({ where: { id: noteId, coupleId }, select: {
        ...metadata, sharingKey: true, sharingRequestDigest: true,
      } });
      if (!note || (note.visibility !== 'PRIVATE' && (!note.discussion || note.discussion.state !== 'OPEN'))) throw new DomainError('NOTE_UNAVAILABLE', 404);
      if (note.authorUserId !== actor.userId) throw new DomainError('NOTE_ACTION_FORBIDDEN', 403);
      const body = { coupleId, noteId, kind, ...input };
      const digest = this.config.crypto.digest('note-sharing', JSON.stringify(body));
      // Durable on the note: an acknowledged-late schedule still resolves after
      // generic cache expiry. A purged note is never recreated by this receipt.
      if (note.sharingKey === key) {
        if (!note.sharingRequestDigest || !this.config.crypto.matches(note.sharingRequestDigest, digest)) throw new DomainError('IDEMPOTENCY_CONFLICT', 409);
        return this.authorResponse(tx, actor.userId, coupleId, noteId);
      }
      const reused = await tx.note.findUnique({ where: { authorUserId_sharingKey: { authorUserId: actor.userId, sharingKey: key } }, select: { id: true } });
      if (reused) throw new DomainError('IDEMPOTENCY_CONFLICT', 409);
      await this.idempotency.run(tx, `note-sharing:${actor.userId}`, key, body, async () => {
        if (note.visibility !== 'PRIVATE' || note.discussion) throw new DomainError('NOTE_NOT_SHAREABLE', 409);
        if (note.version !== input.expectedVersion) throw new DomainError('NOTE_VERSION_CONFLICT', 409);
        const time = await now(tx);
        const schedule = kind === 'SCHEDULE' ? input as ScheduleNoteInput : null;
        if (schedule && !coherentSchedule(schedule)) throw new DomainError('SCHEDULE_TIME_INVALID', 400);
        const revealAt = schedule ? new Date(schedule.revealAt) : time;
        if (schedule && revealAt <= time) throw new DomainError('SCHEDULE_NOT_FUTURE', 409);
        const discussion = await tx.discussion.create({ data: { noteId, coupleId, openedAt: revealAt } });
        await tx.note.update({ where: { id: noteId }, data: {
          visibility: schedule ? 'SCHEDULED' : 'SHARED', revealAt, sharedAt: schedule ? null : time,
          scheduledLocalDateTime: schedule?.localDateTime ?? null, scheduledTimeZone: schedule?.timeZone ?? null,
          scheduledOffsetMinutes: schedule?.offsetMinutes ?? null, sharingKey: key, sharingRequestDigest: digest,
          updatedAt: note.updatedAt,
        } });
        await tx.couple.update({ where: { id: coupleId }, data: { notesVersion: { increment: 1 } } });
        if (!schedule) await tx.noteShareRequest.updateMany({ where: { noteId, resolvedAt: null }, data: { resolvedAt: time } });
        await enqueueNoteChange(tx, coupleId, noteId, time);
        if (schedule) await tx.noteOutbox.create({ data: {
          coupleId, noteId, discussionId: discussion.id, kind: 'REVEAL', dueAt: revealAt, availableAt: time,
        } });
        if (!schedule) await recordPartnerActivity(tx, coupleId, actor.userId, { kind: 'NOTE_REVEALED', sourceKey: `reveal:${noteId}`, noteId, discussionId: discussion.id, createdAt: time });
        return { noteId };
      });
      return this.authorResponse(tx, actor.userId, coupleId, noteId);
    });
  }
}
