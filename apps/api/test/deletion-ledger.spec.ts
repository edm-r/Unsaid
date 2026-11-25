import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3ServiceException } from '@aws-sdk/client-s3';
import { DeletionLedgerService, deletionLedgerSettings, type DeletionManifest } from '../src/discussions/deletion-ledger.service.js';
import { replayConfiguration } from '../src/operations/replay-deletions.js';

const manifest = (): DeletionManifest => {
  const proposerUserId = randomUUID();
  return { schemaVersion: 1, consentVersion: 1, coupleId: randomUUID(), discussionId: randomUUID(), noteId: randomUUID(),
    proposerUserId, consentingUserId: randomUUID(), deletedAt: new Date().toISOString(),
    noteCreation: { authorUserId: proposerUserId, key: randomUUID(), requestDigest: 'a'.repeat(64) } };
};
function fixture() {
  const objects = new Map<string, { bytes: Buffer; etag: string }>(); const calls: unknown[] = [];
  let sequence = 0; let loseReply = false;
  let hold: (() => Promise<void>) | undefined;
  const transport = { async send(command: GetObjectCommand | PutObjectCommand | ListObjectsV2Command) {
    calls.push(command);
    if (command instanceof PutObjectCommand) {
      const input = command.input; const key = input.Key!; const bytes = Buffer.from(input.Body as Buffer);
      const value = JSON.parse(bytes.toString('utf8')) as { state: string };
      if (value.state === 'DELETED' && hold) await hold();
      const previous = objects.get(key);
      if (input.IfNoneMatch === '*' && previous || input.IfMatch && previous?.etag !== input.IfMatch) {
        throw new S3ServiceException({ name: 'PreconditionFailed', $fault: 'client', $metadata: { httpStatusCode: 412 } });
      }
      const etag = `"${++sequence}"`; objects.set(key, { bytes, etag });
      if (loseReply && value.state === 'DELETED') { loseReply = false; throw Error('accepted response lost'); }
      return { ETag: etag };
    }
    if (command instanceof GetObjectCommand) {
      const value = objects.get(command.input.Key!);
      if (!value) throw new S3ServiceException({ name: 'NoSuchKey', $fault: 'client', $metadata: { httpStatusCode: 404 } });
      return { Body: Readable.from([value.bytes]), ContentLength: value.bytes.length, ETag: value.etag };
    }
    return { Contents: [...objects.keys()].filter(key => key.startsWith(command.input.Prefix!)).map(Key => ({ Key })), IsTruncated: false };
  }, destroy() {} };
  function service() {
    const ledger = new DeletionLedgerService();
    Object.defineProperty(ledger, 'settings', { value: { region: 'eu-north-1', bucket: 'unsaid-v3-staging-media', prefix: 'v3/deletions/test/unit/', enabled: true, isolated: true } });
    Object.defineProperty(ledger, 'client', { value: transport }); return ledger;
  }
  return { objects, calls, service, loseReply: () => { loseReply = true; }, hold: (value?: () => Promise<void>) => { hold = value; } };
}

describe('independent irreversible consent ledger and startup fencing', () => {
  it('creates acknowledged OPEN before a conditional DELETED commitment, with private encryption and stable replay', async () => {
    const f = fixture(); const ledger = f.service(); const input = manifest();
    expect(await ledger.record(input)).toEqual(input);
    expect(await ledger.record({ ...input, deletedAt: new Date(Date.now() + 1000).toISOString() })).toEqual(input);
    const puts = f.calls.filter(call => call instanceof PutObjectCommand);
    expect(puts).toHaveLength(2);
    expect(puts[0]!.input).toMatchObject({ IfNoneMatch: '*', ServerSideEncryption: 'AES256', ContentType: 'application/json' });
    expect(puts[1]!.input).toMatchObject({ IfMatch: '"1"', ServerSideEncryption: 'AES256' });
    expect(JSON.parse(Buffer.from(puts[0]!.input.Body as Buffer).toString()).state).toBe('OPEN');
    expect(JSON.parse(Buffer.from(puts[1]!.input.Body as Buffer).toString()).state).toBe('DELETED');
    expect(puts[1]!.input).not.toHaveProperty('ACL');
    await expect(ledger.record({ ...input, noteId: randomUUID() })).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
  });
  it('resolves an accepted CAS whose response was lost without a second destructive PUT', async () => {
    const f = fixture(); const ledger = f.service(); const input = manifest(); f.loseReply();
    expect(await ledger.record(input)).toEqual(input);
    expect(await ledger.read(ledger.key(input.discussionId))).toEqual(input);
    expect(f.calls.filter(call => call instanceof PutObjectCommand)).toHaveLength(2);
  });
  it('fences a genuinely delayed old CAS before listen and prevents the old process adopting the new ETag', async () => {
    const f = fixture(); const old = f.service(); const input = manifest();
    let release!: () => void; let held!: () => void;
    const waiting = new Promise<void>(resolve => { held = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    f.hold(async () => { held(); await gate; });
    const pending = old.record(input); await waiting;
    const next = f.service(); await next.fenceOpenRecords();
    release(); await expect(pending).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    f.hold();
    expect(await next.read(next.key(input.discussionId))).toBeNull();
    await expect(old.record(input)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    expect(await next.record(input)).toEqual(input);
  });
  it('preserves a committed deletion when another API incarnation fences the inventory', async () => {
    const f = fixture(); const old = f.service(); const input = manifest(); await old.record(input);
    const bytes = f.objects.get(old.key(input.discussionId))!.bytes;
    const next = f.service(); await next.fenceOpenRecords();
    expect(f.objects.get(old.key(input.discussionId))!.bytes).toEqual(bytes);
    expect(await next.record(input)).toEqual(input);
  });
  it('separates deletion and voice inventories and refuses production in unscoped unit tests', () => {
    expect(deletionLedgerSettings({ NODE_ENV: 'test' }).enabled).toBe(false);
    expect(deletionLedgerSettings({ NODE_ENV: 'test', MEDIA_OBJECT_PREFIX: 'v3/test/only-this-run/' }).prefix).toBe('v3/deletions/test/only-this-run/');
    expect(deletionLedgerSettings({ NODE_ENV: 'production' }).prefix).toBe('v3/deletions/staging/');
    expect(() => deletionLedgerSettings({ MEDIA_OBJECT_PREFIX: 'v3/voice/../../' })).toThrow();
  });
  it('requires an explicit stopped-writer, isolated database for any operator replay', () => {
    const env = { UNSAID_OPERATOR_REPLAY_DELETIONS: '1', UNSAID_RESTORE_WRITERS_STOPPED: '1', DATABASE_URL: 'postgresql://operator@postgres/unsaid_restore_abcdefgh' };
    expect(replayConfiguration(env, [])).toMatchObject({ apply: false });
    expect(replayConfiguration(env, ['--apply'])).toMatchObject({ apply: true });
    expect(() => replayConfiguration({ ...env, DATABASE_URL: 'postgresql://operator@postgres/unsaid_staging' }, ['--apply'])).toThrow();
    expect(() => replayConfiguration({ ...env, UNSAID_RESTORE_WRITERS_STOPPED: '0' }, ['--apply'])).toThrow();
    expect(() => replayConfiguration(env, ['--apply', '--force'])).toThrow();
  });
  it('lists direct deletions with a delimiter and leaves only the known couples namespace to its owner', async () => {
    const ledger = fixture().service(); const prefix = ledger.settings.prefix; const key = ledger.key(randomUUID());
    const calls: ListObjectsV2Command[] = [];
    Object.defineProperty(ledger, 'client', { value: { async send(command: ListObjectsV2Command) {
      calls.push(command);
      return { Contents: [{ Key: key }], CommonPrefixes: [{ Prefix: prefix + 'couples/' }],
        IsTruncated: true, NextContinuationToken: 'next-page' };
    } } });
    expect(await ledger.inventory('current-page')).toEqual({ keys: [key], next: 'next-page' });
    expect(calls[0]!.input).toMatchObject({ Prefix: prefix, Delimiter: '/', MaxKeys: 100, ContinuationToken: 'current-page' });
  });
  it('refuses unknown nested inventories, nested deletion keys and incomplete pagination', async () => {
    const pages = [
      { CommonPrefixes: [{ Prefix: 'v3/deletions/test/unit/unknown/' }] },
      { CommonPrefixes: [{}] },
      { Contents: [{ Key: 'v3/deletions/test/unit/couples/' + randomUUID() + '.json' }] },
      { IsTruncated: true },
    ];
    for (const page of pages) {
      const ledger = fixture().service();
      Object.defineProperty(ledger, 'client', { value: { async send() { return page; } } });
      await expect(ledger.inventory()).rejects.toThrow();
    }
  });
});
