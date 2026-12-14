import type { ChatMessage, MessageResponse, MessagesPage, NoteCard } from '@unsaid/contracts';
import { ApiFailure } from '@/api/client';

export const messagesKey = (generation: number, coupleId: string, discussionId: string) => ['messages', generation, coupleId, discussionId] as const;
export type MessagesData = {
  coupleId: string;
  discussionId: string;
  items: ChatMessage[];
  lastSequence: string;
  /** Highest contiguous replay boundary. An ACK may jump ahead; it never advances this cursor. */
  caughtUpThrough: string;
  nextBefore: string | null;
  serverNow: string;
};
export const compareSequence = (left: string, right: string) => BigInt(left) < BigInt(right) ? -1 : BigInt(left) > BigInt(right) ? 1 : 0;
export function messageKey(message: ChatMessage) {
  return message.ownership === 'AUTHOR' ? `operation:${message.operationId}` : `message:${message.id}`;
}

/** Messages are immutable. HTTP, socket-triggered reads and lost-ACK retries converge by server identity. */
function mergeMessages(previous: readonly ChatMessage[], incoming: readonly ChatMessage[], discussionId: string) {
  const byId = new Map<string, ChatMessage>();
  const bySequence = new Map<string, string>();
  const byOperation = new Map<string, string>();
  for (const message of [...previous, ...incoming]) {
    if (message.discussionId !== discussionId) throw new ApiFailure('INVALID_RESPONSE');
    const sequenceId = bySequence.get(message.sequence);
    const operationId = message.ownership === 'AUTHOR' ? byOperation.get(message.operationId) : undefined;
    if ((sequenceId && sequenceId !== message.id) || (operationId && operationId !== message.id)) throw new ApiFailure('INVALID_RESPONSE');
    const old = byId.get(message.id);
    if (old && (old.sequence !== message.sequence || old.createdAt !== message.createdAt || old.authorUserId !== message.authorUserId || old.kind !== message.kind || old.ownership !== message.ownership
      || (old.ownership === 'AUTHOR' && (message.ownership !== 'AUTHOR' || old.operationId !== message.operationId))
      || (old.kind === 'TEXT' && (message.kind !== 'TEXT' || old.content !== message.content))
      || (old.kind === 'VOICE' && (message.kind !== 'VOICE' || old.voice.id !== message.voice.id || old.voice.sha256 !== message.voice.sha256 || old.voice.byteSize !== message.voice.byteSize || old.voice.durationMs !== message.voice.durationMs)))) throw new ApiFailure('INVALID_RESPONSE');
    byId.set(message.id, old ?? message);
    bySequence.set(message.sequence, message.id);
    if (message.ownership === 'AUTHOR') byOperation.set(message.operationId, message.id);
  }
  return [...byId.values()].sort((a, b) => compareSequence(a.sequence, b.sequence));
}
function sameScope(previous: MessagesData | undefined, value: { coupleId: string; discussionId: string }) {
  if (previous && (previous.coupleId !== value.coupleId || previous.discussionId !== value.discussionId)) throw new ApiFailure('INVALID_RESPONSE');
}

export function mergeMessagesPage(previous: MessagesData | undefined, page: MessagesPage, direction: 'initial' | 'before' | 'after'): MessagesData {
  sameScope(previous, page);
  const items = mergeMessages(previous?.items ?? [], page.items, page.discussionId);
  if (page.items.some(message => compareSequence(message.sequence, page.lastSequence) > 0)) throw new ApiFailure('INVALID_RESPONSE');
  return {
    coupleId: page.coupleId, discussionId: page.discussionId, items,
    lastSequence: previous && compareSequence(previous.lastSequence, page.lastSequence) > 0 ? previous.lastSequence : page.lastSequence,
    caughtUpThrough: direction === 'before' && previous ? previous.caughtUpThrough
      : direction === 'initial' ? page.lastSequence
        : previous && compareSequence(previous.caughtUpThrough, page.nextAfter ?? page.lastSequence) > 0 ? previous.caughtUpThrough : page.nextAfter ?? page.lastSequence,
    nextBefore: direction === 'before' || !previous ? page.nextBefore : previous.nextBefore,
    serverNow: previous && previous.serverNow > page.serverNow ? previous.serverNow : page.serverNow,
  };
}

/** An ACK must not manufacture a history page: the first GET still loads the last page. */
export function applyMessage(previous: MessagesData | undefined, result: MessageResponse): MessagesData | undefined {
  if (!previous) return undefined;
  sameScope(previous, result);
  return { ...previous,
    items: mergeMessages(previous.items, [result.message], result.discussionId),
    lastSequence: compareSequence(previous.lastSequence, result.lastSequence) > 0 ? previous.lastSequence : result.lastSequence,
    serverNow: previous.serverNow > result.serverNow ? previous.serverNow : result.serverNow,
  };
}

export function reconcileMessagesData(previous: MessagesData | undefined, next: MessagesData): MessagesData {
  if (!previous) return next;
  sameScope(previous, next);
  return { ...next, items: mergeMessages(previous.items, next.items, next.discussionId),
    lastSequence: compareSequence(previous.lastSequence, next.lastSequence) > 0 ? previous.lastSequence : next.lastSequence,
    caughtUpThrough: compareSequence(previous.caughtUpThrough, next.caughtUpThrough) > 0 ? previous.caughtUpThrough : next.caughtUpThrough,
    // Older-page loading and foreground catchup can finish in either order.
    // An exhausted history remains exhausted; otherwise retain the oldest edge.
    nextBefore: previous.nextBefore === null || next.nextBefore === null ? null
      : compareSequence(previous.nextBefore, next.nextBefore) < 0 ? previous.nextBefore : next.nextBefore,
    serverNow: previous.serverNow > next.serverNow ? previous.serverNow : next.serverNow,
  };
}

export function pendingWithoutAcknowledged<T extends { discussionId: string; operationId: string; localOrder: number }>(pending: readonly T[], data: MessagesData | undefined, discussionId: string): T[] {
  const acknowledged = new Set(data?.items.filter(message => message.ownership === 'AUTHOR').map(message => message.operationId));
  return pending.filter(message => message.discussionId === discussionId && !acknowledged.has(message.operationId)).sort((a, b) => a.localOrder - b.localOrder);
}

export function messageTime(instant: string) { return new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(instant)); }
export function voiceTime(durationMs: number) {
  const seconds = Math.max(0, Math.floor(durationMs / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** Only consulted shared threads supplement the memory-only list during an API
 * outage. Revelation is monotone, so an earlier PRIVATE list cannot hide one. */
export function withKnownDiscussions(server: readonly NoteCard[], known: readonly NoteCard[]): NoteCard[] {
  const cards = new Map(server.map(note => [note.id, note]));
  for (const note of known) {
    if (note.visibility !== 'SHARED' || !note.discussionId) continue;
    const previous = cards.get(note.id);
    if (!previous || previous.visibility !== 'SHARED' || previous.version < note.version) cards.set(note.id, note);
  }
  return [...cards.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
}
