import { randomUUID } from 'node:crypto';
import type { AuthConfig } from '../src/auth/auth-config.js';
import type { Transaction } from '../src/database/transactions.js';
import type { CoupleSeparation } from '../src/generated/prisma/client.js';
import type { SeparationManifest } from '../src/couples/separation-ledger.service.js';
import { projectSeparation, separationEpochFloors } from '../src/couples/separation-projection.js';
import { BootstrapService } from '../src/couples/bootstrap.service.js';
import { blockSeparation, finishSeparation } from '../src/couples/separation-barrier.js';

const jest = (import.meta as ImportMeta & { jest: typeof globalThis.jest }).jest;
const [a, b] = [randomUUID(), randomUUID()].sort() as [string, string];
const coupleId = randomUUID(); const laterCouple = randomUUID(); const at = new Date('2026-11-25T22:00:00Z');
function manifest(couple = coupleId, from = 0): SeparationManifest {
  return { schemaVersion: 1, kind: 'COUPLE_ENDED', consentVersion: 1, coupleId: couple,
    endedByUserId: a, operationId: randomUUID(), requestDigest: 'a'.repeat(64), endedAt: at.toISOString(),
    members: [a, b].map(userId => ({ userId, fromEpoch: from, toEpoch: from + 1, minimumUserVersion: 17 })) as SeparationManifest['members'] };
}
function fixture() {
  const users = new Map([a, b].map(id => [id, { id, email: `${id}@example.test`, invitationEpoch: 0, version: 4,
    separatedCoupleId: null as string | null, separatedAt: null as Date | null }]));
  const couple = { id: coupleId, status: 'PENDING_NICKNAMES', endedAt: null as Date | null, version: 1, notesVersion: 0,
    memberships: [a, b].map(userId => ({ userId, coupleId, endedAt: null as Date | null })), nicknames: [] };
  const invitations = [a, b].map(ownerId => ({ id: randomUUID(), ownerId, epoch: 0, codeDigest: 'old',
    codeEnvelope: 'old', consumedAt: null as Date | null, revokedAt: null as Date | null }));
  const rows = new Map<string, CoupleSeparation>(); const receipts = new Map<string, { coupleId: string; requestDigest: string }>();
  const laterMembers = new Set<string>(); const purge = jest.fn(); const locks: string[] = [];
  const code = jest.fn(() => 'NEW001');
  const config = { crypto: { invitationCode: code, digest: (_domain: string, value: string) => value,
    encrypt: (_domain: string, _id: string, value: { code: string }) => value.code,
    decrypt: (_domain: string, _id: string, value: string) => ({ code: value }) } } as unknown as AuthConfig;
  const tx = {
    $queryRaw: async (query: TemplateStringsArray, ...values: unknown[]) => {
      const sql = query.join(''); if (sql.includes('clock_timestamp')) return [{ now: at }];
      if (sql.includes('FOR UPDATE')) locks.push(`${sql.includes('"Couple"') ? 'Couple' : 'User'}:${values[0]}`);
      return [];
    },
    couple: {
      findUnique: async () => couple,
      update: async ({ data }: { data: { endedAt: Date; status: string } }) => { Object.assign(couple, data); },
    },
    membership: {
      updateMany: async ({ where, data }: { where: { coupleId: string }; data: { endedAt: Date } }) => {
        for (const row of couple.memberships) if (row.coupleId === where.coupleId && !row.endedAt) row.endedAt = data.endedAt;
      },
      findFirst: async ({ where }: { where: { userId: string } }) => laterMembers.has(where.userId) ? { coupleId: laterCouple }
        : couple.memberships.some(row => row.userId === where.userId && !row.endedAt) ? { ...couple.memberships[0], couple } : null,
    },
    user: {
      findUnique: async ({ where }: { where: { id: string } }) => users.get(where.id) ?? null,
      update: async ({ where, data }: { where: { id: string }; data: object }) => Object.assign(users.get(where.id)!, data),
    },
    invitation: {
      findFirst: async ({ where }: { where: { ownerId: string; epoch: number; consumedAt?: null; revokedAt?: null } }) => invitations.find(row =>
        row.ownerId === where.ownerId && row.epoch === where.epoch
        && (where.consumedAt !== null || row.consumedAt === null) && (where.revokedAt !== null || row.revokedAt === null)) ?? null,
      updateMany: async ({ where, data }: { where: { ownerId: string; epoch: { lt: number } }; data: { revokedAt: Date; codeEnvelope: null } }) => {
        for (const row of invitations) if (row.ownerId === where.ownerId && row.epoch < where.epoch.lt && !row.revokedAt && !row.consumedAt) Object.assign(row, data);
      },
      create: async ({ data }: { data: typeof invitations[number] }) => { invitations.push({ ...data, revokedAt: null, consumedAt: null }); },
    },
    coupleSeparation: {
      findUnique: async ({ where }: { where: { coupleId: string } }) => rows.get(where.coupleId) ?? null,
      upsert: async ({ where, create, update }: { where: { coupleId: string }; create: CoupleSeparation; update: object }) => {
        const old = rows.get(where.coupleId); if (old) Object.assign(old, update);
        else rows.set(where.coupleId, { ...create, purgedAt: create.purgedAt ?? null, attempts: create.attempts ?? 0, availableAt: create.availableAt ?? at });
      },
    },
    coupleSeparationReceipt: {
      findUnique: async ({ where }: { where: { authorUserId_operationId: { authorUserId: string; operationId: string } } }) => {
        const key = where.authorUserId_operationId; return receipts.get(`${key.authorUserId}:${key.operationId}`) ?? null;
      },
      create: async ({ data }: { data: { authorUserId: string; operationId: string; coupleId: string; requestDigest: string } }) => {
        receipts.set(`${data.authorUserId}:${data.operationId}`, data);
      },
    },
    nicknameAssignment: { deleteMany: jest.fn() }, noteOutbox: { deleteMany: jest.fn() }, discussionOutbox: { deleteMany: jest.fn() },
    discussionLifecycleOutbox: { deleteMany: jest.fn() }, discussionClosure: { deleteMany: jest.fn(), updateMany: jest.fn() },
    note: { deleteMany: purge }, coupleLifecycleOutbox: { upsert: jest.fn() },
    activity: { findMany: async () => [], deleteMany: jest.fn() },
  };
  return { tx: tx as unknown as Transaction, raw: tx, config, users, invitations, rows, receipts, couple, laterMembers, code, purge, locks };
}

describe('one-person separation projection and invitation floors', () => {
  it('ends both incomplete-nickname memberships, locks Couple before sorted Users, and generates two codes once', async () => {
    const f = fixture(); const act = manifest();
    await projectSeparation(f.tx, act, f.config, false); const codes = f.invitations.filter(row => row.epoch === 1);
    expect(f.couple.status).toBe('ENDED'); expect(f.couple.memberships.every(row => row.endedAt)).toBe(true);
    expect(f.locks.slice(0, 3)).toEqual([`Couple:${coupleId}`, `User:${a}`, `User:${b}`]);
    expect(codes).toHaveLength(2); expect(f.invitations.filter(row => row.epoch === 0).every(row => row.revokedAt)).toBe(true);
    expect([...f.users.values()].every(user => user.version === 17 && user.invitationEpoch === 1)).toBe(true);
    expect(f.purge).not.toHaveBeenCalled();
    await projectSeparation(f.tx, act, f.config, true); await projectSeparation(f.tx, act, f.config, true);
    expect(f.code).toHaveBeenCalledTimes(2); expect(f.invitations.filter(row => row.epoch === 1)).toEqual(codes);
    expect(f.receipts.size).toBe(1); expect(f.raw.coupleLifecycleOutbox.upsert).toHaveBeenCalledTimes(1);
    expect(f.purge).toHaveBeenCalledWith({ where: { coupleId } });
  });
  it('preserves a later current couple, consumed invitation and higher bootstrap version on replay of old END', async () => {
    const f = fixture(); const act = manifest();
    for (const user of f.users.values()) { user.invitationEpoch = 3; user.version = 99; f.laterMembers.add(user.id); }
    const later = { ...f.invitations[0]!, id: randomUUID(), epoch: 3, codeEnvelope: null as unknown as string, consumedAt: at };
    f.invitations.push(later);
    await projectSeparation(f.tx, act, f.config, true);
    expect(f.code).not.toHaveBeenCalled(); expect(later.consumedAt).toBe(at);
    expect([...f.users.values()].every(user => user.invitationEpoch === 3 && user.version === 99 && user.separatedCoupleId === null)).toBe(true);
    expect(f.laterMembers.size).toBe(2); expect(f.purge).toHaveBeenCalledWith({ where: { coupleId } });
  });
  it('preserves a later unlinked current code and uses maximum floors independent of registry order', async () => {
    const f = fixture(); const old = manifest(); const latest = manifest(laterCouple, 1);
    for (const user of f.users.values()) user.invitationEpoch = 2;
    const laterCode = { ...f.invitations[0]!, id: randomUUID(), epoch: 2, codeEnvelope: 'LATER' };
    const otherCode = { ...f.invitations[1]!, id: randomUUID(), epoch: 2, codeEnvelope: 'OTHER' };
    f.invitations.push(laterCode, otherCode);
    expect([...separationEpochFloors([old, latest])]).toEqual([...separationEpochFloors([latest, old])]);
    await projectSeparation(f.tx, old, f.config, true, separationEpochFloors([latest, old]));
    expect(f.code).not.toHaveBeenCalled(); expect(laterCode.codeEnvelope).toBe('LATER'); expect(otherCode.codeEnvelope).toBe('OTHER');
    expect(laterCode.revokedAt).toBeNull();
  });
  it('rejects conflicting independent acts for the same participant generation before any projection', () => {
    expect(() => separationEpochFloors([manifest(), manifest(laterCouple)])).toThrow('Conflicting separation invitation epoch');
  });
  it('does not fabricate users or sessions when restoring an image older than signup', async () => {
    const f = fixture(); f.users.clear(); await projectSeparation(f.tx, manifest(), f.config, true);
    expect(f.code).not.toHaveBeenCalled(); expect(f.users.size).toBe(0); expect(f.rows.size).toBe(1);
  });
  it('distinguishes never-linked and separated solo bootstrap, suppressing the summary on a new membership', async () => {
    const f = fixture(); for (const member of f.couple.memberships) member.endedAt = at;
    const bootstrap = new BootstrapService(f.config);
    expect(await bootstrap.read(f.tx, a)).not.toHaveProperty('separation');
    await projectSeparation(f.tx, manifest(), f.config, true);
    expect(await bootstrap.read(f.tx, a)).toMatchObject({ gate: 'INVITATION', couple: null,
      separation: { coupleId, endedAt: at.toISOString() }, invitation: { code: 'NEW001' } });
    f.raw.membership.findFirst = async () => ({ couple: { ...f.couple, id: laterCouple, status: 'PENDING_NICKNAMES',
      memberships: [a, b].map(userId => ({ userId, endedAt: null })), nicknames: [] } }) as never;
    expect(await bootstrap.read(f.tx, a)).not.toHaveProperty('separation');
    expect((await bootstrap.read(f.tx, a)).couple?.id).toBe(laterCouple);
  });
  it('fences solo bootstrap during an ambiguous act but permits only its own committed response path', async () => {
    const f = fixture(); const act = manifest(); const bootstrap = new BootstrapService(f.config); blockSeparation(act);
    try {
      await expect(bootstrap.read(f.tx, a)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
      await projectSeparation(f.tx, act, f.config, false);
      expect((await bootstrap.read(f.tx, a, coupleId)).gate).toBe('INVITATION');
    } finally { finishSeparation(coupleId); }
  });
});
