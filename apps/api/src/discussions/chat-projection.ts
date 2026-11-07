import type { ChatMessage } from '@unsaid/contracts';
import type { Prisma } from '../generated/prisma/client.js';

export const messageSelection = { id: true, discussionId: true, authorUserId: true, operationId: true,
  sequence: true, createdAt: true, kind: true, content: true,
  media: { select: { id: true, byteSize: true, durationMs: true, sha256: true } } } satisfies Prisma.ChatMessageSelect;
type StoredMessage = Prisma.ChatMessageGetPayload<{ select: typeof messageSelection }>;
export function messageProjection(message: StoredMessage, actorUserId: string): ChatMessage {
  const common = { id: message.id, discussionId: message.discussionId, authorUserId: message.authorUserId,
    sequence: message.sequence.toString(), createdAt: message.createdAt.toISOString() };
  const sender = message.authorUserId === actorUserId
    ? { ownership: 'AUTHOR' as const, operationId: message.operationId } : { ownership: 'PARTNER' as const };
  if (message.kind === 'TEXT' && message.content !== null) return { ...common, ...sender, kind: 'TEXT', content: message.content };
  if (message.kind !== 'VOICE' || !message.media) throw Error('Message projection unavailable');
  return { ...common, ...sender, kind: 'VOICE', voice: { ...message.media,
    contentType: 'audio/ogg', codec: 'opus', channels: 1 } };
}
