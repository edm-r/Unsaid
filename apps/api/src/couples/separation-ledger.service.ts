import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client, S3ServiceException } from '@aws-sdk/client-s3';
import { z } from 'zod';
import { DomainError } from '../common/domain-error.js';
import { DeletionCommitError, deletionLedgerSettings } from '../discussions/deletion-ledger.service.js';

const memberSchema = z.object({ userId: z.uuid(), fromEpoch: z.number().int().min(0).max(2_147_483_646),
  toEpoch: z.number().int().min(1).max(2_147_483_647), minimumUserVersion: z.number().int().min(1).max(2_147_483_647),
}).strict().refine(value => value.toEpoch === value.fromEpoch + 1);
const sortedMembers = (members: readonly string[]) => members[0]!.toLowerCase() < members[1]!.toLowerCase();
const memberIdsSchema = z.tuple([z.uuid(), z.uuid()]).refine(sortedMembers);
export const separationManifestSchema = z.object({ schemaVersion: z.literal(1), kind: z.literal('COUPLE_ENDED'),
  consentVersion: z.literal(1), coupleId: z.uuid(), endedByUserId: z.uuid(), operationId: z.uuid(),
  requestDigest: z.string().regex(/^[0-9a-f]{64}$/), endedAt: z.iso.datetime(),
  members: z.tuple([memberSchema, memberSchema]),
}).strict().refine(value => sortedMembers(value.members.map(member => member.userId))
  && value.members.some(member => member.userId.toLowerCase() === value.endedByUserId.toLowerCase()));
export type SeparationManifest = z.infer<typeof separationManifestSchema>;
const openSchema = z.object({ schemaVersion: z.literal(1), state: z.literal('OPEN'), coupleId: z.uuid(),
  consentVersion: z.literal(1), memberUserIds: memberIdsSchema, incarnation: z.uuid(), fence: z.uuid(),
}).strict();
// ENDED is the terminal ledger state; its immutable manifest kind is COUPLE_ENDED.
const recordSchema = z.discriminatedUnion('state', [openSchema,
  z.object({ state: z.literal('ENDED'), incarnation: z.uuid(), manifest: separationManifestSchema }).strict()]);
type LedgerRecord = z.infer<typeof recordSchema>;

export function separationLedgerSettings(environment = process.env) {
  const settings = deletionLedgerSettings(environment);
  return { ...settings, prefix: `${settings.prefix}couples/` };
}

/** Independent, content-free irreversible act. Contains no invitation code or key. */
@Injectable()
export class SeparationLedgerService implements OnApplicationShutdown {
  readonly settings = separationLedgerSettings();
  readonly incarnation = randomUUID();
  private readonly client = new S3Client({ region: this.settings.region, maxAttempts: 1,
    requestHandler: { connectionTimeout: 1000, requestTimeout: 1500 } });
  key(coupleId: string) {
    if (!z.uuid().safeParse(coupleId).success) throw Error('Invalid separation identity');
    return `${this.settings.prefix}${coupleId.toLowerCase()}.json`;
  }
  private assertKey(key: string) {
    if (!this.settings.enabled || !key.startsWith(this.settings.prefix)
      || !/^[0-9a-f-]{36}\.json$/i.test(key.slice(this.settings.prefix.length))) throw new DomainError('SERVICE_UNAVAILABLE', 503);
  }
  private async readRecord(key: string): Promise<{ value: LedgerRecord; etag: string } | null> {
    this.assertKey(key);
    try {
      const response = await this.client.send(new GetObjectCommand({ Bucket: this.settings.bucket, Key: key }), { abortSignal: AbortSignal.timeout(1500) });
      if (!(response.Body instanceof Readable)) throw Error('Invalid separation record');
      try {
        if (!response.ETag || !response.ContentLength || response.ContentLength > 2048) throw Error('Invalid separation record');
        let size = 0; const parts: Uint8Array[] = [];
        for await (const bytes of response.Body as AsyncIterable<Uint8Array>) {
          size += bytes.length; if (size > 2048) throw Error('Invalid separation record'); parts.push(bytes);
        }
        const value = recordSchema.parse(JSON.parse(Buffer.concat(parts).toString('utf8')));
        if (key !== this.key(value.state === 'OPEN' ? value.coupleId : value.manifest.coupleId)) throw Error('Separation identity mismatch');
        return { value, etag: response.ETag };
      } finally { response.Body.destroy(); }
    } catch (error) {
      if (error instanceof S3ServiceException && error.name === 'NoSuchKey') return null;
      throw new DomainError('SERVICE_UNAVAILABLE', 503);
    }
  }
  async read(key: string): Promise<SeparationManifest | null> {
    const record = await this.readRecord(key);
    return record?.value.state === 'ENDED' ? record.value.manifest : null;
  }
  private async putRecord(key: string, value: LedgerRecord, condition: { IfMatch: string } | { IfNoneMatch: '*' }) {
    const bytes = Buffer.from(JSON.stringify(value));
    const result = await this.client.send(new PutObjectCommand({ Bucket: this.settings.bucket, Key: key, Body: bytes,
      ContentType: 'application/json', ContentLength: bytes.length, ServerSideEncryption: 'AES256', ...condition,
      ChecksumSHA256: createHash('sha256').update(bytes).digest('base64') }), { abortSignal: AbortSignal.timeout(1500) });
    if (!result.ETag) throw new DomainError('SERVICE_UNAVAILABLE', 503);
    return { value, etag: result.ETag };
  }
  async record(input: SeparationManifest): Promise<SeparationManifest> {
    const manifest = separationManifestSchema.parse(input); const key = this.key(manifest.coupleId); this.assertKey(key);
    let attempted = false;
    try {
      let current = await this.readRecord(key);
      if (!current) current = await this.putRecord(key, { schemaVersion: 1, state: 'OPEN', coupleId: manifest.coupleId,
        consentVersion: manifest.consentVersion, memberUserIds: manifest.members.map(member => member.userId) as [string, string],
        incarnation: this.incarnation, fence: randomUUID() }, { IfNoneMatch: '*' });
      if (current.value.state === 'ENDED') return this.sameEnding(current.value.manifest, manifest);
      if (current.value.incarnation !== this.incarnation
        || current.value.coupleId.toLowerCase() !== manifest.coupleId.toLowerCase()
        || current.value.consentVersion !== manifest.consentVersion
        || current.value.memberUserIds.some((id, index) => id.toLowerCase() !== manifest.members[index]!.userId.toLowerCase())) {
        throw new DomainError('SERVICE_UNAVAILABLE', 503);
      }
      // A failed CAS never adopts a newer incarnation or retries a destructive PUT.
      attempted = true;
      await this.putRecord(key, { state: 'ENDED', incarnation: this.incarnation, manifest }, { IfMatch: current.etag });
      return manifest;
    } catch (error) {
      // An accepted PUT remains authoritative even when its response or SQL commit is lost.
      try {
        const previous = await this.read(key);
        if (previous) return this.sameEnding(previous, manifest);
      } catch { /* Preserve an uncertain destructive CAS outcome when its read also fails. */ }
      const rejected = error instanceof S3ServiceException && [400, 403, 409, 412].includes(error.$metadata.httpStatusCode ?? 0);
      throw new DeletionCommitError(attempted && !rejected ? 'CAS_UNCERTAIN' : 'NOT_ATTEMPTED');
    }
  }
  private sameEnding(previous: SeparationManifest, candidate: SeparationManifest) {
    if (previous.coupleId.toLowerCase() !== candidate.coupleId.toLowerCase()
      || previous.members.some((member, index) => member.userId.toLowerCase() !== candidate.members[index]!.userId.toLowerCase())) {
      throw new DomainError('SERVICE_UNAVAILABLE', 503);
    }
    // A concurrent authorized member returns the original act, never new epochs or operation identity.
    return previous;
  }
  /** Only API startup / stopped-writer restoration may rotate OPEN incarnations. */
  async fenceOpenRecords() {
    let cursor: string | undefined;
    do {
      const page = await this.inventory(cursor);
      for (const key of page.keys) {
        let fenced = false;
        for (let attempt = 0; attempt < 4; attempt++) {
          const current = await this.readRecord(key);
          if (!current) throw new DomainError('SERVICE_UNAVAILABLE', 503);
          if (current.value.state === 'ENDED') { fenced = true; break; }
          try {
            await this.putRecord(key, { ...current.value, incarnation: this.incarnation, fence: randomUUID() }, { IfMatch: current.etag });
            fenced = true; break;
          } catch {
            // A delayed END either won before the fence or its ETag is now obsolete.
          }
        }
        if (!fenced) throw new DomainError('SERVICE_UNAVAILABLE', 503);
      }
      cursor = page.next;
    } while (cursor);
  }
  async inventory(cursor?: string) {
    if (!this.settings.enabled) throw new DomainError('SERVICE_UNAVAILABLE', 503);
    const page = await this.client.send(new ListObjectsV2Command({ Bucket: this.settings.bucket,
      Prefix: this.settings.prefix, Delimiter: '/', MaxKeys: 100, ContinuationToken: cursor }), { abortSignal: AbortSignal.timeout(5000) });
    if (page.CommonPrefixes?.length) throw Error('Invalid separation inventory prefix');
    const keys = (page.Contents ?? []).map(object => object.Key);
    for (const key of keys) { if (!key) throw Error('Invalid separation inventory'); this.assertKey(key); }
    if (page.IsTruncated && !page.NextContinuationToken) throw Error('Invalid separation inventory cursor');
    return { keys: keys as string[], next: page.IsTruncated ? page.NextContinuationToken : undefined };
  }
  onApplicationShutdown() { this.client.destroy(); }
}
