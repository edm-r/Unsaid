/// <reference types="node" />
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Bootstrap, DiscussionResponse } from '@unsaid/contracts';
import { ApiFailure } from '../src/api/client';
import type { SessionStore } from '../src/auth/session-store';
import { OutboxCoordinator } from '../src/features/outbox/coordinator';
import { SqliteOutboxStorage, type BootstrapProtection, type OutboxDatabase, type KnownDiscussionsPage } from '../src/features/outbox/storage';

const account = '11111111-1111-4111-8111-111111111111';
const otherAccount = '22222222-2222-4222-8222-222222222222';
const couple = '33333333-3333-4333-8333-333333333333';
const otherCouple = '44444444-4444-4444-8444-444444444444';
const id = (n: number) => `55555555-5555-4555-8555-${String(n).padStart(12, '0')}`;
const date = '2026-11-07T18:00:00.000Z';
function discussion(n: number, relationship = couple, openedAt = date): DiscussionResponse {
  return { coupleId: relationship, version: n, serverNow: date,
    discussion: { id: id(n), noteId: id(n + 1000), createdAt: openedAt, openedAt, state: 'OPEN', lastSequence: '0',
      note: { id: id(n + 1000), visibility: 'SHARED', ownership: 'AUTHOR', operationId: id(n + 2000), version: 1,
        content: `Private complete body ${n}`, excerpt: `Authorized card ${n}`, shareRequest: null,
        createdAt: openedAt, updatedAt: openedAt, revealAt: openedAt, discussionId: id(n) } } };
}
function fixture(path = ':memory:', protection?: BootstrapProtection) {
  const database = new DatabaseSync(path);
  const adapter: OutboxDatabase = {
    execAsync: async sql => { database.exec(sql); },
    runAsync: async (sql, ...args) => database.prepare(sql).run(...args),
    getFirstAsync: async <T,>(sql: string, ...args: (string | number | null)[]) => (database.prepare(sql).get(...args) as T | undefined) ?? null,
    getAllAsync: async <T,>(sql: string, ...args: (string | number | null)[]) => database.prepare(sql).all(...args) as T[],
    closeAsync: async () => undefined,
  };
  const first = jest.spyOn(adapter, 'getFirstAsync'); const all = jest.spyOn(adapter, 'getAllAsync');
  return { database, adapter, first, all, storage: new SqliteOutboxStorage(async () => adapter, () => date, protection) };
}
const fixtures: ReturnType<typeof fixture>[] = [];
const make = (protection?: BootstrapProtection) => { const value = fixture(':memory:', protection); fixtures.push(value); return value; };
afterEach(() => { fixtures.splice(0).forEach(f => f.database.close()); });

it('paginates only visited threads with stable ties, bounded payload reads and no note body in the cards', async () => {
  const f = make();
  for (let n = 1; n <= 27; n++) await f.storage.saveDiscussion(account, discussion(n));
  await f.storage.saveDiscussion(otherAccount, discussion(99));
  await f.storage.saveDiscussion(account, discussion(98, otherCouple));
  f.first.mockClear(); f.all.mockClear();
  const first = await f.storage.listDiscussions(account, couple);
  expect(first.items.map(card => card.discussionId)).toEqual(Array.from({ length: 20 }, (_, i) => id(27 - i)));
  expect(first.nextCursor).toBe(id(8));
  expect(f.first.mock.calls.filter(([sql]) => sql.startsWith('SELECT payload'))).toHaveLength(20);
  expect(f.all.mock.calls[0][0]).not.toContain('payload');
  expect(f.all.mock.calls[0].at(-1)).toBe(21);
  expect(JSON.stringify(first)).not.toContain('Private complete body');
  expect(first.items.every(card => card.visibility === 'SHARED' && !('content' in card))).toBe(true);
  const second = await f.storage.listDiscussions(account, couple, first.nextCursor!);
  expect(second.items.map(card => card.discussionId)).toEqual(Array.from({ length: 7 }, (_, i) => id(7 - i)));
  expect(second.nextCursor).toBeNull();
  expect(new Set([...first.items, ...second.items].map(card => card.id)).size).toBe(27);
});

it('orders by actual opening date rather than insertion order and preserves a partner card without body', async () => {
  const f = make();
  await f.storage.saveDiscussion(account, discussion(1));
  const older = discussion(2, couple, '2026-11-01T18:00:00.000Z');
  const { operationId: unused, ...partner } = older.discussion.note as Extract<DiscussionResponse['discussion']['note'], { ownership: 'AUTHOR' }>;
  void unused;
  older.discussion.note = { ...partner, ownership: 'PARTNER', visibility: 'SHARED', discussionId: older.discussion.id };
  await f.storage.saveDiscussion(account, older);
  const page = await f.storage.listDiscussions(account, couple);
  expect(page.items.map(card => card.discussionId)).toEqual([id(1), id(2)]);
  expect(page.items[1]).toMatchObject({ ownership: 'PARTNER', visibility: 'SHARED' });
  expect(page.items[1]).not.toHaveProperty('content');
  expect(page.items[1]).not.toHaveProperty('operationId');
});

it('retains navigation through a real SQLite file close/reopen (native cipher is tested separately)', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'unsaid-known-'));
  const path = join(directory, 'synthetic.db');
  let f = fixture(path);
  try {
    await f.storage.saveDiscussion(account, discussion(1));
    f.database.close(); f = fixture(path);
    expect((await f.storage.listDiscussions(account, couple)).items[0].discussionId).toBe(id(1));
    expect(f.database.prepare('SELECT openedAt FROM known_discussions').get()).toEqual({ openedAt: date });
  } finally { f.database.close(); rmSync(directory, { recursive: true, force: true }); }
});

it('rejects malformed cursors and sizes before opening a database and resets a removed or foreign anchor', async () => {
  const open = jest.fn(); const invalid = new SqliteOutboxStorage(open);
  for (const cursor of ['malformed', "' OR 1=1 --"]) await expect(invalid.listDiscussions(account, couple, cursor)).rejects.toMatchObject({ code: 'STORAGE_INVALID_INPUT' });
  for (const limit of [0, 21, 1.5]) await expect(invalid.listDiscussions(account, couple, undefined, limit)).rejects.toMatchObject({ code: 'STORAGE_INVALID_INPUT' });
  expect(open).not.toHaveBeenCalled();
  const f = make();
  await f.storage.saveDiscussion(account, discussion(1));
  await f.storage.saveDiscussion(otherAccount, discussion(2));
  await expect(f.storage.listDiscussions(account, couple, id(2))).resolves.toEqual({ items: [], nextCursor: null, resetCursor: true });
  await f.storage.purgeDiscussion(account, couple, id(1));
  await expect(f.storage.listDiscussions(account, couple, id(1))).resolves.toEqual({ items: [], nextCursor: null, resetCursor: true });
});

it('filters SQL and SecureStore denials before loading private bodies, including a late invalidation', async () => {
  const denied = new Set<string>(); let revoked = false;
  const protection: BootstrapProtection = { invalidate: async () => { revoked = true; }, validate: async () => undefined,
    isInvalidated: async () => revoked, isDiscussionInvalidated: async (_, discussionId) => denied.has(discussionId) };
  const f = make(protection);
  for (let n = 1; n <= 3; n++) await f.storage.saveDiscussion(account, discussion(n));
  f.database.prepare('INSERT INTO denied_discussions VALUES(?,?)').run(account, id(1));
  denied.add(id(2)); f.first.mockClear();
  expect((await f.storage.listDiscussions(account, couple)).items.map(card => card.discussionId)).toEqual([id(3)]);
  const payloadReads = f.first.mock.calls.filter(([sql]) => sql.startsWith('SELECT payload'));
  expect(payloadReads).toHaveLength(1); expect(payloadReads[0].at(-1)).toBe(id(3));
  let checks = 0;
  protection.isDiscussionInvalidated = async (_, discussionId) => discussionId === id(3) ? ++checks > 1 : denied.has(discussionId);
  expect((await f.storage.listDiscussions(account, couple)).items).toEqual([]);
  revoked = true; f.first.mockClear();
  expect((await f.storage.listDiscussions(account, couple)).items).toEqual([]);
  expect(f.adapter.getFirstAsync).not.toHaveBeenCalled();
});

it('refuses corrupt or differently scoped cached bodies instead of projecting a revealed card', async () => {
  const f = make(); await f.storage.saveDiscussion(account, discussion(1));
  f.database.prepare('UPDATE known_discussions SET payload=?').run(JSON.stringify(discussion(1, otherCouple)));
  await expect(f.storage.listDiscussions(account, couple)).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
});

function coordinator(f: ReturnType<typeof fixture>) {
  let generation = 0;
  const session = { snapshot: () => ({ status: 'signedIn', accountId: account, generation }) } as SessionStore;
  const bootstrap: Bootstrap = { self: { id: account, email: 'local@example.com' }, gate: 'READY', version: 1, serverNow: date,
    invitation: null, couple: { id: couple, status: 'ACTIVE', partner: { id: otherAccount }, givenNickname: { value: 'Soleil', version: 1 }, receivedNickname: { value: 'Lune' } } };
  const value = new OutboxCoordinator({ session, storage: async () => f.storage, uuid: () => id(100),
    getBootstrap: g => g === 0 ? bootstrap : undefined, setBootstrap: () => undefined, clearBootstrap: () => undefined,
    clearNotes: () => undefined, confirmed: async () => undefined });
  return { value, change: () => { generation++; } };
}
it('does not publish a local page after its session generation changes', async () => {
  const f = make(); await f.storage.saveDiscussion(account, discussion(1));
  const c = coordinator(f); let resolve!: (page: KnownDiscussionsPage) => void;
  const page = await f.storage.listDiscussions(account, couple);
  jest.spyOn(f.storage, 'listDiscussions').mockReturnValueOnce(new Promise(done => { resolve = done; }));
  const pending = c.value.listKnownDiscussions(couple);
  await Promise.resolve(); await Promise.resolve();
  c.change(); resolve(page);
  await expect(pending).rejects.toMatchObject({ code: 'STALE_SESSION' });
});
it('filters a mounted discussion denial that arrives while a cached page is pending', async () => {
  const f = make(); await f.storage.saveDiscussion(account, discussion(1));
  const c = coordinator(f); const scope = c.value.scope()!; let resolve!: (page: KnownDiscussionsPage) => void;
  const page = await f.storage.listDiscussions(account, couple);
  jest.spyOn(f.storage, 'listDiscussions').mockReturnValueOnce(new Promise(done => { resolve = done; }));
  const pending = c.value.listKnownDiscussions(couple);
  await Promise.resolve(); await Promise.resolve();
  await c.value.handleDiscussionFailure(new ApiFailure('DISCUSSION_UNAVAILABLE'), id(1), scope, c.value.revision());
  resolve(page);
  expect((await pending).items).toEqual([]);
});
