import type { PrismaClient } from '../generated/prisma/client.js';
import { now, transaction } from '../database/transactions.js';

/** Operator restore only, with writers/network stopped. Never called by a normal
 * app restart. A stale snapshot cannot revive logged-out device bindings or
 * redeliver historical provider requests. Fresh registration does not backfill. */
export async function invalidateRestoredPush(database: PrismaClient) {
  await transaction(database, async tx => {
    const time = await now(tx);
    await tx.pushDelivery.deleteMany();
    await tx.pushDevice.updateMany({ data: { revokedAt: time, tokenEnvelope: null, tokenDigest: null, version: { increment: 1 } } });
  });
}
