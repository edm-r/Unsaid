// Operator-only. This directory is removed from the public API/worker image.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PrismaClient } from '../generated/prisma/client.js';
import { DatabaseService } from '../database/database.service.js';
import { transaction } from '../database/transactions.js';
import { runtimeConfig } from '../config/runtime-config.js';
import { DeletionLedgerService, type DeletionManifest } from '../discussions/deletion-ledger.service.js';
import { projectDeletion } from '../discussions/deletion-projection.js';
import { AuthConfig } from '../auth/auth-config.js';
import { SeparationLedgerService, type SeparationManifest } from '../couples/separation-ledger.service.js';
import { projectSeparation, separationEpochFloors } from '../couples/separation-projection.js';
import { invalidateRestoredPush } from '../notifications/restore-push.js';

export interface ReplayLedger {
  settings: { enabled: boolean; isolated: boolean };
  inventory(cursor?: string): Promise<{ keys: string[]; next?: string }>;
  read(key: string): Promise<DeletionManifest | null>;
  fenceOpenRecords(): Promise<void>;
}

export interface ReplaySeparationLedger extends Omit<ReplayLedger, 'read'> {
  read(key: string): Promise<SeparationManifest | null>;
}

async function readInventory<T>(ledger: Omit<ReplayLedger, 'read'> & { read(key: string): Promise<T | null> }) {
  if (!ledger.settings.enabled) throw Error('Deletion registry unavailable');
  const manifests: T[] = []; const seenKeys = new Set<string>(); const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await ledger.inventory(cursor);
    for (const key of page.keys) {
      if (seenKeys.has(key)) throw Error('Duplicate deletion registry identity'); seenKeys.add(key);
      const manifest = await ledger.read(key); if (manifest) manifests.push(manifest);
    }
    cursor = page.next;
    if (cursor && cursors.has(cursor)) throw Error('Deletion registry cursor repeated');
    if (cursor) cursors.add(cursor);
  } while (cursor);
  return { manifests, examined: seenKeys.size };
}

/** Caller keeps the restored DB isolated and every API writer stopped. Dry-run
 * does not fence or write. Invalid records abort before the first SQL mutation. */
export async function replayDeletionLedger(database: PrismaClient, ledger: ReplayLedger, apply: boolean) {
  if (!ledger.settings.enabled) throw Error('Deletion registry unavailable');
  if (apply) await ledger.fenceOpenRecords();
  const { manifests, examined } = await readInventory(ledger);
  if (apply) {
    await invalidateRestoredPush(database);
    for (const manifest of manifests) await transaction(database, tx => projectDeletion(tx, manifest, true));
  }
  return { examined, committedDeletions: manifests.length, applied: apply ? manifests.length : 0,
    openFencesRotated: apply, privateContentRead: false };
}

export async function replaySeparationLedger(database: PrismaClient, ledger: ReplaySeparationLedger, config: AuthConfig, apply: boolean) {
  if (apply) await ledger.fenceOpenRecords();
  const { manifests, examined } = await readInventory(ledger); const floors = separationEpochFloors(manifests);
  if (apply) {
    await invalidateRestoredPush(database);
    for (const manifest of manifests) await transaction(database, tx => projectSeparation(tx, manifest, config, true, floors));
  }
  return { examined, committedSeparations: manifests.length, applied: apply ? manifests.length : 0,
    openFencesRotated: apply, privateContentRead: false };
}

/** Validate both strict families completely before the first SQL mutation. */
export async function replayAllDeletionLedgers(database: PrismaClient, discussions: ReplayLedger,
  couples: ReplaySeparationLedger, config: AuthConfig, apply: boolean) {
  if (!discussions.settings.enabled || !couples.settings.enabled || discussions.settings.isolated !== couples.settings.isolated) throw Error('Registry scopes differ');
  if (apply) { await discussions.fenceOpenRecords(); await couples.fenceOpenRecords(); }
  const deleted = await readInventory(discussions); const ended = await readInventory(couples);
  const floors = separationEpochFloors(ended.manifests);
  if (apply) {
    await invalidateRestoredPush(database);
    for (const manifest of ended.manifests) await transaction(database, tx => projectSeparation(tx, manifest, config, true, floors));
    for (const manifest of deleted.manifests) await transaction(database, tx => projectDeletion(tx, manifest, true));
  }
  return { examined: deleted.examined + ended.examined, committedDeletions: deleted.manifests.length,
    committedSeparations: ended.manifests.length, applied: apply ? deleted.manifests.length + ended.manifests.length : 0,
    openFencesRotated: apply, privateContentRead: false };
}

export function replayConfiguration(environment = process.env, argv = process.argv.slice(2)) {
  const permitted = argv.length === 0 || argv.length === 1 && argv[0] === '--apply';
  const database = new URL(environment.DATABASE_URL ?? '').pathname.slice(1);
  if (!permitted || environment.UNSAID_OPERATOR_REPLAY_DELETIONS !== '1'
    || environment.UNSAID_RESTORE_WRITERS_STOPPED !== '1'
    || !/^unsaid_restore_[a-z0-9_]{8,80}$/.test(database)) throw Error('Isolated stopped-writer restoration required');
  return { database, apply: argv[0] === '--apply' };
}

async function main() {
  const selected = replayConfiguration();
  const config = runtimeConfig();
  const database = new DatabaseService({ values: config });
  const ledger = new DeletionLedgerService();
  const separations = new SeparationLedgerService();
  // A production snapshot must never consult a test registry (or vice versa).
  // This CLI only restores staging snapshots; isolated fixtures exercise the
  // exported function directly with their unique test ledger.
  if (ledger.settings.isolated || separations.settings.isolated) throw Error('Staging restoration requires the independent staging registry');
  try {
    const result = await replayAllDeletionLedgers(database.client, ledger, separations, new AuthConfig(), selected.apply);
    process.stdout.write(`${JSON.stringify({ status: 'finished', ...result })}\n`);
  } finally { ledger.onApplicationShutdown(); separations.onApplicationShutdown(); await database.onApplicationShutdown(); }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main().catch(() => { process.stderr.write('Deletion restoration refused; no private data displayed.\n'); process.exitCode = 1; });
}
