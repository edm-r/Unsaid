import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { DomainError } from '../common/domain-error.js';

export type Transaction = Prisma.TransactionClient;

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : undefined;
}

function adapterWriteConflict(value: unknown): boolean {
  const error = record(value);
  return error?.name === 'DriverAdapterError' && record(error.cause)?.kind === 'TransactionWriteConflict';
}

function retryableConflict(error: unknown): boolean {
  const details = record(error);
  if (details?.code === 'P2034' || details?.code === 'P2002') return true;
  // Prisma 7.10's pg adapter can expose COMMIT conflicts directly, while raw
  // queries wrap the same structured cause in P2010. Both mean the transaction
  // was rolled back. Never infer a safe retry from an error's message text.
  return adapterWriteConflict(error) || (details?.code === 'P2010'
    && adapterWriteConflict(record(details.meta)?.driverAdapterError));
}

export async function transaction<T>(client: PrismaClient, run: (tx: Transaction) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await client.$transaction(run, { isolationLevel: 'Serializable', maxWait: 5000, timeout: 10000 });
    } catch (error) {
      if (!retryableConflict(error) || attempt >= 4) throw error;
      await new Promise((resolve) => setTimeout(resolve, 10 * 2 ** attempt));
    }
  }
}
export async function lock(tx: Transaction, key: string): Promise<void> {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text`;
}
export async function now(tx: Transaction): Promise<Date> {
  const rows = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
  if (!rows[0]) throw new DomainError('SERVICE_UNAVAILABLE', 503);
  return rows[0].now;
}
export async function lockUsers(tx: Transaction, ids: string[]): Promise<void> {
  for (const id of [...new Set(ids)].sort()) {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${id}::uuid FOR UPDATE`;
  }
}
