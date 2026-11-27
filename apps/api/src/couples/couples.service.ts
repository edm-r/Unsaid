import { Injectable } from '@nestjs/common';
import type { Bootstrap, SetPartnerNicknameInput } from '@unsaid/contracts';
import { DatabaseService } from '../database/database.service.js';
import { lock, lockUsers, now, transaction } from '../database/transactions.js';
import { AuthConfig } from '../auth/auth-config.js';
import { IdempotencyService } from '../auth/idempotency.service.js';
import { BootstrapService } from './bootstrap.service.js';
import { DomainError } from '../common/domain-error.js';
import type { AuthenticatedRequest } from '../auth/auth.guard.js';
import { requireCoupleSession } from './couple-session.js';
import { ensureCurrentInvitation } from './invitation-epoch.js';
import { userSeparationPending } from './separation-barrier.js';
import { SeparationService } from './separation.service.js';
import { purgeActivities, recordActivity } from '../notifications/activity-effects.js';

type Actor = AuthenticatedRequest['auth'];

@Injectable()
export class CouplesService {
  constructor(private readonly database: DatabaseService, private readonly config: AuthConfig,
    private readonly idempotency: IdempotencyService, private readonly bootstrap: BootstrapService,
    private readonly separation: SeparationService) {}

  async read(actor: Actor): Promise<Bootstrap> {
    await this.separation.reconcilePending(actor.userId);
    return transaction(this.database.client, async tx => { await requireCoupleSession(tx, actor); return this.bootstrap.read(tx, actor.userId); });
  }

  async generate(actor: Actor, key: string): Promise<Bootstrap> {
    const { userId } = actor;
    await this.separation.reconcilePending(userId);
    return transaction(this.database.client, async (tx) => {
      await this.idempotency.run(tx, `invitation-generate:${userId}`, key, {}, async () => {
        await requireCoupleSession(tx, actor);
        await lockUsers(tx, [userId]);
        if (userSeparationPending(userId)) throw new DomainError('SERVICE_UNAVAILABLE', 503);
        if (await tx.membership.findFirst({ where: { userId, endedAt: null } })) throw new DomainError('ALREADY_LINKED', 409);
        const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
        if (await ensureCurrentInvitation(tx, this.config, userId, user.invitationEpoch)) {
          await tx.user.update({ where: { id: userId }, data: { version: { increment: 1 } } });
        }
        return { applied: true };
      });
      await requireCoupleSession(tx, actor);
      return this.bootstrap.read(tx, userId);
    });
  }

  async accept(actor: Actor, code: string, key: string): Promise<Bootstrap> {
    const { userId } = actor;
    await this.separation.reconcilePending(userId);
    return transaction(this.database.client, async (tx) => {
      await this.idempotency.run(tx, `invitation-accept:${userId}`, key, { code }, async () => {
        await requireCoupleSession(tx, actor);
        const invitation = await tx.invitation.findUnique({ where: { codeDigest: this.config.crypto.digest('invitation-code', code) } });
        if (!invitation) throw new DomainError('INVITATION_UNAVAILABLE', 404);
        if (invitation.ownerId === userId) throw new DomainError('SELF_INVITATION', 409);
        await lockUsers(tx, [userId, invitation.ownerId]);
        if ([userId, invitation.ownerId].some(id => userSeparationPending(id))) throw new DomainError('SERVICE_UNAVAILABLE', 503);
        if (await tx.membership.findFirst({ where: { userId, endedAt: null } })) throw new DomainError('ALREADY_LINKED', 409);
        const current = await tx.invitation.findUnique({ where: { id: invitation.id } });
        const owner = await tx.user.findUnique({ where: { id: invitation.ownerId } });
        if (!current || !owner || current.epoch !== owner.invitationEpoch || current.consumedAt || current.revokedAt
          || await tx.membership.findFirst({ where: { userId: invitation.ownerId, endedAt: null } })) {
          throw new DomainError('INVITATION_UNAVAILABLE', 404);
        }
        const time = await now(tx);
        const couple = await tx.couple.create({ data: {
          memberships: { create: [{ userId }, { userId: invitation.ownerId }] },
        } });
        await tx.invitation.update({ where: { id: invitation.id }, data: { consumedAt: time, codeEnvelope: null, coupleId: couple.id } });
        await tx.invitation.updateMany({ where: { ownerId: userId, consumedAt: null, revokedAt: null }, data: { revokedAt: time, codeEnvelope: null } });
        await tx.user.updateMany({ where: { id: { in: [userId, invitation.ownerId] } }, data: { version: { increment: 1 } } });
        await purgeActivities(tx, { recipientUserId: { in: [userId, invitation.ownerId] }, kind: 'COUPLE_ENDED' });
        await recordActivity(tx, { recipientUserId: invitation.ownerId, kind: 'INVITATION_ACCEPTED',
          sourceKey: `invitation:${couple.id}`, coupleId: couple.id, createdAt: await now(tx) });
        return { applied: true };
      });
      await requireCoupleSession(tx, actor);
      return this.bootstrap.read(tx, userId);
    });
  }

  async setNickname(actor: Actor, input: SetPartnerNicknameInput, key: string): Promise<Bootstrap> {
    const { userId } = actor;
    await this.separation.reconcilePending(userId);
    return transaction(this.database.client, async (tx) => {
      // Keep the ordinary advisory lock first, but authorize the explicit old
      // target before consulting even a cached response. A delayed C1 command
      // must never silently address the account's later C2 membership.
      await lock(tx, `idempotency:nickname:${userId}:${key}`);
      await requireCoupleSession(tx, actor);
      await tx.$queryRaw`SELECT id FROM "Couple" WHERE id = ${input.coupleId}::uuid FOR UPDATE`;
      const couple = await tx.couple.findUnique({ where: { id: input.coupleId }, include: { memberships: true } });
      const own = couple?.memberships.find(member => member.userId === userId && member.endedAt === null);
      const partner = couple?.memberships.find(member => member.userId !== userId && member.endedAt === null);
      if (!couple || couple.endedAt || couple.status === 'ENDED' || !own || !partner) throw new DomainError('COUPLE_ACCESS_REVOKED', 403);
      await lockUsers(tx, [userId, partner.userId]);
      if ([userId, partner.userId].some(id => userSeparationPending(id))) throw new DomainError('SERVICE_UNAVAILABLE', 503);
      await this.idempotency.run(tx, `nickname:${userId}`, key, input, async () => {
        const existing = await tx.nicknameAssignment.findUnique({ where: { coupleId_authorUserId: { coupleId: couple.id, authorUserId: userId } } });
        if ((existing?.version ?? 0) !== input.expectedVersion) throw new DomainError('NICKNAME_VERSION_CONFLICT', 409);
        await tx.nicknameAssignment.upsert({
          where: { coupleId_authorUserId: { coupleId: couple.id, authorUserId: userId } },
          create: { coupleId: couple.id, authorUserId: userId, targetUserId: partner.userId, value: input.nickname },
          update: { value: input.nickname, version: { increment: 1 } },
        });
        const count = await tx.nicknameAssignment.count({ where: { coupleId: couple.id } });
        await tx.couple.update({ where: { id: couple.id }, data: { status: count === 2 ? 'ACTIVE' : 'PENDING_NICKNAMES', version: { increment: 1 } } });
        await tx.user.updateMany({ where: { id: { in: [userId, partner.userId] } }, data: { version: { increment: 1 } } });
        return { applied: true };
      });
      await requireCoupleSession(tx, actor);
      return this.bootstrap.read(tx, userId);
    });
  }
}
