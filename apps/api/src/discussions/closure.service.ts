import { Injectable, type BeforeApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { CLOSURE_CONSENT_VERSION, type ClosureResponse, type ConfirmClosureInput } from '@unsaid/contracts';
import type { AuthenticatedRequest } from '../auth/auth.guard.js';
import { AuthConfig } from '../auth/auth-config.js';
import { RevocationService } from '../auth/revocation.service.js';
import { DomainError } from '../common/domain-error.js';
import { operationalLog } from '../common/operational-log.js';
import { DatabaseService } from '../database/database.service.js';
import { now, transaction, type Transaction } from '../database/transactions.js';
import { requireNotesAccess } from '../notes/note-access.js';
import { blockDeletion, finishDeletion, pendingDeletions } from './deletion-barrier.js';
import { DeletionCommitError, DeletionLedgerService, type DeletionManifest } from './deletion-ledger.service.js';
import { projectDeletion } from './deletion-projection.js';
import { requireDiscussionAccess } from './discussion-access.js';
import { recordPartnerActivity } from '../notifications/activity-effects.js';

type Actor = AuthenticatedRequest['auth'];
@Injectable()
export class ClosureService implements OnModuleInit, BeforeApplicationShutdown {
  private timer?: ReturnType<typeof setInterval>;
  private reconciling?: Promise<void>;
  constructor(private readonly database: DatabaseService, private readonly config: AuthConfig,
    private readonly ledger: DeletionLedgerService, private readonly revocation: RevocationService) {}
  onModuleInit() {
    this.timer = setInterval(() => {
      this.reconciling ??= this.reconcilePending().catch(() => operationalLog('closure_reconciliation_retry'))
        .finally(() => { this.reconciling = undefined; });
    }, 2000); this.timer.unref();
  }
  async beforeApplicationShutdown() { if (this.timer) clearInterval(this.timer); await this.reconciling; }

  async reconcilePending(coupleId?: string) {
    for (const candidate of pendingDeletions().filter(value => !coupleId || value.coupleId === coupleId)) {
      // Never reopen on a timeout/NoSuchKey: the original conditional PUT may
      // still complete. Retry the same already-authorized deletion intent.
      const committed = await this.ledger.record(candidate);
      await transaction(this.database.client, tx => projectDeletion(tx, committed, true));
      finishDeletion(candidate.discussionId);
    }
  }
  /** Required before HTTP listen or worker readiness, including after restore. */
  async reconcileLedger() {
    if (!this.ledger.settings.enabled) {
      if (process.env.NODE_ENV === 'test') return;
      throw new DomainError('SERVICE_UNAVAILABLE', 503);
    }
    let cursor: string | undefined;
    do {
      const page = await this.ledger.inventory(cursor);
      for (const key of page.keys) {
        const manifest = await this.ledger.read(key);
        if (!manifest) continue; // An OPEN fencing record is not a consent.
        blockDeletion(manifest); this.revocation.revokeDiscussion(manifest.discussionId);
        await transaction(this.database.client, tx => projectDeletion(tx, manifest, true));
        finishDeletion(manifest.discussionId);
      }
      cursor = page.next;
    } while (cursor);
  }
  private async projection(tx: Transaction, actor: Actor, coupleId: string, discussionId: string): Promise<ClosureResponse> {
    const stored = await tx.discussionClosure.findUnique({ where: { discussionId } });
    const time = await now(tx);
    if (stored && stored.coupleId !== coupleId) throw new DomainError('DISCUSSION_UNAVAILABLE', 404);
    if (stored?.deletedAt) return { coupleId, discussionId, serverNow: time.toISOString(),
      closure: { state: 'DELETED', consentVersion: CLOSURE_CONSENT_VERSION } };
    await requireDiscussionAccess(tx, actor, coupleId, discussionId, false);
    return { coupleId, discussionId, serverNow: time.toISOString(), closure: stored
      ? { state: 'PENDING', consentVersion: CLOSURE_CONSENT_VERSION, requestedAt: stored.requestedAt.toISOString(), ownConsent: stored.proposerUserId === actor.userId }
      : { state: 'OPEN', consentVersion: CLOSURE_CONSENT_VERSION } };
  }
  async read(actor: Actor, coupleId: string, discussionId: string) {
    await this.reconcilePending(coupleId);
    return transaction(this.database.client, async tx => {
      await requireNotesAccess(tx, actor, coupleId, false);
      return this.projection(tx, actor, coupleId, discussionId);
    });
  }
  async confirm(actor: Actor, coupleId: string, discussionId: string, input: ConfirmClosureInput, operationId: string) {
    await this.reconcilePending(coupleId);
    const requestDigest = this.config.crypto.digest('discussion-closure', JSON.stringify({ coupleId, discussionId, ...input }));
    let intent: DeletionManifest | undefined;
    const result = await transaction(this.database.client, async tx => {
      // Only this recovery-aware command can bypass the temporary barrier; the
      // current session, membership and readiness checks still run under locks.
      const couple = await requireNotesAccess(tx, actor, coupleId, true, true);
      const receipt = await tx.closureConfirmationReceipt.findUnique({ where: { authorUserId_operationId: { authorUserId: actor.userId, operationId } } });
      if (receipt && !this.config.crypto.matches(receipt.requestDigest, requestDigest)) throw new DomainError('IDEMPOTENCY_CONFLICT', 409);
      // Every successful confirmation, including an already committed ledger
      // act or a serializable COMMIT retry, owns its operation UUID durably.
      if (!receipt) await tx.closureConfirmationReceipt.create({ data: { authorUserId: actor.userId, operationId, coupleId, discussionId, requestDigest } });
      if (intent) {
        await projectDeletion(tx, intent, false);
        return { coupleId, discussionId, serverNow: (await now(tx)).toISOString(), closure: { state: 'DELETED' as const, consentVersion: CLOSURE_CONSENT_VERSION } };
      }
      await tx.$queryRaw`SELECT id FROM "Discussion" WHERE id = ${discussionId}::uuid FOR UPDATE`;
      const existing = await tx.discussionClosure.findUnique({ where: { discussionId } });
      if (existing?.coupleId !== undefined && existing.coupleId !== coupleId) throw new DomainError('DISCUSSION_UNAVAILABLE', 404);
      if (existing?.deletedAt) return this.projection(tx, actor, coupleId, discussionId);
      const { discussion, time } = await requireDiscussionAccess(tx, actor, coupleId, discussionId, true);
      if (!existing) {
        await tx.discussionClosure.create({ data: { discussionId, noteId: discussion.noteId, coupleId,
          consentVersion: input.consentVersion, proposerUserId: actor.userId, requestedAt: time } });
        await tx.discussionLifecycleOutbox.create({ data: { coupleId, discussionId } });
        await recordPartnerActivity(tx, coupleId, actor.userId, { kind: 'CLOSURE_REQUESTED', sourceKey: `closure:${discussionId}`,
          noteId: discussion.noteId, discussionId, createdAt: time });
      } else if (existing.proposerUserId !== actor.userId) {
        if (!existing.proposerUserId || existing.consentVersion !== input.consentVersion
          || !couple.memberships.some(member => !member.endedAt && member.userId === existing.proposerUserId)) {
          throw new DomainError('DISCUSSION_UNAVAILABLE', 404);
        }
        const noteCreation = await tx.noteCreationReceipt.findUnique({ where: { noteId: discussion.noteId },
          select: { authorUserId: true, key: true, requestDigest: true } });
        const origin = await tx.note.findUnique({ where: { id: discussion.noteId }, select: { authorUserId: true } });
        if (!noteCreation || noteCreation.authorUserId !== origin?.authorUserId
          || !couple.memberships.some(member => !member.endedAt && member.userId === noteCreation.authorUserId)) {
          throw new DomainError('SERVICE_UNAVAILABLE', 503);
        }
        const candidate: DeletionManifest = { schemaVersion: 1, coupleId, discussionId, noteId: discussion.noteId,
          consentVersion: input.consentVersion, proposerUserId: existing.proposerUserId,
          consentingUserId: actor.userId, deletedAt: time.toISOString(), noteCreation };
        blockDeletion(candidate); this.revocation.revokeDiscussion(discussionId);
        // Independent S3 is the irreversible commitment point. A transaction
        // retry reuses this exact act rather than inventing another timestamp.
        try { intent = await this.ledger.record(candidate); }
        catch (error) {
          // A failure before any destructive CAS is not an offline closure
          // queue. Only a real ambiguous CAS is recovered without another tap.
          if (!(error instanceof DeletionCommitError) || error.outcome === 'NOT_ATTEMPTED') finishDeletion(discussionId);
          throw error;
        }
        await projectDeletion(tx, intent, false);
      }
      if (intent) return { coupleId, discussionId, serverNow: (await now(tx)).toISOString(),
        closure: { state: 'DELETED' as const, consentVersion: CLOSURE_CONSENT_VERSION } };
      return this.projection(tx, actor, coupleId, discussionId);
    });
    if (intent) finishDeletion(discussionId);
    return result;
  }
}
