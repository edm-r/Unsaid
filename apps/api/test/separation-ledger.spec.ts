import { createHash, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3ServiceException } from '@aws-sdk/client-s3';
import { SeparationLedgerService, separationLedgerSettings, separationManifestSchema,
  type SeparationManifest } from '../src/couples/separation-ledger.service.js';

const manifest = (): SeparationManifest => {
  const ids = [randomUUID(), randomUUID()].sort();
  return { schemaVersion: 1, kind: 'COUPLE_ENDED', consentVersion: 1, coupleId: randomUUID(),
    endedByUserId: ids[0]!, operationId: randomUUID(), requestDigest: 'a'.repeat(64), endedAt: new Date().toISOString(),
    members: [{ userId: ids[0]!, fromEpoch: 0, toEpoch: 1, minimumUserVersion: 4 },
      { userId: ids[1]!, fromEpoch: 7, toEpoch: 8, minimumUserVersion: 12 }] };
};
const prefix = 'v3/deletions/test/unit/couples/';
const failure = (status: number) => new S3ServiceException({ name: 'PreconditionFailed', $fault: 'client',
  $metadata: { httpStatusCode: status } });
type Stored = { bytes: Buffer; etag: string; declaredLength?: number };
function fixture() {
  const objects = new Map<string, Stored>();
  const calls: (GetObjectCommand | PutObjectCommand | ListObjectsV2Command)[] = [];
  let sequence = 0; let loseReply = false; let failReads = false;
  let endError: Error | undefined; let openError: Error | undefined;
  let hold: (() => Promise<void>) | undefined;
  let listing: { Contents?: { Key?: string }[]; CommonPrefixes?: { Prefix?: string }[];
    IsTruncated?: boolean; NextContinuationToken?: string } | undefined;
  const transport = { async send(command: GetObjectCommand | PutObjectCommand | ListObjectsV2Command) {
    calls.push(command);
    if (command instanceof PutObjectCommand) {
      const input = command.input; const key = input.Key!; const bytes = Buffer.from(input.Body as Buffer);
      const value = JSON.parse(bytes.toString()) as { state: string };
      if (value.state === 'OPEN' && openError) throw openError;
      if (value.state === 'ENDED' && hold) await hold();
      if (value.state === 'ENDED' && endError) { failReads = true; throw endError; }
      const previous = objects.get(key);
      if (input.IfNoneMatch === '*' && previous || input.IfMatch && previous?.etag !== input.IfMatch) throw failure(412);
      const etag = `"${++sequence}"`; objects.set(key, { bytes, etag });
      if (loseReply && value.state === 'ENDED') { loseReply = false; throw Error('accepted response lost'); }
      return { ETag: etag };
    }
    if (command instanceof GetObjectCommand) {
      if (failReads) throw Error('read unavailable');
      const value = objects.get(command.input.Key!);
      if (!value) throw new S3ServiceException({ name: 'NoSuchKey', $fault: 'client', $metadata: { httpStatusCode: 404 } });
      return { Body: Readable.from([value.bytes]), ContentLength: value.declaredLength ?? value.bytes.length, ETag: value.etag };
    }
    return listing ?? { Contents: [...objects.keys()].filter(key => key.startsWith(command.input.Prefix!))
      .map(Key => ({ Key })), IsTruncated: false };
  }, destroy() {} };
  function service() {
    const ledger = new SeparationLedgerService();
    Object.defineProperty(ledger, 'settings', { value: { region: 'eu-north-1', bucket: 'unsaid-v3-staging-media', prefix,
      enabled: true, isolated: true } });
    Object.defineProperty(ledger, 'client', { value: transport }); return ledger;
  }
  return { objects, calls, service, loseReply: () => { loseReply = true; },
    hold: (value?: () => Promise<void>) => { hold = value; },
    failEnd: (error: Error) => { endError = error; }, failOpen: (error: Error) => { openError = error; },
    listing: (value: NonNullable<typeof listing>) => { listing = value; } };
}

describe('irreversible couple-end ledger', () => {
  it('requires exactly two sorted distinct members, a member actor, and fixed one-step epochs', () => {
    const input = manifest(); expect(separationManifestSchema.parse(input)).toEqual(input);
    const invalid: unknown[] = [
      { ...input, kind: 'ENDED' }, { ...input, extra: true }, { ...input, endedByUserId: randomUUID() },
      { ...input, members: [...input.members].reverse() }, { ...input, members: [input.members[0]] },
      { ...input, members: [input.members[0], input.members[0]] },
      { ...input, members: [{ ...input.members[0], fromEpoch: -1, toEpoch: 0 }, input.members[1]] },
      { ...input, members: [{ ...input.members[0], toEpoch: 2 }, input.members[1]] },
      { ...input, members: [{ ...input.members[0], fromEpoch: 0.5, toEpoch: 1.5 }, input.members[1]] },
      { ...input, members: [{ ...input.members[0], minimumUserVersion: 0 }, input.members[1]] },
      { ...input, members: [{ ...input.members[0], fromEpoch: 2_147_483_647, toEpoch: 2_147_483_648 }, input.members[1]] },
      { ...input, members: [{ ...input.members[0], minimumUserVersion: 2_147_483_648 }, input.members[1]] },
      { ...input, members: [{ ...input.members[0], code: 'secret' }, input.members[1]] },
    ];
    for (const value of invalid) expect(separationManifestSchema.safeParse(value).success).toBe(false);
    const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    expect(separationManifestSchema.safeParse({ ...input, endedByUserId: id,
      members: [{ ...input.members[0], userId: id.toUpperCase() }, { ...input.members[1], userId: id }] }).success).toBe(false);
  });
  it('uses the exact deletion-ledger settings with a separate couples namespace', () => {
    expect(separationLedgerSettings({ NODE_ENV: 'test' })).toMatchObject({ enabled: false, prefix: 'v3/deletions/staging/couples/' });
    expect(separationLedgerSettings({ NODE_ENV: 'test', MEDIA_OBJECT_PREFIX: 'v3/test/only-this-run/' }))
      .toMatchObject({ enabled: true, isolated: true, prefix: 'v3/deletions/test/only-this-run/couples/' });
    expect(separationLedgerSettings({ NODE_ENV: 'production' }).prefix).toBe('v3/deletions/staging/couples/');
    expect(() => separationLedgerSettings({ MEDIA_OBJECT_PREFIX: 'v3/voice/../../' })).toThrow();
    expect(() => separationLedgerSettings({ MEDIA_BUCKET: 'another-bucket' })).toThrow();
  });
  it('commits acknowledged OPEN then conditional ENDED, and returns the original act to another member', async () => {
    const f = fixture(); const ledger = f.service(); const input = manifest();
    expect(await ledger.record(input)).toEqual(input);
    const candidate: SeparationManifest = { ...input, endedByUserId: input.members[1].userId,
      operationId: randomUUID(), requestDigest: 'b'.repeat(64), endedAt: new Date(Date.now() + 1000).toISOString(),
      members: input.members.map(member => ({ ...member, fromEpoch: member.fromEpoch + 3,
        toEpoch: member.toEpoch + 3, minimumUserVersion: member.minimumUserVersion + 4 })) as SeparationManifest['members'] };
    expect(await ledger.record(candidate)).toEqual(input);
    expect(await ledger.record({ ...candidate, coupleId: input.coupleId.toUpperCase() })).toEqual(input);
    expect(await ledger.read(ledger.key(input.coupleId))).toEqual(input);
    const puts = f.calls.filter(call => call instanceof PutObjectCommand);
    expect(puts).toHaveLength(2);
    expect(puts[0]!.input).toMatchObject({ IfNoneMatch: '*', ServerSideEncryption: 'AES256', ContentType: 'application/json' });
    expect(puts[1]!.input).toMatchObject({ IfMatch: '"1"', ServerSideEncryption: 'AES256' });
    expect(JSON.parse(Buffer.from(puts[0]!.input.Body as Buffer).toString()).state).toBe('OPEN');
    expect(JSON.parse(Buffer.from(puts[1]!.input.Body as Buffer).toString()).state).toBe('ENDED');
    expect(puts[1]!.input.ChecksumSHA256).toBe(createHash('sha256').update(puts[1]!.input.Body as Buffer).digest('base64'));
    expect(puts[1]!.input.ContentLength).toBeLessThanOrEqual(2048);
    expect(puts[1]!.input).not.toHaveProperty('ACL');
    const other = manifest();
    await expect(ledger.record({ ...other, coupleId: input.coupleId })).rejects.toMatchObject({ outcome: 'NOT_ATTEMPTED' });
    expect(await ledger.read(ledger.key(input.coupleId))).toEqual(input);
    expect(f.calls.filter(call => call instanceof PutObjectCommand)).toHaveLength(2);
  });
  it('resolves an accepted terminal CAS whose response was lost without a second END write', async () => {
    const f = fixture(); const ledger = f.service(); const input = manifest(); f.loseReply();
    expect(await ledger.record(input)).toEqual(input);
    expect(f.calls.filter(call => call instanceof PutObjectCommand)).toHaveLength(2);
  });
  it('returns the winning member act when two terminal CAS attempts genuinely overlap', async () => {
    const f = fixture(); const ledger = f.service(); const first = manifest();
    const other: SeparationManifest = { ...first, endedByUserId: first.members[1].userId,
      operationId: randomUUID(), requestDigest: 'b'.repeat(64) };
    let release!: () => void; let held!: () => void; let attempts = 0;
    const waiting = new Promise<void>(resolve => { held = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    f.hold(async () => { if (++attempts === 1) { held(); await gate; } });
    const delayed = ledger.record(first); await waiting;
    expect(await ledger.record(other)).toEqual(other);
    release(); expect(await delayed).toEqual(other);
    expect(await ledger.read(ledger.key(first.coupleId))).toEqual(other);
    expect(f.calls.filter(call => call instanceof PutObjectCommand)).toHaveLength(3);
  });
  it('distinguishes a possibly committed terminal PUT from explicit rejection and a failure before it', async () => {
    const uncertain = fixture(); uncertain.failEnd(Error('transport lost'));
    await expect(uncertain.service().record(manifest())).rejects.toMatchObject({ outcome: 'CAS_UNCERTAIN' });
    const rejected = fixture(); rejected.failEnd(failure(412));
    await expect(rejected.service().record(manifest())).rejects.toMatchObject({ outcome: 'NOT_ATTEMPTED' });
    const unopened = fixture(); unopened.failOpen(Error('no OPEN acknowledgement'));
    await expect(unopened.service().record(manifest())).rejects.toMatchObject({ outcome: 'NOT_ATTEMPTED' });
  });
  it('fences a delayed old END before serving, never lets its old incarnation adopt the new ETag', async () => {
    const f = fixture(); const old = f.service(); const input = manifest();
    let release!: () => void; let held!: () => void;
    const waiting = new Promise<void>(resolve => { held = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    f.hold(async () => { held(); await gate; });
    const pending = old.record(input); await waiting;
    const next = f.service(); await next.fenceOpenRecords();
    release(); await expect(pending).rejects.toMatchObject({ outcome: 'NOT_ATTEMPTED' });
    f.hold();
    expect(await next.read(next.key(input.coupleId))).toBeNull();
    await expect(old.record(input)).rejects.toMatchObject({ outcome: 'NOT_ATTEMPTED' });
    expect(await next.record(input)).toEqual(input);
  });
  it('never rewrites an already ended act while fencing another API incarnation', async () => {
    const f = fixture(); const old = f.service(); const input = manifest(); await old.record(input);
    const before = f.objects.get(old.key(input.coupleId))!.bytes;
    const next = f.service(); await next.fenceOpenRecords();
    expect(f.objects.get(old.key(input.coupleId))!.bytes).toEqual(before);
    expect(f.calls.filter(call => call instanceof PutObjectCommand)).toHaveLength(2);
  });
  it('refuses wrong identities, unknown terminal fields and bodies above the 2KiB bound', async () => {
    const f = fixture(); const ledger = f.service(); const input = manifest(); const key = ledger.key(input.coupleId);
    expect(await ledger.read(key)).toBeNull();
    for (const value of [
      { state: 'ENDED', incarnation: randomUUID(), manifest: { ...input, coupleId: randomUUID() } },
      { state: 'ENDED', incarnation: randomUUID(), manifest: input, unknown: true },
    ]) {
      f.objects.set(key, { bytes: Buffer.from(JSON.stringify(value)), etag: '"bad"' });
      await expect(ledger.read(key)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    }
    f.objects.set(key, { bytes: Buffer.alloc(2049, ' '), etag: '"too-large"' });
    await expect(ledger.read(key)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    f.objects.set(key, { bytes: Buffer.alloc(2049, ' '), etag: '"stream-too-large"', declaredLength: 1 });
    await expect(ledger.read(key)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    await expect(ledger.read('v3/deletions/staging/couples/' + input.coupleId + '.json'))
      .rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
  });
  it('lists only direct couple records, carries pagination, and rejects every nested namespace', async () => {
    const f = fixture(); const ledger = f.service(); const key = ledger.key(randomUUID());
    f.listing({ Contents: [{ Key: key }], IsTruncated: true, NextContinuationToken: 'next-page' });
    expect(await ledger.inventory('current-page')).toEqual({ keys: [key], next: 'next-page' });
    const call = f.calls[0] as ListObjectsV2Command;
    expect(call.input).toMatchObject({ Prefix: prefix, Delimiter: '/', MaxKeys: 100, ContinuationToken: 'current-page' });
    f.listing({ CommonPrefixes: [{ Prefix: prefix + 'nested/' }] });
    await expect(ledger.inventory()).rejects.toThrow('Invalid separation inventory prefix');
    f.listing({ Contents: [{ Key: prefix + 'nested/' + randomUUID() + '.json' }] });
    await expect(ledger.inventory()).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    f.listing({ IsTruncated: true });
    await expect(ledger.inventory()).rejects.toThrow('Invalid separation inventory cursor');
  });
});
