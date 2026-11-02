import { Prisma, type PrismaClient } from '../src/generated/prisma/client.js';
import { transaction, type Transaction } from '../src/database/transactions.js';

function adapterError(kind: string, originalCode = '40001'): Error {
  // Shape of @prisma/driver-adapter-utils 7.10.1, including its non-message
  // discrimination. adapter-pg maps both 40001 and 40P01 to this conflict kind.
  return Object.assign(new Error(kind), {
    name: 'DriverAdapterError', cause: { kind, originalCode },
  });
}

function prismaError(code: string, meta?: Record<string, unknown>): Error {
  return new Prisma.PrismaClientKnownRequestError('Query failed', { code, clientVersion: '7.10.1', meta });
}

function clientWithFailures(failures: unknown[]) {
  let attempts = 0;
  const client = {
    async $transaction<T>(run: (tx: Transaction) => Promise<T>): Promise<T> {
      const attempt = attempts++;
      const result = await run({} as Transaction);
      if (attempt < failures.length) throw failures[attempt];
      return result;
    },
  } as unknown as PrismaClient;
  return { client, attempts: () => attempts };
}

describe('serializable transaction retries', () => {
  it.each([
    ['Prisma serialization conflict', prismaError('P2034')],
    ['concurrent unique-key creation', prismaError('P2002')],
    ['adapter COMMIT serialization conflict', adapterError('TransactionWriteConflict')],
    ['adapter COMMIT deadlock', adapterError('TransactionWriteConflict', '40P01')],
    ['raw-query serialization conflict', prismaError('P2010', { driverAdapterError: adapterError('TransactionWriteConflict') })],
    ['raw-query deadlock', prismaError('P2010', { driverAdapterError: adapterError('TransactionWriteConflict', '40P01') })],
  ])('restarts the complete rolled-back transaction after %s', async (_name, error) => {
    const fixture = clientWithFailures([error]);
    let executions = 0;
    await expect(transaction(fixture.client, async () => ++executions)).resolves.toBe(2);
    expect(fixture.attempts()).toBe(2);
    expect(executions).toBe(2);
  });

  it.each([
    ['connection failure with unknown commit outcome', adapterError('DatabaseNotReachable', '08006')],
    ['raw-query constraint failure', prismaError('P2010', { driverAdapterError: adapterError('ForeignKeyConstraintViolation', '23503') })],
    ['query syntax failure', prismaError('P2010', { driverAdapterError: adapterError('postgres', '42601') })],
    ['unrelated nested error', prismaError('P2028', { driverAdapterError: adapterError('TransactionWriteConflict') })],
    ['message that resembles a conflict', new Error('DriverAdapterError: TransactionWriteConflict 40001 P2034')],
    ['unidentified structured cause', { cause: { kind: 'TransactionWriteConflict' } }],
    ['missing adapter cause', { name: 'DriverAdapterError', cause: null }],
    ['null error', null],
  ])('does not repeat side effects after %s', async (_name, error) => {
    const fixture = clientWithFailures([error]);
    let executions = 0;
    await expect(transaction(fixture.client, async () => ++executions)).rejects.toBe(error);
    expect(fixture.attempts()).toBe(1);
    expect(executions).toBe(1);
  });

  it('stops after five attempts and preserves the final conflict', async () => {
    const errors = Array.from({ length: 5 }, () => adapterError('TransactionWriteConflict'));
    const fixture = clientWithFailures(errors);
    await expect(transaction(fixture.client, async () => undefined)).rejects.toBe(errors[4]);
    expect(fixture.attempts()).toBe(5);
  });
});
