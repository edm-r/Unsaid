import type { AuthenticatedRequest } from '../auth/auth.guard.js';
import { DomainError } from '../common/domain-error.js';
import { now, type Transaction } from '../database/transactions.js';
import { deletionPending } from '../discussions/deletion-barrier.js';
import { separationPending } from '../couples/separation-barrier.js';

type CoupleAccess = { status: string; endedAt: Date | null; memberships: { userId: string; endedAt: Date | null }[];
  nicknames: { authorUserId: string; targetUserId: string }[] };
export function readyCouple(couple: CoupleAccess | null): couple is CoupleAccess {
  if (!couple || couple.status !== 'ACTIVE' || couple.endedAt) return false;
  const members = couple.memberships.filter((member) => !member.endedAt);
  return members.length === 2 && couple.nicknames.length === 2 && members.every((member) =>
    couple.nicknames.some((name) => name.authorUserId === member.userId && name.targetUserId !== member.userId
      && members.some((target) => target.userId === name.targetUserId)));
}

export async function requireNotesAccess(tx: Transaction, actor: AuthenticatedRequest['auth'], coupleId: string, writing: boolean,
  allowDeletionReconciliation = false) {
  await tx.$queryRaw`SELECT id FROM "Session" WHERE id = ${actor.sessionId}::uuid FOR SHARE`;
  const session = await tx.session.findUnique({ where: { id: actor.sessionId }, select: { userId: true, revokedAt: true, expiresAt: true } });
  const time = await now(tx);
  if (!session || session.userId !== actor.userId || session.revokedAt || session.expiresAt <= time) throw new DomainError('SESSION_REVOKED', 401);
  if (writing) await tx.$queryRaw`SELECT id FROM "Couple" WHERE id = ${coupleId}::uuid FOR UPDATE`;
  else await tx.$queryRaw`SELECT id FROM "Couple" WHERE id = ${coupleId}::uuid FOR SHARE`;
  if (separationPending(coupleId) || !allowDeletionReconciliation && deletionPending(coupleId)) throw new DomainError('SERVICE_UNAVAILABLE', 503);
  const couple = await tx.couple.findUnique({ where: { id: coupleId }, include: { memberships: true, nicknames: true } });
  if (!couple || couple.status === 'ENDED' || couple.endedAt
    || !couple.memberships.some((member) => member.userId === actor.userId && !member.endedAt)) throw new DomainError('COUPLE_ACCESS_REVOKED', 403);
  if (!readyCouple(couple)) throw new DomainError('COUPLE_NOT_READY', 403);
  return couple;
}
