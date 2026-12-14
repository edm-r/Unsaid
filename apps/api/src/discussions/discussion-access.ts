import type { AuthenticatedRequest } from '../auth/auth.guard.js';
import { DomainError } from '../common/domain-error.js';
import { now, type Transaction } from '../database/transactions.js';
import { requireNotesAccess } from '../notes/note-access.js';
import { effectiveVisibility } from '../notes/note-projection.js';

export async function requireDiscussionAccess(tx: Transaction, actor: AuthenticatedRequest['auth'],
  coupleId: string, discussionId: string, writing: boolean) {
  await requireNotesAccess(tx, actor, coupleId, false);
  if (writing) await tx.$queryRaw`SELECT id FROM "Discussion" WHERE id = ${discussionId}::uuid FOR UPDATE`;
  else await tx.$queryRaw`SELECT id FROM "Discussion" WHERE id = ${discussionId}::uuid FOR SHARE`;
  const discussion = await tx.discussion.findFirst({ where: { id: discussionId, coupleId },
    include: { note: { select: { visibility: true, revealAt: true } } } });
  const time = await now(tx);
  if (!discussion || discussion.state !== 'OPEN' || discussion.openedAt > time
    || effectiveVisibility(discussion.note, time) !== 'SHARED') throw new DomainError('DISCUSSION_UNAVAILABLE', 404);
  return { discussion, time };
}
