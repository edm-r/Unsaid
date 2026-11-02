import { Injectable } from '@nestjs/common';
import type { AuthorNoteCard, AuthorNoteResponse, CreateNoteInput, ListNotesInput, NoteCardResponse, NotesPage, UpdateNoteInput } from '@unsaid/contracts';
import type { Prisma } from '../generated/prisma/client.js';
import type { AuthenticatedRequest } from '../auth/auth.guard.js';
import { AuthConfig } from '../auth/auth-config.js';
import { IdempotencyService } from '../auth/idempotency.service.js';
import { DomainError } from '../common/domain-error.js';
import { DatabaseService } from '../database/database.service.js';
import { now, transaction, type Transaction } from '../database/transactions.js';
import { noteCard } from './note-projection.js';

type Actor = AuthenticatedRequest['auth'];
const metadata = {
  id: true, authorUserId: true, version: true, visibility: true, createdAt: true, updatedAt: true,
  shareRequest: { select: { createdAt: true } },
} satisfies Prisma.NoteSelect;

@Injectable()
export class NotesService {
  constructor(private readonly database: DatabaseService, private readonly config: AuthConfig,
    private readonly idempotency: IdempotencyService) {}

  private async requireAccess(tx: Transaction, actor: Actor, coupleId: string, writing: boolean) {
    // Coordinate with logout and future separation. Access is rechecked inside
    // the transaction, including cache replays, before any private projection.
    await tx.$queryRaw`SELECT id FROM "Session" WHERE id = ${actor.sessionId}::uuid FOR SHARE`;
    const session = await tx.session.findUnique({ where: { id: actor.sessionId }, select: { userId: true, revokedAt: true, expiresAt: true } });
    const time = await now(tx);
    if (!session || session.userId !== actor.userId || session.revokedAt || session.expiresAt <= time) {
      throw new DomainError('SESSION_REVOKED', 401);
    }
    if (writing) await tx.$queryRaw`SELECT id FROM "Couple" WHERE id = ${coupleId}::uuid FOR UPDATE`;
    else await tx.$queryRaw`SELECT id FROM "Couple" WHERE id = ${coupleId}::uuid FOR SHARE`;
    const couple = await tx.couple.findUnique({ where: { id: coupleId }, include: { memberships: true, nicknames: true } });
    const members = couple?.memberships.filter((member) => !member.endedAt) ?? [];
    if (!couple || couple.status === 'ENDED' || couple.endedAt || !members.some((member) => member.userId === actor.userId)) {
      throw new DomainError('COUPLE_ACCESS_REVOKED', 403);
    }
    if (couple.status !== 'ACTIVE' || members.length !== 2 || couple.nicknames.length !== 2
      || !members.every((member) => couple.nicknames.some((name) => name.authorUserId === member.userId
        && name.targetUserId !== member.userId && members.some((target) => target.userId === name.targetUserId)))) {
      throw new DomainError('COUPLE_NOT_READY', 403);
    }
    return couple;
  }

  private async envelope(tx: Transaction, coupleId: string) {
    const couple = await tx.couple.findUniqueOrThrow({ where: { id: coupleId }, select: { notesVersion: true } });
    return { coupleId, version: couple.notesVersion, serverNow: (await now(tx)).toISOString() };
  }

  private async authorResponse(tx: Transaction, userId: string, coupleId: string, noteId: string): Promise<AuthorNoteResponse> {
    const note = await tx.note.findFirst({ where: { id: noteId, coupleId, authorUserId: userId }, select: { ...metadata, content: true } });
    if (!note) throw new DomainError('NOTE_UNAVAILABLE', 404);
    const receipt = await tx.noteCreationReceipt.findFirst({ where: { noteId, authorUserId: userId }, select: { key: true } });
    const card = noteCard(note, userId, note.content, receipt?.key) as AuthorNoteCard;
    return { ...await this.envelope(tx, coupleId), note: { ...card, content: note.content } };
  }

  list(actor: Actor, coupleId: string, input: ListNotesInput): Promise<NotesPage> {
    return transaction(this.database.client, async (tx) => {
      await this.requireAccess(tx, actor, coupleId, false);
      const before = input.cursor ? await tx.note.findFirst({ where: { id: input.cursor, coupleId }, select: { id: true, createdAt: true } }) : null;
      if (input.cursor && !before) throw new DomainError('NOTE_UNAVAILABLE', 404);
      const notes = await tx.note.findMany({
        where: { coupleId, ...(before ? { OR: [{ createdAt: { lt: before.createdAt } }, { createdAt: before.createdAt, id: { lt: before.id } }] } : {}) },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: input.limit + 1, select: metadata,
      });
      const page = notes.slice(0, input.limit);
      // Even the ORM query for snippets is restricted to the authenticated author.
      const contents = await tx.note.findMany({ where: { id: { in: page.map((note) => note.id) }, coupleId, authorUserId: actor.userId }, select: { id: true, content: true } });
      const ownContents = new Map(contents.map((note) => [note.id, note.content]));
      const receipts = await tx.noteCreationReceipt.findMany({ where: { authorUserId: actor.userId, noteId: { in: contents.map((note) => note.id) } }, select: { noteId: true, key: true } });
      const ownOperations = new Map(receipts.map((receipt) => [receipt.noteId, receipt.key]));
      return { ...await this.envelope(tx, coupleId), items: page.map((note) => noteCard(note, actor.userId, ownContents.get(note.id), ownOperations.get(note.id))),
        nextCursor: notes.length > input.limit ? page.at(-1)!.id : null };
    });
  }

  read(actor: Actor, coupleId: string, noteId: string): Promise<AuthorNoteResponse> {
    return transaction(this.database.client, async (tx) => {
      await this.requireAccess(tx, actor, coupleId, false);
      return this.authorResponse(tx, actor.userId, coupleId, noteId);
    });
  }

  create(actor: Actor, coupleId: string, input: CreateNoteInput, key: string): Promise<AuthorNoteResponse> {
    return transaction(this.database.client, async (tx) => {
      await this.requireAccess(tx, actor, coupleId, true);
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
        await tx.noteCreationReceipt.create({ data: { authorUserId: actor.userId, key, noteId: note.id, requestDigest } });
        await tx.couple.update({ where: { id: coupleId }, data: { notesVersion: { increment: 1 } } });
        return { noteId: note.id };
      });
      // A receipt is never a permission or a snapshot of private content. This
      // lookup also denies retries after purge, even after the TTL cache is gone.
      return this.authorResponse(tx, actor.userId, coupleId, result.noteId);
    });
  }

  update(actor: Actor, coupleId: string, noteId: string, input: UpdateNoteInput, key: string): Promise<AuthorNoteResponse> {
    return transaction(this.database.client, async (tx) => {
      await this.requireAccess(tx, actor, coupleId, true);
      const note = await tx.note.findFirst({ where: { id: noteId, coupleId }, select: metadata });
      if (!note) throw new DomainError('NOTE_UNAVAILABLE', 404);
      if (note.authorUserId !== actor.userId) throw new DomainError('NOTE_ACTION_FORBIDDEN', 403);
      if (note.visibility !== 'PRIVATE') throw new DomainError('NOTE_NOT_EDITABLE', 409);
      await this.idempotency.run(tx, `note-update:${actor.userId}`, key, { coupleId, noteId, ...input }, async () => {
        if (note.version !== input.expectedVersion) throw new DomainError('NOTE_VERSION_CONFLICT', 409);
        await tx.note.update({ where: { id: noteId }, data: { content: input.content, version: { increment: 1 } } });
        await tx.couple.update({ where: { id: coupleId }, data: { notesVersion: { increment: 1 } } });
        return { applied: true };
      });
      return this.authorResponse(tx, actor.userId, coupleId, noteId);
    });
  }

  requestShare(actor: Actor, coupleId: string, noteId: string, key: string): Promise<NoteCardResponse> {
    return transaction(this.database.client, async (tx) => {
      await this.requireAccess(tx, actor, coupleId, true);
      const note = await tx.note.findFirst({ where: { id: noteId, coupleId }, select: metadata });
      if (!note) throw new DomainError('NOTE_UNAVAILABLE', 404);
      if (note.authorUserId === actor.userId) throw new DomainError('NOTE_ACTION_FORBIDDEN', 403);
      if (note.visibility !== 'PRIVATE') throw new DomainError('NOTE_NOT_EDITABLE', 409);
      await this.idempotency.run(tx, `note-request:${actor.userId}`, key, { coupleId, noteId }, async () => {
        if (!note.shareRequest) {
          await tx.noteShareRequest.create({ data: { noteId, coupleId, requesterUserId: actor.userId } });
          await tx.couple.update({ where: { id: coupleId }, data: { notesVersion: { increment: 1 } } });
        }
        return { applied: true };
      });
      const current = await tx.note.findFirst({ where: { id: noteId, coupleId }, select: metadata });
      if (!current) throw new DomainError('NOTE_UNAVAILABLE', 404);
      return { ...await this.envelope(tx, coupleId), note: noteCard(current, actor.userId) };
    });
  }
}
