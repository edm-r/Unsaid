import type { CoupleSeparation } from '../generated/prisma/client.js';
import type { AuthConfig } from '../auth/auth-config.js';
import { DomainError } from '../common/domain-error.js';
import { lockUsers, now, type Transaction } from '../database/transactions.js';
import { ensureCurrentInvitation } from './invitation-epoch.js';
import { separationManifestSchema, type SeparationManifest } from './separation-ledger.service.js';
import { purgeActivities, recordActivity } from '../notifications/activity-effects.js';

function canonicalManifest(input: SeparationManifest): SeparationManifest {
  const value = separationManifestSchema.parse(input);
  return { ...value, coupleId: value.coupleId.toLowerCase(), endedByUserId: value.endedByUserId.toLowerCase(),
    operationId: value.operationId.toLowerCase(), members: value.members.map(member => ({ ...member, userId: member.userId.toLowerCase() })) as SeparationManifest['members'] };
}

export function separationManifest(row: CoupleSeparation): SeparationManifest {
  return separationManifestSchema.parse({ schemaVersion: 1, kind: 'COUPLE_ENDED', consentVersion: row.consentVersion,
    coupleId: row.coupleId, endedByUserId: row.endedByUserId, operationId: row.operationId,
    requestDigest: row.requestDigest, endedAt: row.endedAt.toISOString(), members: [
      { userId: row.memberAId, fromEpoch: row.memberAFromEpoch, toEpoch: row.memberAToEpoch, minimumUserVersion: row.memberAMinimumUserVersion },
      { userId: row.memberBId, fromEpoch: row.memberBFromEpoch, toEpoch: row.memberBToEpoch, minimumUserVersion: row.memberBMinimumUserVersion },
    ] });
}

export async function recordSeparationReceipt(tx: Transaction, authorUserId: string, operationId: string,
  coupleId: string, requestDigest: string) {
  const previous = await tx.coupleSeparationReceipt.findUnique({ where: { authorUserId_operationId: { authorUserId, operationId } } });
  if (previous && (previous.coupleId !== coupleId || previous.requestDigest !== requestDigest)) throw new DomainError('IDEMPOTENCY_CONFLICT', 409);
  if (!previous) await tx.coupleSeparationReceipt.create({ data: { authorUserId, operationId, coupleId, requestDigest } });
}

/** The independent act is already committed. Locks existing Couple -> sorted
 * Users; never invents a Session, a User, or a replacement Couple on restore. */
export async function projectSeparation(tx: Transaction, input: SeparationManifest, config: AuthConfig,
  purge: boolean, epochFloors: ReadonlyMap<string, number> = new Map(), notifyCurrentAct = false) {
  const manifest = canonicalManifest(input);
  await tx.$queryRaw`SELECT id FROM "Couple" WHERE id = ${manifest.coupleId}::uuid FOR UPDATE`;
  await lockUsers(tx, manifest.members.map(member => member.userId));
  const [couple, previous] = await Promise.all([
    tx.couple.findUnique({ where: { id: manifest.coupleId }, include: { memberships: true } }),
    tx.coupleSeparation.findUnique({ where: { coupleId: manifest.coupleId } }),
  ]);
  if (couple && (couple.memberships.length !== 2 || !manifest.members.every(member => couple.memberships.some(row => row.userId === member.userId)))) {
    throw Error('Separation member identity mismatch');
  }
  if (previous && JSON.stringify(separationManifest(previous)) !== JSON.stringify(manifest)) throw Error('Separation commitment mismatch');
  const time = await now(tx); const endedAt = new Date(manifest.endedAt);
  if (couple && (!couple.endedAt || couple.status !== 'ENDED')) {
    await tx.couple.update({ where: { id: manifest.coupleId }, data: {
      status: 'ENDED', endedAt, version: { increment: 1 }, notesVersion: { increment: 1 },
    } });
  }
  await tx.membership.updateMany({ where: { coupleId: manifest.coupleId, endedAt: null }, data: { endedAt } });
  await tx.nicknameAssignment.deleteMany({ where: { coupleId: manifest.coupleId } });
  await purgeActivities(tx, { coupleId: manifest.coupleId });
  // Queued/revealed work can never authorize an old space. Redis jobs are only
  // hints; their SQL intent disappears and workers reauthorize before use.
  await tx.noteOutbox.deleteMany({ where: { coupleId: manifest.coupleId } });
  await tx.discussionOutbox.deleteMany({ where: { coupleId: manifest.coupleId } });
  await tx.discussionLifecycleOutbox.deleteMany({ where: { coupleId: manifest.coupleId } });
  await tx.discussionClosure.deleteMany({ where: { coupleId: manifest.coupleId, deletedAt: null } });
  if (purge) {
    // Existing BEFORE DELETE triggers retain random S3 object keys in MediaPurge.
    await tx.note.deleteMany({ where: { coupleId: manifest.coupleId } });
    await tx.discussionClosure.updateMany({ where: { coupleId: manifest.coupleId, deletedAt: { not: null } },
      data: { proposerUserId: null, consentingUserId: null, purgedAt: time } });
  }
  const [a, b] = manifest.members;
  const identity = { memberAId: a.userId, memberBId: b.userId, endedByUserId: manifest.endedByUserId,
    operationId: manifest.operationId, requestDigest: manifest.requestDigest, consentVersion: manifest.consentVersion,
    memberAFromEpoch: a.fromEpoch, memberAToEpoch: a.toEpoch, memberAMinimumUserVersion: a.minimumUserVersion,
    memberBFromEpoch: b.fromEpoch, memberBToEpoch: b.toEpoch, memberBMinimumUserVersion: b.minimumUserVersion, endedAt };
  await tx.coupleSeparation.upsert({ where: { coupleId: manifest.coupleId },
    create: { coupleId: manifest.coupleId, ...identity, ledgerRecordedAt: time, ...(purge ? { purgedAt: time } : {}) },
    update: { ...(purge ? { purgedAt: previous?.purgedAt ?? time } : {}), availableAt: time } });
  await recordSeparationReceipt(tx, manifest.endedByUserId, manifest.operationId, manifest.coupleId, manifest.requestDigest);
  for (const member of manifest.members) {
    const user = await tx.user.findUnique({ where: { id: member.userId } });
    if (!user) continue; // A snapshot before signup grants no identity or session.
    const floor = Math.max(user.invitationEpoch, member.toEpoch, epochFloors.get(member.userId) ?? 0);
    const latest = member.toEpoch === floor && user.invitationEpoch <= member.toEpoch;
    await tx.user.update({ where: { id: user.id }, data: {
      invitationEpoch: floor, version: Math.max(user.version, member.minimumUserVersion),
      ...(latest ? { separatedCoupleId: manifest.coupleId, separatedAt: endedAt } : {}),
    } });
    await tx.invitation.updateMany({ where: { ownerId: user.id, epoch: { lt: floor }, revokedAt: null, consumedAt: null },
      data: { revokedAt: time, codeEnvelope: null } });
    // A later current membership/code survives every old END replay.
    await ensureCurrentInvitation(tx, config, user.id, floor);
  }
  if (!previous || couple && !couple.endedAt) {
    await tx.coupleLifecycleOutbox.upsert({ where: { coupleId: manifest.coupleId },
      create: { coupleId: manifest.coupleId, memberAId: a.userId, memberBId: b.userId }, update: {} });
  }
  // Explicitly disabled by ledger replay/restoration. Historical acts never
  // recreate an END activity or enqueue a new alert after a later relationship.
  // Conservative limit: a process crash after the S3 act but before its SQL
  // projection may lose this END alert. Startup still revokes/purges the space;
  // it never invents a fresh historical notification to compensate.
  if (notifyCurrentAct && !previous) {
    const recipient = manifest.members.find(member => member.userId !== manifest.endedByUserId)!;
    await recordActivity(tx, { recipientUserId: recipient.userId, kind: 'COUPLE_ENDED', sourceKey: `ended:${manifest.coupleId}`,
      accountEpoch: recipient.toEpoch, createdAt: endedAt });
  }
  return manifest;
}

/** Validate the complete inventory before SQL writes; list order cannot rotate
 * through historical invitation generations or accept conflicting epoch acts. */
export function separationEpochFloors(inputs: readonly SeparationManifest[]) {
  const floors = new Map<string, number>(); const generations = new Map<string, string>();
  for (const input of inputs) {
    const manifest = canonicalManifest(input);
    for (const member of manifest.members) {
      const key = `${member.userId}:${member.toEpoch}`; const previous = generations.get(key);
      if (previous && previous !== manifest.coupleId) throw Error('Conflicting separation invitation epoch');
      generations.set(key, manifest.coupleId); floors.set(member.userId, Math.max(floors.get(member.userId) ?? 0, member.toEpoch));
    }
  }
  return floors;
}
