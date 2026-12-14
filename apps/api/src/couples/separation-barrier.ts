import type { SeparationManifest } from './separation-ledger.service.js';

// One serving API writer. An uncertain destructive CAS never reopens access;
// startup fences its predecessor and replays committed acts before listening.
const pending = new Map<string, SeparationManifest>();
export function blockSeparation(manifest: SeparationManifest) {
  if (!pending.has(manifest.coupleId)) pending.set(manifest.coupleId, manifest);
}
export function finishSeparation(coupleId: string) { pending.delete(coupleId); }
export function pendingSeparations() { return [...pending.values()]; }
export function separationPending(coupleId: string) { return pending.has(coupleId); }
export function userSeparationPending(userId: string, exceptCoupleId?: string) {
  return pendingSeparations().some(value => value.coupleId !== exceptCoupleId && value.members.some(member => member.userId === userId));
}
