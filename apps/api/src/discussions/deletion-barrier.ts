import type { DeletionManifest } from './deletion-ledger.service.js';

// Covers the small non-atomic S3/SQL boundary in the one API process. Startup
// restoration must reconcile the independent ledger before serving requests.
const pending = new Map<string, DeletionManifest>();
export function blockDeletion(manifest: DeletionManifest) { pending.set(manifest.discussionId, manifest); }
export function finishDeletion(discussionId: string) { pending.delete(discussionId); }
export function pendingDeletions() { return [...pending.values()]; }
export function deletionPending(coupleId: string) { return [...pending.values()].some(value => value.coupleId === coupleId); }
