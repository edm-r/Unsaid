import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { Bootstrap, SetPartnerNicknameInput } from '@unsaid/contracts';
import { DatabaseService } from '../database/database.service.js';
import { lockUsers, now, transaction } from '../database/transactions.js';
import { AuthConfig } from '../auth/auth-config.js';
import { IdempotencyService } from '../auth/idempotency.service.js';
import { BootstrapService } from './bootstrap.service.js';
import { DomainError } from '../common/domain-error.js';

@Injectable()
export class CouplesService {
  constructor(private readonly database: DatabaseService, private readonly config: AuthConfig,
    private readonly idempotency: IdempotencyService, private readonly bootstrap: BootstrapService) {}

  read(userId: string): Promise<Bootstrap> {
    return transaction(this.database.client, (tx) => this.bootstrap.read(tx, userId));
  }

  generate(userId: string, key: string): Promise<Bootstrap> {
    return transaction(this.database.client, async (tx) => {
      await this.idempotency.run(tx, `invitation-generate:${userId}`, key, {}, async () => {
        await lockUsers(tx, [userId]);
        if (await tx.membership.findFirst({ where: { userId, endedAt: null } })) throw new DomainError('ALREADY_LINKED', 409);
        const current = await tx.invitation.findFirst({ where: { ownerId: userId, consumedAt: null, revokedAt: null } });
        if (!current) {
          const id = randomUUID();
          const code = this.config.crypto.invitationCode();
          await tx.invitation.create({ data: {
            id, ownerId: userId, codeDigest: this.config.crypto.digest('invitation-code', code),
            codeEnvelope: this.config.crypto.encrypt('invitation', id, { code }),
          } });
          await tx.user.update({ where: { id: userId }, data: { version: { increment: 1 } } });
        }
        return { applied: true };
      });
      return this.bootstrap.read(tx, userId);
    });
  }

  accept(userId: string, code: string, key: string): Promise<Bootstrap> {
    return transaction(this.database.client, async (tx) => {
      await this.idempotency.run(tx, `invitation-accept:${userId}`, key, { code }, async () => {
        const invitation = await tx.invitation.findUnique({ where: { codeDigest: this.config.crypto.digest('invitation-code', code) } });
        if (!invitation) throw new DomainError('INVITATION_UNAVAILABLE', 404);
        if (invitation.ownerId === userId) throw new DomainError('SELF_INVITATION', 409);
        await lockUsers(tx, [userId, invitation.ownerId]);
        if (await tx.membership.findFirst({ where: { userId, endedAt: null } })) throw new DomainError('ALREADY_LINKED', 409);
        const current = await tx.invitation.findUnique({ where: { id: invitation.id } });
        if (!current || current.consumedAt || current.revokedAt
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
        return { applied: true };
      });
      return this.bootstrap.read(tx, userId);
    });
  }

  setNickname(userId: string, input: SetPartnerNicknameInput, key: string): Promise<Bootstrap> {
    return transaction(this.database.client, async (tx) => {
      await this.idempotency.run(tx, `nickname:${userId}`, key, input, async () => {
        const membership = await tx.membership.findFirst({ where: { userId, endedAt: null } });
        if (!membership) throw new DomainError('COUPLE_ACCESS_REVOKED', 403);
        await tx.$queryRaw`SELECT id FROM "Couple" WHERE id = ${membership.coupleId}::uuid FOR UPDATE`;
        const couple = await tx.couple.findUnique({ where: { id: membership.coupleId }, include: { memberships: true } });
        const partner = couple?.memberships.find((member) => member.userId !== userId && member.endedAt === null);
        if (!couple || couple.status === 'ENDED' || !partner) throw new DomainError('COUPLE_ACCESS_REVOKED', 403);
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
      return this.bootstrap.read(tx, userId);
    });
  }
}
