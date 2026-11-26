import type { Transaction } from '../database/transactions.js';
import { now } from '../database/transactions.js';
import { deletionManifestSchema, type DeletionManifest } from './deletion-ledger.service.js';
import { purgeActivities } from '../notifications/activity-effects.js';

/** The ledger has already committed the two authorized explicit agreements.
 * No session is invented on restoration; this only reapplies that irreversible
 * content-free act. Caller locks Couple then Discussion, never the reverse. */
export async function projectDeletion(tx: Transaction, input: DeletionManifest, purge: boolean) {
  const manifest = deletionManifestSchema.parse(input);
  await tx.$queryRaw`SELECT id FROM "Couple" WHERE id = ${manifest.coupleId}::uuid FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM "Discussion" WHERE id = ${manifest.discussionId}::uuid FOR UPDATE`;
  const [discussion, note, existing] = await Promise.all([
    tx.discussion.findUnique({ where: { id: manifest.discussionId }, select: { id: true, noteId: true, coupleId: true, state: true } }),
    tx.note.findUnique({ where: { id: manifest.noteId }, select: { id: true, coupleId: true, authorUserId: true } }),
    tx.discussionClosure.findUnique({ where: { discussionId: manifest.discussionId } }),
  ]);
  if ((discussion && (discussion.noteId !== manifest.noteId || discussion.coupleId !== manifest.coupleId))
    || (note && (note.coupleId !== manifest.coupleId || note.authorUserId !== manifest.noteCreation.authorUserId))
    || (existing && (existing.noteId !== manifest.noteId || existing.coupleId !== manifest.coupleId))) {
    throw Error('Deletion projection identity mismatch');
  }
  const time = await now(tx); const deletedAt = new Date(manifest.deletedAt);
  const noteOperation = manifest.noteCreation;
  const [byOperation, byNote] = await Promise.all([
    tx.noteCreationReceipt.findUnique({ where: { authorUserId_key: { authorUserId: noteOperation.authorUserId, key: noteOperation.key } } }),
    tx.noteCreationReceipt.findUnique({ where: { noteId: manifest.noteId } }),
  ]);
  for (const receipt of [byOperation, byNote]) {
    if (receipt && (receipt.noteId !== manifest.noteId || receipt.authorUserId !== noteOperation.authorUserId
      || receipt.key !== noteOperation.key || receipt.requestDigest !== noteOperation.requestDigest)) throw Error('Deletion receipt identity mismatch');
  }
  // A snapshot older than the note may also lack its receipt. Recreate this
  // content-free rejection anchor so the old mobile CREATE UUID cannot produce
  // another note ID after restoration. A missing historical user has no valid
  // session; do not fabricate their identity or bypass the existing FK.
  if (!byOperation && await tx.user.findUnique({ where: { id: noteOperation.authorUserId }, select: { id: true } })) {
    await tx.noteCreationReceipt.create({ data: { ...noteOperation, noteId: manifest.noteId } });
  }
  const newlyHidden = discussion?.state === 'OPEN' || !!note && !discussion;
  const changed = !existing?.deletedAt || newlyHidden || (purge && (!!note || !!discussion));
  await tx.discussion.updateMany({ where: { id: manifest.discussionId, coupleId: manifest.coupleId }, data: { state: 'DELETING' } });
  await purgeActivities(tx, { OR: [{ noteId: manifest.noteId }, { discussionId: manifest.discussionId }] });
  if (purge) await tx.note.deleteMany({ where: { id: manifest.noteId, coupleId: manifest.coupleId } });
  const agreements = purge || existing?.purgedAt ? { proposerUserId: null, consentingUserId: null }
    : { proposerUserId: manifest.proposerUserId, consentingUserId: manifest.consentingUserId };
  await tx.discussionClosure.upsert({ where: { discussionId: manifest.discussionId },
    create: { discussionId: manifest.discussionId, coupleId: manifest.coupleId, noteId: manifest.noteId,
      consentVersion: manifest.consentVersion, requestedAt: existing?.requestedAt ?? deletedAt,
      ...agreements, deletedAt, ledgerRecordedAt: time, ...(purge ? { purgedAt: time } : {}) },
    update: { ...agreements, deletedAt, ledgerRecordedAt: existing?.ledgerRecordedAt ?? time,
      ...(purge ? { purgedAt: existing?.purgedAt ?? time } : {}), availableAt: time } });
  if (newlyHidden) await tx.couple.updateMany({ where: { id: manifest.coupleId }, data: { notesVersion: { increment: 1 } } });
  if (changed) await tx.discussionLifecycleOutbox.create({ data: { coupleId: manifest.coupleId, discussionId: manifest.discussionId } });
}
