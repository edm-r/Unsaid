import { Injectable } from '@nestjs/common';
import type { Bootstrap } from '@unsaid/contracts';
import type { Transaction } from '../database/transactions.js';
import { now } from '../database/transactions.js';
import { AuthConfig } from '../auth/auth-config.js';
import { DomainError } from '../common/domain-error.js';
import { userSeparationPending } from './separation-barrier.js';

@Injectable()
export class BootstrapService {
  constructor(private readonly config: AuthConfig) {}
  async read(tx: Transaction, userId: string, reconciledCoupleId?: string): Promise<Bootstrap> {
    if (userSeparationPending(userId, reconciledCoupleId)) throw new DomainError('SERVICE_UNAVAILABLE', 503);
    const user = await tx.user.findUnique({ where: { id: userId } });
    if (!user) throw new DomainError('SESSION_REVOKED', 401);
    const time = await now(tx);
    const membership = await tx.membership.findFirst({
      where: { userId, endedAt: null, couple: { status: { not: 'ENDED' } } },
      include: { couple: { include: { memberships: true, nicknames: true } } },
    });
    const base = { serverNow: time.toISOString(), version: user.version, self: { id: user.id, email: user.email } };
    if (!membership) {
      const invitation = await tx.invitation.findFirst({ where: { ownerId: userId, epoch: user.invitationEpoch, consumedAt: null, revokedAt: null } });
      return {
        ...base, gate: 'INVITATION', couple: null,
        ...(user.separatedCoupleId && user.separatedAt ? { separation: { coupleId: user.separatedCoupleId, endedAt: user.separatedAt.toISOString() } } : {}),
        invitation: invitation?.codeEnvelope
          ? this.config.crypto.decrypt<{ code: string }>('invitation', invitation.id, invitation.codeEnvelope) : null,
      };
    }
    const couple = membership.couple;
    const partner = couple.memberships.find((member) => member.userId !== userId && member.endedAt === null);
    if (!partner) throw new DomainError('COUPLE_ACCESS_REVOKED', 403);
    const given = couple.nicknames.find((nickname) => nickname.authorUserId === userId);
    const received = couple.nicknames.find((nickname) => nickname.targetUserId === userId);
    const gate = !given ? 'NICKNAME_REQUIRED' : !received ? 'WAITING_PARTNER_NICKNAME' : 'READY';
    if (gate === 'READY' && couple.status !== 'ACTIVE') throw new DomainError('SERVICE_UNAVAILABLE', 503);
    return {
      ...base, gate, invitation: null,
      couple: {
        id: couple.id, status: couple.status === 'ACTIVE' ? 'ACTIVE' : 'PENDING_NICKNAMES',
        partner: { id: partner.userId },
        givenNickname: given ? { value: given.value, version: given.version } : null,
        receivedNickname: received ? { value: received.value } : null,
      },
    };
  }

  async requireReady(tx: Transaction, userId: string): Promise<string> {
    const bootstrap = await this.read(tx, userId);
    if (bootstrap.gate !== 'READY' || !bootstrap.couple) throw new DomainError('COUPLE_NOT_READY', 403);
    return bootstrap.couple.id;
  }
}
