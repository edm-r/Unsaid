import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client, S3ServiceException, paginateListObjectsV2 } from '@aws-sdk/client-s3';
import { VOICE_MAX_BYTES } from '@unsaid/contracts';
import { DomainError } from '../common/domain-error.js';

export const bytesDigest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
export function mediaSettings(environment = process.env) {
  const region = environment.AWS_REGION ?? 'eu-north-1';
  const bucket = environment.MEDIA_BUCKET ?? 'unsaid-v3-staging-media';
  const prefix = environment.MEDIA_OBJECT_PREFIX ?? 'v3/voice/';
  if (region !== 'eu-north-1' || bucket !== 'unsaid-v3-staging-media'
    || !/^v3\/(?:voice|test\/[a-z0-9-]{1,80})\/$/.test(prefix)) throw Error('Media configuration invalid');
  if (environment.NODE_ENV === 'test' && !prefix.startsWith('v3/test/')) return { region, bucket, prefix, enabled: false };
  return { region, bucket, prefix, enabled: true };
}

@Injectable()
export class MediaStorageService implements OnApplicationShutdown {
  readonly settings = mediaSettings();
  private readonly client = new S3Client({ region: this.settings.region, maxAttempts: 2,
    requestHandler: { connectionTimeout: 3000, requestTimeout: 15_000 } });
  key(uploadId: string, part: string) {
    if (!/^[0-9a-f-]{36}$/i.test(uploadId) || !/^(?:assembled\.ogg|[0-9]{1,2}-[0-9a-f]{64})$/.test(part)) throw Error('Invalid media key');
    return `${this.settings.prefix}${uploadId}/${part}`;
  }
  private assertKey(key: string) {
    if (!this.settings.enabled || !key.startsWith(this.settings.prefix) || key.includes('..') || key.length > 512) {
      throw new DomainError('SERVICE_UNAVAILABLE', 503);
    }
  }
  async put(key: string, body: Buffer): Promise<void> {
    this.assertKey(key);
    if (!body.length || body.length > VOICE_MAX_BYTES) throw new DomainError('VOICE_INVALID', 400);
    await this.client.send(new PutObjectCommand({ Bucket: this.settings.bucket, Key: key, Body: body,
      ContentType: 'audio/ogg', ContentLength: body.length, ServerSideEncryption: 'AES256',
      ChecksumSHA256: createHash('sha256').update(body).digest('base64') }), { abortSignal: AbortSignal.timeout(20_000) });
  }
  async stream(key: string, range?: string, abortSignal?: AbortSignal): Promise<Readable> {
    this.assertKey(key);
    const signal = abortSignal ? AbortSignal.any([abortSignal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000);
    const response = await this.client.send(new GetObjectCommand({ Bucket: this.settings.bucket, Key: key, Range: range }), { abortSignal: signal })
      .catch((error: unknown) => {
        if (error instanceof S3ServiceException && error.name === 'NoSuchKey') throw new DomainError('VOICE_UPLOAD_INCOMPLETE', 409);
        throw new DomainError('SERVICE_UNAVAILABLE', 503);
      });
    if (!(response.Body instanceof Readable)) {
      await response.Body?.transformToByteArray();
      throw new DomainError('SERVICE_UNAVAILABLE', 503);
    }
    return response.Body;
  }
  async bytes(key: string, expectedBytes: number): Promise<Buffer> {
    const stream = await this.stream(key); const chunks: Buffer[] = []; let size = 0;
    try {
      for await (const raw of stream) {
        const chunk = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as Uint8Array);
        size += chunk.length;
        if (size > expectedBytes || size > VOICE_MAX_BYTES) throw new DomainError('VOICE_INVALID', 400);
        chunks.push(chunk);
      }
      if (size !== expectedBytes) throw new DomainError('VOICE_INVALID', 400);
      return Buffer.concat(chunks, size);
    } finally { stream.destroy(); }
  }
  async remove(key: string): Promise<void> {
    this.assertKey(key);
    await this.client.send(new DeleteObjectCommand({ Bucket: this.settings.bucket, Key: key }), { abortSignal: AbortSignal.timeout(20_000) });
  }
  async inventory(cursor?: string) {
    this.assertKey(this.settings.prefix);
    const pages = paginateListObjectsV2({ client: this.client, pageSize: 100, startingToken: cursor },
      { Bucket: this.settings.bucket, Prefix: this.settings.prefix }, { abortSignal: AbortSignal.timeout(20_000) });
    try {
      const { value } = await pages.next();
      return { next: value?.NextContinuationToken as string | undefined,
        objects: (value?.Contents ?? []).flatMap((object) => typeof object.Key === 'string' && object.Key.startsWith(this.settings.prefix)
          && !object.Key.includes('..') && object.LastModified instanceof Date
          ? [{ key: object.Key, modifiedAt: object.LastModified }] : []) };
    } finally { await pages.return(undefined); }
  }
  onApplicationShutdown() { this.client.destroy(); }
}
