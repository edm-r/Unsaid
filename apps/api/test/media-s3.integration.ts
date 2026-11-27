import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { Readable } from 'node:stream';
import { get as httpGet } from 'node:http';
import { HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { voiceUploadResponseSchema, VOICE_CHUNK_BYTES } from '@unsaid/contracts';
import { chatFixture, type TestAccount } from './chat-fixture.js';
import { MediaStorageService, bytesDigest } from '../src/media/media-storage.service.js';
import { ChatWorker } from '../src/discussions/chat-worker.js';
import { validateVoice } from '../src/media/ogg-validation.js';

const jest = (import.meta as ImportMeta & { jest: typeof globalThis.jest }).jest;
const enabled = process.env.ALLOW_SERVER_MEDIA_TESTS === '1';
if (enabled && (process.env.ALLOW_SERVER_INTEGRATION_TESTS !== '1' || process.env.NODE_ENV !== 'test'
  || !/^v3\/test\/[a-z0-9-]{16,80}\/$/.test(process.env.MEDIA_OBJECT_PREFIX ?? ''))) throw Error('Real media tests require a unique isolated AWS prefix');

function encode(seconds: number) {
  return execFileSync('/usr/bin/ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
    '-t', String(seconds), '-ac', '1', '-c:a', 'libopus', '-b:a', '24k', '-f', 'ogg', 'pipe:1'], { maxBuffer: 6 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'], timeout: 30_000 });
}
function manifest(bytes: Buffer, durationMs: number) {
  const chunks = [];
  for (let start = 0; start < bytes.length; start += VOICE_CHUNK_BYTES) {
    const part = bytes.subarray(start, start + VOICE_CHUNK_BYTES);
    chunks.push({ index: chunks.length, byteSize: part.length, sha256: bytesDigest(part) });
  }
  return { contentType: 'audio/ogg' as const, codec: 'opus' as const, channels: 1 as const,
    byteSize: bytes.length, durationMs, sha256: bytesDigest(bytes), chunks };
}

(enabled ? describe : describe.skip)('real private S3, Opus decoding, Range and cleanup on isolated AWS data', () => {
  let f: Awaited<ReturnType<typeof chatFixture>>; let storage: MediaStorageService; let worker: ChatWorker;
  let bytes: Buffer; const couples: string[] = [];
  beforeAll(async () => {
    f = await chatFixture(); storage = f.app.get(MediaStorageService); worker = f.app.get(ChatWorker);
    expect(storage.settings.enabled).toBe(true); bytes = encode(120);
    expect(bytes.length).toBeGreaterThan(VOICE_CHUNK_BYTES);
    expect(await validateVoice(bytes)).toEqual({ durationMs: 120000 });
  }, 60_000);
  afterAll(async () => {
    if (!f) return;
    try {
      await f.db.client.couple.deleteMany({ where: { id: { in: couples } } });
      for (let i = 0; i < 10; i++) {
        await f.db.client.mediaPurge.updateMany({ data: { availableAt: new Date(0) } }); await worker.clean();
        const page = await storage.inventory();
        if (!page.objects.length && !page.next) break;
        for (const object of page.objects) await storage.remove(object.key);
      }
      expect((await storage.inventory()).objects).toHaveLength(0);
    } finally { await worker.close(); await f.close(); }
  }, 60_000);
  async function pair() { const p = await f.pair(); couples.push(p.coupleId); return p; }
  async function upload(p: Awaited<ReturnType<typeof pair>>, body = bytes, durationMs = 120000) {
    const operationId = randomUUID(); const input = manifest(body, durationMs);
    const initialized = voiceUploadResponseSchema.parse((await f.http(p.a, 'post', `${p.path}/voice-uploads`, input, operationId).expect(201)).body);
    const path = `${p.path}/voice-uploads/${initialized.upload.id}`;
    for (const chunk of input.chunks) await f.http(p.a, 'put', `${path}/chunks/${chunk.index}`,
      body.subarray(chunk.index * VOICE_CHUNK_BYTES, chunk.index * VOICE_CHUNK_BYTES + chunk.byteSize)).expect(200);
    return { operationId, input, initialized, path };
  }
  it('resumes exact fragments, rejects substitution, and accepts exactly one message after full real decode', async () => {
    const p = await pair(); const key = randomUUID(); const input = manifest(bytes, 120000);
    const initialized = voiceUploadResponseSchema.parse((await f.http(p.a, 'post', `${p.path}/voice-uploads`, input, key).expect(201)).body);
    const path = `${p.path}/voice-uploads/${initialized.upload.id}`;
    await f.http(p.a, 'post', `${path}/finalize`, {}, key).expect(409);
    await f.http(p.a, 'put', `${path}/chunks/0`, Buffer.alloc(10)).expect(409);
    await f.http(p.a, 'put', `${path}/chunks/0`, bytes.subarray(0, VOICE_CHUNK_BYTES)).expect(200);
    const stored = await f.db.client.mediaFragment.findUniqueOrThrow({ where: { uploadId_index: { uploadId: initialized.upload.id, index: 0 } } });
    await f.http(p.a, 'put', `${path}/chunks/0`, bytes.subarray(0, VOICE_CHUNK_BYTES)).expect(200);
    expect((await f.db.client.mediaFragment.findUniqueOrThrow({ where: { uploadId_index: { uploadId: initialized.upload.id, index: 0 } } })).storedAt).toEqual(stored.storedAt);
    const resumed = voiceUploadResponseSchema.parse((await f.http(p.a, 'get', path).expect(200)).body);
    expect(resumed.upload.missingChunks).not.toContain(0);
    for (const index of resumed.upload.missingChunks) await f.http(p.a, 'put', `${path}/chunks/${index}`, bytes.subarray(index * VOICE_CHUNK_BYTES, (index + 1) * VOICE_CHUNK_BYTES)).expect(200);
    const accepted = voiceUploadResponseSchema.parse((await f.http(p.a, 'post', `${path}/finalize`, {}, key).expect(200)).body);
    expect(accepted.upload.status).toBe('ACCEPTED'); expect(accepted.upload.message).toMatchObject({ kind: 'VOICE', sequence: '1', operationId: key,
      voice: { byteSize: bytes.length, sha256: bytesDigest(bytes), durationMs: 120000 } });
    const repeated = voiceUploadResponseSchema.parse((await f.http(p.a, 'post', `${path}/finalize`, {}, key).expect(200)).body);
    expect(repeated.upload.message?.id).toBe(accepted.upload.message?.id);
    expect(await f.db.client.chatMessage.count({ where: { discussionId: p.discussionId } })).toBe(1);
    const activities = await f.db.client.activity.findMany({ where: { discussionId: p.discussionId, kind: 'MESSAGE_RECEIVED' } });
    expect(activities).toHaveLength(1);
    expect(activities[0]).toMatchObject({ recipientUserId: p.b.userId, sourceKey: `message:${accepted.upload.message!.id}` });
    const asset = await f.db.client.mediaAsset.findFirstOrThrow({ where: { discussionId: p.discussionId } });
    const inspector = new S3Client({ region: 'eu-north-1', maxAttempts: 2,
      requestHandler: { connectionTimeout: 3000, requestTimeout: 5000 } });
    try {
      const head = await inspector.send(new HeadObjectCommand({ Bucket: storage.settings.bucket, Key: asset.objectKey }));
      expect(head.ServerSideEncryption).toBe('AES256');
    } finally { inspector.destroy(); }
    const anonymous = await fetch(`https://${storage.settings.bucket}.s3.eu-north-1.amazonaws.com/${asset.objectKey}`, { signal: AbortSignal.timeout(10_000) });
    expect(anonymous.status).toBe(403); await anonymous.body?.cancel();
    const audio = `${p.path}/messages/${accepted.upload.message!.id}/audio`;
    const response = await f.http(p.b, 'get', audio).set('Range', 'bytes=0-31').buffer(true).parse((incoming, done) => {
      const parts: Buffer[] = []; incoming.on('data', (part: Buffer) => parts.push(part));
      incoming.on('end', () => done(null, Buffer.concat(parts))); incoming.on('error', done);
    }).expect(206);
    expect(response.headers['content-range']).toBe(`bytes 0-31/${bytes.length}`);
    expect(response.headers['content-type']).toMatch(/^audio\/ogg/); expect(response.headers.etag).toBe(`"${bytesDigest(bytes)}"`);
    expect(Buffer.from(response.body)).toEqual(bytes.subarray(0, 32));
    await f.http(p.b, 'head', audio).set('Range', 'bytes=32-63').expect(206).expect('Content-Length', '32');
    await f.http(p.b, 'get', audio).set('Range', `bytes=${bytes.length}-`).expect(416).expect('Content-Range', `bytes */${bytes.length}`);
  }, 60_000);
  it('rejects false duration, unreadable data and oversized duration without creating a message', async () => {
    const p = await pair(); const incorrect = await upload(p, bytes, 119999);
    await f.http(p.a, 'post', `${incorrect.path}/finalize`, {}, incorrect.operationId).expect(400);
    const corrupt = await upload(p, Buffer.from('OggS is not an Opus stream'), 1);
    await f.http(p.a, 'post', `${corrupt.path}/finalize`, {}, corrupt.operationId).expect(400);
    expect(await f.db.client.chatMessage.count({ where: { discussionId: p.discussionId } })).toBe(0);
    const tooLong = encode(900.02);
    await expect(validateVoice(tooLong)).rejects.toMatchObject({ code: 'VOICE_INVALID' });
  }, 60_000);
  it('keeps the logical upload ID after expiry but isolates old fragment keys and delayed PUT cleanup', async () => {
    const p = await pair(); const sent = await upload(p);
    const old = await f.db.client.mediaFragment.findFirstOrThrow({ where: { uploadId: sent.initialized.upload.id } });
    await f.db.client.voiceUpload.update({ where: { id: sent.initialized.upload.id }, data: { expiresAt: new Date(0) } }); await worker.clean();
    await f.http(p.a, 'get', sent.path).expect(410);
    const resumed = voiceUploadResponseSchema.parse((await f.http(p.a, 'post', `${p.path}/voice-uploads`, sent.input, sent.operationId).expect(201)).body);
    expect(resumed.upload.id).toBe(sent.initialized.upload.id);
    const next = await f.db.client.mediaFragment.findFirstOrThrow({ where: { uploadId: resumed.upload.id, index: old.index } });
    expect(next.objectKey).not.toBe(old.objectKey);
    // The first cleanup DELETE already succeeded. A late old PUT cannot be
    // accepted; the retained tombstone repeats deletion without touching next.
    await storage.put(old.objectKey, bytes.subarray(0, old.byteSize));
    await f.db.client.mediaPurge.update({ where: { objectKey: old.objectKey }, data: { availableAt: new Date(0) } }); await worker.clean();
    await expect(storage.bytes(old.objectKey, old.byteSize)).rejects.toMatchObject({ code: 'VOICE_UPLOAD_INCOMPLETE' });
    expect(await f.db.client.mediaPurge.findUnique({ where: { objectKey: old.objectKey } })).not.toBeNull();
  }, 60_000);
  it('cuts an actual S3-backed active response at logout and denies the next range', async () => {
    const p = await pair(); const sent = await upload(p); const accepted = voiceUploadResponseSchema.parse((await f.http(p.a, 'post', `${sent.path}/finalize`, {}, sent.operationId).expect(200)).body);
    const original = storage.stream.bind(storage);
    const slow = jest.spyOn(storage, 'stream').mockImplementation(async (...args) => {
      const source = await original(...args);
      return Readable.from((async function* () {
        try { for await (const raw of source) { const chunk = Buffer.from(raw as Uint8Array);
          for (let start = 0; start < chunk.length; start += 512) { await new Promise((resolve) => setTimeout(resolve, 40)); yield chunk.subarray(start, start + 512); } } }
        finally { source.destroy(); }
      })());
    });
    try {
      const count = await interruptedRead(p.b, `${p.path}/messages/${accepted.upload.message!.id}/audio`, async () => {
        await f.http(p.b, 'post', '/v1/auth/session/logout', {}).expect(204);
      });
      expect(count).toBeGreaterThan(0); expect(count).toBeLessThan(bytes.length);
      await f.http(p.b, 'get', `${p.path}/messages/${accepted.upload.message!.id}/audio`).set('Range', 'bytes=0-10').expect(401);
    } finally { slow.mockRestore(); }
  }, 60_000);
  it('revalidates an active response when a discussion or couple becomes inaccessible', async () => {
    for (const kind of ['discussion', 'couple'] as const) {
      const p = await pair(); const sent = await upload(p);
      const accepted = voiceUploadResponseSchema.parse((await f.http(p.a, 'post', `${sent.path}/finalize`, {}, sent.operationId).expect(200)).body);
      const original = storage.stream.bind(storage);
      const slow = jest.spyOn(storage, 'stream').mockImplementation(async (...args) => {
        const source = await original(...args);
        return Readable.from((async function* () {
          try { for await (const raw of source) { const chunk = Buffer.from(raw as Uint8Array);
            for (let offset = 0; offset < chunk.length; offset += 512) { await new Promise((resolve) => setTimeout(resolve, 40)); yield chunk.subarray(offset, offset + 512); } } }
          finally { source.destroy(); }
        })());
      });
      const audio = `${p.path}/messages/${accepted.upload.message!.id}/audio`;
      try {
        const received = await interruptedRead(p.b, audio, async () => {
          if (kind === 'discussion') await f.db.client.discussion.update({ where: { id: p.discussionId }, data: { state: 'DELETING' } });
          else await f.db.client.couple.update({ where: { id: p.coupleId }, data: { status: 'ENDED', endedAt: new Date() } });
        });
        expect(received).toBeGreaterThan(0); expect(received).toBeLessThan(bytes.length);
        await f.http(p.b, 'get', audio).set('Range', 'bytes=0-31').expect(kind === 'discussion' ? 404 : 403);
      } finally { slow.mockRestore(); }
    }
  }, 60_000);
  async function interruptedRead(actor: TestAccount, path: string, interrupt: () => Promise<void>): Promise<number> {
    const base = await f.app.getUrl();
    return new Promise((resolve, reject) => {
      let count = 0; let interrupted = false;
      const call = httpGet(new URL(path, base), { headers: { Authorization: `Bearer ${actor.token}`, Range: `bytes=0-${bytes.length - 1}` } });
      const timeout = setTimeout(() => { call.destroy(); reject(Error('Active response did not stop')); }, 8000);
      call.on('response', (response) => {
        response.on('data', (chunk: Buffer) => { count += chunk.length; if (!interrupted) { interrupted = true; void interrupt().catch(reject); } });
        response.on('aborted', () => { clearTimeout(timeout); resolve(count); });
        response.on('error', () => { if (interrupted) { clearTimeout(timeout); resolve(count); } });
        response.on('end', () => { clearTimeout(timeout); reject(Error('Revoked response completed')); });
      });
      call.on('error', (error) => { clearTimeout(timeout); if (interrupted) resolve(count); else reject(error); });
    });
  }
});
