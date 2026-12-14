import { randomUUID } from 'node:crypto';
import type { AuthConfig } from '../auth/auth-config.js';
import { DomainError } from '../common/domain-error.js';
import type { Transaction } from '../database/transactions.js';

/** Caller holds the User row. A committed positive epoch owns one invitation,
 * even after consumption. An old END must never regenerate that consumed code. */
export async function ensureCurrentInvitation(tx: Transaction, config: AuthConfig, userId: string, epoch: number) {
  const current = await tx.invitation.findFirst({ where: { ownerId: userId, epoch, consumedAt: null, revokedAt: null } });
  if (current) return false;
  if (await tx.membership.findFirst({ where: { userId, endedAt: null } })) return false;
  if (epoch > 0 && await tx.invitation.findFirst({ where: { ownerId: userId, epoch } })) return false;
  const id = randomUUID(); const code = config.crypto.invitationCode();
  await tx.invitation.create({ data: { id, ownerId: userId, epoch,
    codeDigest: config.crypto.digest('invitation-code', code), codeEnvelope: config.crypto.encrypt('invitation', id, { code }) } });
  return true;
}

export function assertEpochAvailable(epoch: number) {
  if (!Number.isSafeInteger(epoch) || epoch < 0 || epoch >= 2_147_483_647) throw new DomainError('SERVICE_UNAVAILABLE', 503);
}
