import { PendingAccountPurges } from '../src/auth/pending-account-purges';

const account = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const operation = (n: number) => `33333333-3333-4333-8333-${String(n).padStart(12, '0')}`;
function fixture(initial: string | null = null) {
  let value = initial; let next = 0;
  const storage = { get: jest.fn(async () => value), set: jest.fn(async (data: string) => { value = data; }), remove: jest.fn(async () => { value = null; }) };
  return { storage, journal: new PendingAccountPurges(storage, () => operation(++next)), value: () => value };
}

it('serializes overlapping intents, retains only two UUID fields and reuses the same account intent', async () => {
  const f = fixture();
  const [first, retry, second] = await Promise.all([f.journal.begin(account), f.journal.begin(account), f.journal.begin(other)]);
  expect(first).toEqual(retry); expect(second.operationId).not.toBe(first.operationId);
  expect(await f.journal.list()).toEqual([first, second]);
  expect(JSON.parse(f.value()!)).toEqual([{ accountId: account, operationId: operation(1) }, { accountId: other, operationId: operation(2) }]);
  expect(f.value()!.length).toBeLessThan(2048);
});

it('completes only the exact operation and cannot erase a newer intent for the same account', async () => {
  const f = fixture(); const first = await f.journal.begin(account); const second = await f.journal.begin(other);
  await f.journal.complete(first.operationId);
  const newer = await f.journal.begin(account);
  await f.journal.complete(first.operationId);
  expect(await f.journal.list()).toEqual([second, newer]);
  await f.journal.complete(second.operationId); expect(await f.journal.list()).toEqual([newer]);
});

it('recovers an ambiguously completed native write with the same operation after a new process', async () => {
  const f = fixture();
  const original = f.storage.set.getMockImplementation()!;
  f.storage.set.mockImplementationOnce(async value => { await original(value); throw new Error('native reply lost'); });
  await expect(f.journal.begin(account)).rejects.toMatchObject({ code: 'LOCAL_CLEANUP_UNAVAILABLE' });
  const restarted = new PendingAccountPurges(f.storage, () => operation(9));
  expect(await restarted.begin(account)).toEqual({ accountId: account, operationId: operation(1) });
});

it('retains the intent when completion fails and never accepts corrupt or credential-bearing metadata', async () => {
  const f = fixture(); const intent = await f.journal.begin(account);
  f.storage.remove.mockRejectedValueOnce(new Error('native details'));
  await expect(f.journal.complete(intent.operationId)).rejects.toMatchObject({ message: 'LOCAL_CLEANUP_UNAVAILABLE' });
  expect(await f.journal.list()).toEqual([intent]);
  for (const raw of ['not-json', JSON.stringify([{ ...intent, refreshToken: 'synthetic-forbidden-field' }]), JSON.stringify([intent, intent])]) {
    const invalid = fixture(raw);
    await expect(invalid.journal.list()).rejects.toMatchObject({ code: 'LOCAL_CLEANUP_UNAVAILABLE' });
    expect(invalid.storage.remove).not.toHaveBeenCalled();
  }
});
