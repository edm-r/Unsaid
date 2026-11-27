import { Injectable, type BeforeApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { SEPARATION_CONSENT_VERSION, type ConfirmSeparationInput, type CoupleSeparationResponse } from '@unsaid/contracts';
import type { AuthenticatedRequest } from '../auth/auth.guard.js';
import { AuthConfig } from '../auth/auth-config.js';
import { RevocationService } from '../auth/revocation.service.js';
import { DomainError } from '../common/domain-error.js';
import { operationalLog } from '../common/operational-log.js';
import { DatabaseService } from '../database/database.service.js';
import { lock, lockUsers, now, transaction, type Transaction } from '../database/transactions.js';
import { DeletionCommitError } from '../discussions/deletion-ledger.service.js';
import { BootstrapService } from './bootstrap.service.js';
import { requireCoupleSession } from './couple-session.js';
import { assertEpochAvailable } from './invitation-epoch.js';
import { blockSeparation, finishSeparation, pendingSeparations, userSeparationPending } from './separation-barrier.js';
import { SeparationLedgerService, type SeparationManifest } from './separation-ledger.service.js';
import { projectSeparation, recordSeparationReceipt, separationEpochFloors } from './separation-projection.js';

type Actor = AuthenticatedRequest['auth'];
@Injectable()
export class SeparationService implements OnModuleInit, BeforeApplicationShutdown {
  private timer?: ReturnType<typeof setInterval>;
  private reconciling?: Promise<void>;
  private readonly recordings = new Map<string, Promise<SeparationManifest>>();
  constructor(private readonly database: DatabaseService, private readonly config: AuthConfig,
    private readonly bootstrap: BootstrapService, private readonly ledger: SeparationLedgerService,
    private readonly revocation: RevocationService) {}
  onModuleInit() {
    this.timer = setInterval(() => {
      this.reconciling ??= this.reconcilePending().catch(() => operationalLog('separation_reconciliation_retry'))
        .finally(() => { this.reconciling = undefined; });
    }, 2000); this.timer.unref();
  }
  async beforeApplicationShutdown() { if (this.timer) clearInterval(this.timer); await this.reconciling; }

  private recordPending(candidate: SeparationManifest, initial = false): Promise<SeparationManifest> {
    const existing = this.recordings.get(candidate.coupleId);
    if (existing) return existing;
    // Share only ledger I/O. Holding this owner through SQL projection would
    // deadlock a reconciler against the confirming transaction's Couple lock.
    const recording = this.ledger.record(candidate).catch((error: unknown) => {
      // Only the initial owner can prove that no destructive CAS was attempted.
      // Release before publishing its failure/removing the shared attempt, so
      // another reader cannot start a CAS whose fence this owner then removes.
      if (initial && (!(error instanceof DeletionCommitError) || error.outcome === 'NOT_ATTEMPTED')
        && pendingSeparations().includes(candidate)) finishSeparation(candidate.coupleId);
      throw error;
    }).finally(() => { this.recordings.delete(candidate.coupleId); });
    this.recordings.set(candidate.coupleId, recording);
    return recording;
  }

  async reconcilePending(userId?: string) {
    for (const candidate of pendingSeparations().filter(value => !userId || value.members.some(member => member.userId === userId))) {
      // An earlier awaited couple may have outlived a later initial command's
      // NOT_ATTEMPTED cancellation. Never execute that stale snapshot entry.
      if (!pendingSeparations().includes(candidate)) continue;
      const committed = await this.recordPending(candidate);
      await transaction(this.database.client, tx => projectSeparation(tx, committed, this.config, true, new Map(), true));
      finishSeparation(candidate.coupleId); this.revocation.notifyCoupleEnded(candidate.coupleId);
    }
  }
  async reconcileLedger() {
    if (!this.ledger.settings.enabled) {
      if (process.env.NODE_ENV === 'test') return;
      throw new DomainError('SERVICE_UNAVAILABLE', 503);
    }
    const manifests: SeparationManifest[] = []; const keys = new Set<string>(); const cursors = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await this.ledger.inventory(cursor);
      for (const key of page.keys) {
        if (keys.has(key)) throw Error('Duplicate separation identity'); keys.add(key);
        const manifest = await this.ledger.read(key); if (manifest) manifests.push(manifest);
      }
      cursor = page.next;
      if (cursor && cursors.has(cursor)) throw Error('Repeated separation cursor');
      if (cursor) cursors.add(cursor);
    } while (cursor);
    const floors = separationEpochFloors(manifests);
    for (const manifest of manifests) {
      blockSeparation(manifest); this.revocation.revokeCouple(manifest.coupleId);
      await transaction(this.database.client, tx => projectSeparation(tx, manifest, this.config, true, floors));
      finishSeparation(manifest.coupleId);
    }
  }
  private async response(tx: Transaction, actor: Actor, coupleId: string): Promise<CoupleSeparationResponse> {
    const stored = await tx.coupleSeparation.findUnique({ where: { coupleId } });
    if (stored) {
      if (![stored.memberAId, stored.memberBId].includes(actor.userId)) throw new DomainError('COUPLE_ACCESS_REVOKED', 403);
    } else {
      const couple = await tx.couple.findUnique({ where: { id: coupleId }, include: { memberships: true } });
      if (!couple || couple.endedAt || couple.status === 'ENDED' || couple.memberships.length !== 2
        || !couple.memberships.some(member => member.userId === actor.userId && !member.endedAt)) throw new DomainError('COUPLE_ACCESS_REVOKED', 403);
    }
    return { coupleId, serverNow: (await now(tx)).toISOString(),
      separation: stored ? { state: 'ENDED', consentVersion: SEPARATION_CONSENT_VERSION, endedAt: stored.endedAt.toISOString() }
        : { state: 'LINKED', consentVersion: SEPARATION_CONSENT_VERSION },
      bootstrap: await this.bootstrap.read(tx, actor.userId, stored ? coupleId : undefined) };
  }
  async read(actor: Actor, coupleId: string) {
    coupleId = coupleId.toLowerCase();
    await this.reconcilePending(actor.userId);
    return transaction(this.database.client, async tx => {
      await requireCoupleSession(tx, actor);
      await tx.$queryRaw`SELECT id FROM "Couple" WHERE id = ${coupleId}::uuid FOR SHARE`;
      return this.response(tx, actor, coupleId);
    });
  }
  async confirm(actor: Actor, coupleId: string, input: ConfirmSeparationInput, operationId: string) {
    coupleId = coupleId.toLowerCase(); operationId = operationId.toLowerCase();
    await this.reconcilePending(actor.userId);
    const requestDigest = this.config.crypto.digest('couple-separation', JSON.stringify({ coupleId, ...input }));
    let intent: SeparationManifest | undefined;
    const result = await transaction(this.database.client, async tx => {
      await lock(tx, `separation:${actor.userId}:${operationId}`);
      await requireCoupleSession(tx, actor);
      await tx.$queryRaw`SELECT id FROM "Couple" WHERE id = ${coupleId}::uuid FOR UPDATE`;
      const receipt = await tx.coupleSeparationReceipt.findUnique({ where: { authorUserId_operationId: { authorUserId: actor.userId, operationId } } });
      if (receipt && (receipt.coupleId !== coupleId || receipt.requestDigest !== requestDigest)) throw new DomainError('IDEMPOTENCY_CONFLICT', 409);
      const stored = await tx.coupleSeparation.findUnique({ where: { coupleId } });
      if (stored) {
        if (![stored.memberAId, stored.memberBId].includes(actor.userId)) throw new DomainError('COUPLE_ACCESS_REVOKED', 403);
        await recordSeparationReceipt(tx, actor.userId, operationId, coupleId, requestDigest);
        return this.response(tx, actor, coupleId);
      }
      if (!intent) {
        const couple = await tx.couple.findUnique({ where: { id: coupleId }, include: { memberships: true } });
        const members = couple?.memberships.filter(member => !member.endedAt).map(member => member.userId).sort();
        if (!couple || couple.endedAt || couple.status === 'ENDED' || members?.length !== 2 || !members.includes(actor.userId)) {
          throw new DomainError('COUPLE_ACCESS_REVOKED', 403);
        }
        await lockUsers(tx, members);
        if (members.some(userId => userSeparationPending(userId, coupleId))) throw new DomainError('SERVICE_UNAVAILABLE', 503);
        const users = await tx.user.findMany({ where: { id: { in: members } } });
        if (users.length !== 2) throw new DomainError('COUPLE_ACCESS_REVOKED', 403);
        const participants = members.map(userId => {
          const user = users.find(row => row.id === userId)!; assertEpochAvailable(user.invitationEpoch); assertEpochAvailable(user.version);
          return { userId, fromEpoch: user.invitationEpoch, toEpoch: user.invitationEpoch + 1, minimumUserVersion: user.version + 1 };
        });
        const candidate: SeparationManifest = { schemaVersion: 1, kind: 'COUPLE_ENDED', consentVersion: SEPARATION_CONSENT_VERSION,
          coupleId, endedByUserId: actor.userId, operationId, requestDigest, endedAt: (await now(tx)).toISOString(),
          members: [participants[0]!, participants[1]!] };
        blockSeparation(candidate); this.revocation.revokeCouple(coupleId);
        intent = await this.recordPending(candidate, true);
      }
      await projectSeparation(tx, intent, this.config, false, new Map(), true);
      await recordSeparationReceipt(tx, actor.userId, operationId, coupleId, requestDigest);
      return this.response(tx, actor, coupleId);
    });
    if (intent) { finishSeparation(coupleId); this.revocation.notifyCoupleEnded(coupleId); }
    return result;
  }
}
