import { Injectable } from '@nestjs/common';
import type { ListMessagesInput, MessageResponse, MessagesPage, SendTextInput } from '@unsaid/contracts';
import type { AuthenticatedRequest } from '../auth/auth.guard.js';
import { AuthConfig } from '../auth/auth-config.js';
import { DomainError } from '../common/domain-error.js';
import { DatabaseService } from '../database/database.service.js';
import { now, transaction, type Transaction } from '../database/transactions.js';
import { requireDiscussionAccess } from './discussion-access.js';
import { messageProjection, messageSelection } from './chat-projection.js';
import { recordPartnerActivity } from '../notifications/activity-effects.js';

type Actor = AuthenticatedRequest['auth'];
export type AcceptedMessageInput = { kind: 'TEXT'; content: string } | { kind: 'VOICE'; mediaAssetId: string };
@Injectable()
export class ChatService {
  constructor(private readonly database: DatabaseService, private readonly config: AuthConfig) {}

  async response(tx: Transaction, actor: Actor, coupleId: string, discussionId: string, messageId: string): Promise<MessageResponse> {
    const { discussion, time } = await requireDiscussionAccess(tx, actor, coupleId, discussionId, false);
    const stored = await tx.chatMessage.findFirst({ where: { id: messageId, discussionId, coupleId }, select: messageSelection });
    if (!stored) throw new DomainError('MESSAGE_UNAVAILABLE', 404);
    return { coupleId, discussionId, serverNow: time.toISOString(), lastSequence: discussion.lastSequence.toString(),
      message: messageProjection(stored, actor.userId) };
  }

  /** Caller already holds the session/couple/discussion locks. No external I/O. */
  async accept(tx: Transaction, actor: Actor, coupleId: string, discussionId: string, input: AcceptedMessageInput,
    operationId: string, requestDigest: string): Promise<MessageResponse> {
    const receipt = await tx.messageCreationReceipt.findUnique({ where: { authorUserId_operationId: { authorUserId: actor.userId, operationId } } });
    if (receipt) {
      if (!this.config.crypto.matches(receipt.requestDigest, requestDigest)) throw new DomainError('IDEMPOTENCY_CONFLICT', 409);
      return this.response(tx, actor, coupleId, discussionId, receipt.messageId);
    }
    const discussion = await tx.discussion.update({ where: { id: discussionId }, data: { lastSequence: { increment: 1 } } });
    const message = await tx.chatMessage.create({ data: { coupleId, discussionId, authorUserId: actor.userId,
      operationId, sequence: discussion.lastSequence, createdAt: await now(tx), ...input } });
    await tx.messageCreationReceipt.create({ data: { authorUserId: actor.userId, operationId, requestDigest, messageId: message.id } });
    await tx.discussionOutbox.create({ data: { coupleId, discussionId } });
    await recordPartnerActivity(tx, coupleId, actor.userId, { kind: 'MESSAGE_RECEIVED', sourceKey: `message:${message.id}`,
      discussionId, noteId: discussion.noteId, createdAt: message.createdAt });
    return this.response(tx, actor, coupleId, discussionId, message.id);
  }

  sendText(actor: Actor, coupleId: string, discussionId: string, input: SendTextInput, operationId: string) {
    return transaction(this.database.client, async (tx) => {
      await requireDiscussionAccess(tx, actor, coupleId, discussionId, true);
      if (await tx.voiceUpload.findUnique({ where: { authorUserId_operationId: { authorUserId: actor.userId, operationId } }, select: { id: true } })) {
        throw new DomainError('IDEMPOTENCY_CONFLICT', 409);
      }
      const requestDigest = this.config.crypto.digest('chat-create', JSON.stringify({ coupleId, discussionId, ...input }));
      return this.accept(tx, actor, coupleId, discussionId, input, operationId, requestDigest);
    });
  }

  list(actor: Actor, coupleId: string, discussionId: string, input: ListMessagesInput): Promise<MessagesPage> {
    return transaction(this.database.client, async (tx) => {
      const { discussion, time } = await requireDiscussionAccess(tx, actor, coupleId, discussionId, false);
      const forward = input.after !== undefined;
      const bound = input.after ?? input.before;
      const watermark = input.through !== undefined && BigInt(input.through) < discussion.lastSequence
        ? BigInt(input.through) : discussion.lastSequence;
      const records = await tx.chatMessage.findMany({ where: { coupleId, discussionId,
        ...(bound !== undefined ? { sequence: forward ? { gt: BigInt(bound), lte: watermark } : { lt: BigInt(bound) } } : {}) },
      orderBy: { sequence: forward ? 'asc' : 'desc' }, take: input.limit + 1, select: messageSelection });
      const page = records.slice(0, input.limit);
      if (!forward) page.reverse();
      const hasMore = records.length > input.limit;
      return { coupleId, discussionId, serverNow: time.toISOString(), lastSequence: watermark.toString(),
        items: page.map((message) => messageProjection(message, actor.userId)), hasMore,
        nextBefore: !forward && hasMore ? page[0]!.sequence.toString() : null,
        nextAfter: forward && hasMore ? page.at(-1)!.sequence.toString() : null };
    });
  }
}
