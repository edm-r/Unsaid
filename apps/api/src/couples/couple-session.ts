import type { AuthenticatedRequest } from '../auth/auth.guard.js';
import { DomainError } from '../common/domain-error.js';
import { now, type Transaction } from '../database/transactions.js';

export async function requireCoupleSession(tx: Transaction, actor: AuthenticatedRequest['auth']) {
  await tx.$queryRaw`SELECT id FROM "Session" WHERE id = ${actor.sessionId}::uuid FOR SHARE`;
  const session = await tx.session.findUnique({ where: { id: actor.sessionId }, select: { userId: true, revokedAt: true, expiresAt: true } });
  const time = await now(tx);
  if (!session || session.userId !== actor.userId || session.revokedAt || session.expiresAt <= time) throw new DomainError('SESSION_REVOKED', 401);
  return time;
}
