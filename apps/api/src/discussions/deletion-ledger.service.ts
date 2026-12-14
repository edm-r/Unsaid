import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client, S3ServiceException } from '@aws-sdk/client-s3';
import { z } from 'zod';
import { DomainError } from '../common/domain-error.js';

export const deletionManifestSchema = z.object({ schemaVersion: z.literal(1), coupleId: z.uuid(),
  discussionId: z.uuid(), noteId: z.uuid(), consentVersion: z.literal(1),
  proposerUserId: z.uuid(), consentingUserId: z.uuid(), deletedAt: z.iso.datetime(),
  noteCreation: z.object({ authorUserId: z.uuid(), key: z.uuid(), requestDigest: z.string().regex(/^[0-9a-f]{64}$/) }).strict(),
}).strict().refine(value => value.proposerUserId !== value.consentingUserId
  && [value.proposerUserId, value.consentingUserId].includes(value.noteCreation.authorUserId));
export type DeletionManifest = z.infer<typeof deletionManifestSchema>;
const resource = { schemaVersion: z.literal(1), coupleId: z.uuid(), discussionId: z.uuid(), noteId: z.uuid(), consentVersion: z.literal(1) };
const openSchema = z.object({ ...resource, state: z.literal('OPEN'), incarnation: z.uuid(), fence: z.uuid() }).strict();
const recordSchema = z.discriminatedUnion('state', [openSchema,
  z.object({ state: z.literal('DELETED'), incarnation: z.uuid(), manifest: deletionManifestSchema }).strict()]);
type LedgerRecord = z.infer<typeof recordSchema>;
export class DeletionCommitError extends DomainError {
  constructor(readonly outcome: 'NOT_ATTEMPTED' | 'CAS_UNCERTAIN') { super('SERVICE_UNAVAILABLE', 503); }
}
export function deletionLedgerSettings(environment = process.env) {
  const region = environment.AWS_REGION ?? 'eu-north-1';
  const bucket = environment.MEDIA_BUCKET ?? 'unsaid-v3-staging-media';
  const mediaPrefix = environment.MEDIA_OBJECT_PREFIX ?? 'v3/voice/';
  const run = /^v3\/test\/([a-z0-9-]{1,80})\/$/.exec(mediaPrefix)?.[1];
  if (region !== 'eu-north-1' || bucket !== 'unsaid-v3-staging-media'
    || (!run && mediaPrefix !== 'v3/voice/')) throw Error('Deletion ledger configuration invalid');
  return { region, bucket, prefix: run ? `v3/deletions/test/${run}/` : 'v3/deletions/staging/',
    enabled: environment.NODE_ENV !== 'test' || !!run, isolated: !!run };
}

/** Independent of database backups. No content, e-mail, audio key or credentials. */
@Injectable()
export class DeletionLedgerService implements OnApplicationShutdown {
  readonly settings = deletionLedgerSettings();
  readonly incarnation = randomUUID();
  private readonly client = new S3Client({ region: this.settings.region, maxAttempts: 1,
    requestHandler: { connectionTimeout: 1000, requestTimeout: 1500 } });
  key(discussionId: string) {
    if (!z.uuid().safeParse(discussionId).success) throw Error('Invalid deletion identity');
    return `${this.settings.prefix}${discussionId}.json`;
  }
  private assertKey(key: string) {
    if (!this.settings.enabled || !key.startsWith(this.settings.prefix)
      || !/^[0-9a-f-]{36}\.json$/i.test(key.slice(this.settings.prefix.length))) throw new DomainError('SERVICE_UNAVAILABLE', 503);
  }
  private async readRecord(key: string): Promise<{ value: LedgerRecord; etag: string } | null> {
    this.assertKey(key);
    try {
      const response = await this.client.send(new GetObjectCommand({ Bucket: this.settings.bucket, Key: key }), { abortSignal: AbortSignal.timeout(1500) });
      if (!(response.Body instanceof Readable)) throw Error('Invalid deletion record');
      try {
        if (!response.ETag || !response.ContentLength || response.ContentLength > 2048) throw Error('Invalid deletion record');
        // The hard bound is checked both before and during stream consumption.
        let size = 0; const parts: Uint8Array[] = [];
        for await (const bytes of response.Body as AsyncIterable<Uint8Array>) {
          size += bytes.length; if (size > 2048) throw Error('Invalid deletion record'); parts.push(bytes);
        }
        const value = recordSchema.parse(JSON.parse(Buffer.concat(parts).toString('utf8')));
        if (key !== this.key(value.state === 'OPEN' ? value.discussionId : value.manifest.discussionId)) throw Error('Deletion identity mismatch');
        return { value, etag: response.ETag };
      } finally { response.Body.destroy(); }
    } catch (error) {
      if (error instanceof S3ServiceException && error.name === 'NoSuchKey') return null;
      throw new DomainError('SERVICE_UNAVAILABLE', 503);
    }
  }
  async read(key: string): Promise<DeletionManifest | null> {
    const record = await this.readRecord(key);
    return record?.value.state === 'DELETED' ? record.value.manifest : null;
  }
  private async putRecord(key: string, value: LedgerRecord, condition: { IfMatch: string } | { IfNoneMatch: '*' }) {
    const bytes = Buffer.from(JSON.stringify(value));
    const result = await this.client.send(new PutObjectCommand({ Bucket: this.settings.bucket, Key: key, Body: bytes,
      ContentType: 'application/json', ContentLength: bytes.length, ServerSideEncryption: 'AES256', ...condition,
      ChecksumSHA256: createHash('sha256').update(bytes).digest('base64') }), { abortSignal: AbortSignal.timeout(1500) });
    if (!result.ETag) throw new DomainError('SERVICE_UNAVAILABLE', 503);
    return { value, etag: result.ETag };
  }
  async record(input: DeletionManifest): Promise<DeletionManifest> {
    const manifest = deletionManifestSchema.parse(input); const key = this.key(manifest.discussionId); this.assertKey(key);
    let attempted = false;
    try {
      let current = await this.readRecord(key);
      if (!current) current = await this.putRecord(key, { schemaVersion: 1, state: 'OPEN', coupleId: manifest.coupleId,
        discussionId: manifest.discussionId, noteId: manifest.noteId, consentVersion: manifest.consentVersion,
        incarnation: this.incarnation, fence: randomUUID() }, { IfNoneMatch: '*' });
      if (current.value.state === 'DELETED') return this.sameDeletion(current.value.manifest, manifest);
      if (current.value.incarnation !== this.incarnation || current.value.coupleId !== manifest.coupleId
        || current.value.noteId !== manifest.noteId || current.value.consentVersion !== manifest.consentVersion) {
        throw new DomainError('SERVICE_UNAVAILABLE', 503);
      }
      // Never adopt a newer incarnation after a failed CAS. A startup fence
      // makes an old in-flight destructive PUT fail, even if it arrives late.
      attempted = true;
      await this.putRecord(key, { state: 'DELETED', incarnation: this.incarnation, manifest }, { IfMatch: current.etag });
      return manifest;
    } catch (error) {
      // Also resolves an accepted PUT whose response was lost. A previous
      // legitimate consent remains authoritative after a SQL rollback.
      try {
        const previous = await this.read(key);
        if (previous) return this.sameDeletion(previous, manifest);
      } catch { /* The CAS outcome is still uncertain if its read also fails. */ }
      const rejected = error instanceof S3ServiceException && [400, 403, 409, 412].includes(error.$metadata.httpStatusCode ?? 0);
      throw new DeletionCommitError(attempted && !rejected ? 'CAS_UNCERTAIN' : 'NOT_ATTEMPTED');
    }
  }
  private sameDeletion(previous: DeletionManifest, manifest: DeletionManifest) {
    if (previous.coupleId !== manifest.coupleId || previous.noteId !== manifest.noteId
      || previous.consentVersion !== manifest.consentVersion || previous.proposerUserId !== manifest.proposerUserId
      || previous.consentingUserId !== manifest.consentingUserId
      || previous.noteCreation.authorUserId !== manifest.noteCreation.authorUserId || previous.noteCreation.key !== manifest.noteCreation.key
      || previous.noteCreation.requestDigest !== manifest.noteCreation.requestDigest) throw new DomainError('SERVICE_UNAVAILABLE', 503);
    return previous;
  }
  /** Only API startup / stopped-writer restoration may fence. A running worker
   * must never rotate OPEN records belonging to the currently serving API. */
  async fenceOpenRecords() {
    let cursor: string | undefined;
    do {
      const page = await this.inventory(cursor);
      for (const key of page.keys) {
        let fenced = false;
        for (let attempt = 0; attempt < 4; attempt++) {
          const current = await this.readRecord(key);
          if (!current) throw new DomainError('SERVICE_UNAVAILABLE', 503);
          if (current.value.state === 'DELETED') { fenced = true; break; }
          try {
            await this.putRecord(key, { ...current.value, incarnation: this.incarnation, fence: randomUUID() }, { IfMatch: current.etag });
            fenced = true; break;
          } catch {
            // A former CAS either committed DELETED before our fence, or its
            // ETag will be invalidated by the next bounded fence attempt.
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
    // Couple-end records have their own schema, fencing and replay. Never
    // traverse that namespace as if it contained discussion deletions.
    for (const common of page.CommonPrefixes ?? []) {
      if (common.Prefix !== `${this.settings.prefix}couples/`) throw Error('Invalid deletion inventory prefix');
    }
    const keys = (page.Contents ?? []).map(object => object.Key);
    for (const key of keys) { if (!key) throw Error('Invalid deletion inventory'); this.assertKey(key); }
    if (page.IsTruncated && !page.NextContinuationToken) throw Error('Invalid deletion inventory cursor');
    return { keys: keys as string[], next: page.IsTruncated ? page.NextContinuationToken : undefined };
  }
  onApplicationShutdown() { this.client.destroy(); }
}
