import { PendingCoupleSeparations } from '../src/auth/pending-couple-separations';

const account = '11111111-1111-4111-8111-111111111111';
const couple = '22222222-2222-4222-8222-222222222222';
const other = '33333333-3333-4333-8333-333333333333';
const operation = (n: number) => `44444444-4444-4444-8444-${String(n).padStart(12, '0')}`;
function fixture(initial: string | null = null) {
  let value = initial; let next = 0;
  const storage = { get: jest.fn(async () => value), set: jest.fn(async (data: string) => { value = data; }), remove: jest.fn(async () => { value = null; }) };
  return { storage, journal: new PendingCoupleSeparations(storage, () => operation(++next)), value: () => value };
}

it('serializes confirmations per account/couple and stores only bounded UUID recovery metadata', async () => {
  const f = fixture();
  const [first, same, second] = await Promise.all([f.journal.begin(account, couple), f.journal.begin(account, couple), f.journal.begin(other, couple)]);
  expect(first).toEqual(same); expect(second.operationId).not.toBe(first.operationId);
  expect(await f.journal.list()).toEqual([first, second]);
  expect(Object.keys(first).sort()).toEqual(['accountId', 'coupleId', 'kind', 'operationId']);
  expect(f.value()!.length).toBeLessThan(2048);
});

it('recovers the same operation when the native write succeeded but its reply was lost', async () => {
  const f = fixture(); const write = f.storage.set.getMockImplementation()!;
  f.storage.set.mockImplementationOnce(async value => { await write(value); throw new Error('reply lost'); });
  await expect(f.journal.begin(account, couple)).rejects.toMatchObject({ code: 'LOCAL_CLEANUP_UNAVAILABLE' });
  const restarted = new PendingCoupleSeparations(f.storage, () => operation(9));
  expect(await restarted.begin(account, couple)).toEqual({ kind: 'CONFIRMATION', accountId: account, coupleId: couple, operationId: operation(1) });
});

it('makes a canonical END monotone and prevents a late LINKED completion from removing its purge', async () => {
  const f = fixture(); const attempt = await f.journal.begin(account, couple);
  const purge = await f.journal.markEnded(account, couple);
  await f.journal.complete(attempt);
  expect(await f.journal.list()).toEqual([purge]);
  await expect(f.journal.begin(account, couple)).rejects.toMatchObject({ code: 'LOCAL_CLEANUP_UNAVAILABLE' });
  await f.journal.complete(purge); expect(await f.journal.list()).toEqual([]);
});

it('retains a canonical purge after a failed completion and isolates another account or cycle', async () => {
  const f = fixture(); const first = await f.journal.markEnded(account, couple);
  const second = await f.journal.begin(account, other);
  f.storage.set.mockRejectedValueOnce(new Error('full secure storage'));
  await expect(f.journal.complete(first)).rejects.toMatchObject({ code: 'LOCAL_CLEANUP_UNAVAILABLE' });
  expect(await f.journal.list()).toEqual([first, second]);
  await f.journal.complete(second); expect(await f.journal.list()).toEqual([first]);
});

it.each(['not-json', JSON.stringify([{ kind: 'PURGE', accountId: account, coupleId: couple, refreshToken: 'forbidden' }]),
  JSON.stringify(Array(2).fill({ kind: 'PURGE', accountId: account, coupleId: couple }))])('fails closed for malformed, credential-bearing or duplicate metadata (%s)', async raw => {
  const f = fixture(raw);
  await expect(f.journal.list()).rejects.toMatchObject({ code: 'LOCAL_CLEANUP_UNAVAILABLE' });
  expect(f.storage.remove).not.toHaveBeenCalled();
});
