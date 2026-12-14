import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { closureResponseSchema, voiceUploadResponseSchema, VOICE_CHUNK_BYTES } from '@unsaid/contracts';
import { chatFixture } from './chat-fixture.js';
import { ClosureWorker } from '../src/discussions/closure-worker.js';
import { ChatWorker } from '../src/discussions/chat-worker.js';
import { DeletionLedgerService, type DeletionManifest } from '../src/discussions/deletion-ledger.service.js';
import { MediaStorageService, bytesDigest } from '../src/media/media-storage.service.js';
import { replayDeletionLedger } from '../src/operations/replay-deletions.js';

const jest = (import.meta as ImportMeta & { jest: typeof globalThis.jest }).jest;
const enabled = process.env.ALLOW_SERVER_MEDIA_TESTS === '1';
if (enabled && (process.env.NODE_ENV !== 'test' || process.env.ALLOW_SERVER_INTEGRATION_TESTS !== '1'
  || !/^v3\/test\/[a-z0-9-]{16,80}\/$/.test(process.env.MEDIA_OBJECT_PREFIX ?? ''))) throw Error('Closure S3 requires isolated AWS data');
const confirmation = { consentVersion: 1, confirmDeletion: true };

(enabled ? describe : describe.skip)('real S3 conditional consent registry and isolated deletion recovery', () => {
  let f: Awaited<ReturnType<typeof chatFixture>>; let ledger: DeletionLedgerService; let worker: ClosureWorker; let media: MediaStorageService;
  const couples: string[] = []; const registryKeys = new Set<string>(); const objects = new Set<string>();
  const s3 = new S3Client({ region: 'eu-north-1', maxAttempts: 1, requestHandler: { connectionTimeout: 1500, requestTimeout: 5000 } });
  beforeAll(async () => {
    f = await chatFixture(); ledger = f.app.get(DeletionLedgerService); worker = f.app.get(ClosureWorker); media = f.app.get(MediaStorageService);
    expect(ledger.settings.enabled && ledger.settings.isolated).toBe(true);
    expect(ledger.settings.prefix.startsWith(media.settings.prefix)).toBe(false);
  }, 60_000);
  afterAll(async () => {
    try {
      if (f) {
        await f.db.client.couple.deleteMany({ where: { id: { in: couples } } });
        for (const key of objects) await media.remove(key);
        for (const key of registryKeys) {
          if (!key.startsWith(ledger.settings.prefix) || !key.startsWith('v3/deletions/test/')) throw Error('Refuse registry cleanup outside isolated test prefix');
          await s3.send(new DeleteObjectCommand({ Bucket: ledger.settings.bucket, Key: key }));
        }
        await worker.close(); await f.close();
      }
    } finally { s3.destroy(); }
  }, 60_000);
  async function pair() { const p = await f.pair(); couples.push(p.coupleId); registryKeys.add(ledger.key(p.discussionId)); return p; }
  async function close(p: Awaited<ReturnType<typeof pair>>) {
    await f.http(p.a, 'post', `${p.path}/closure`, confirmation).expect(201);
    expect(closureResponseSchema.parse((await f.http(p.b, 'post', `${p.path}/closure`, confirmation).expect(201)).body).closure.state).toBe('DELETED');
  }

  it('commits real private conditional S3 consent before denying/purging the origin, voice, fragments and SQL content', async () => {
    const p = await pair(); const key = randomUUID();
    const bytes = execFileSync('/usr/bin/ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
      '-t', '2', '-ac', '1', '-c:a', 'libopus', '-b:a', '24k', '-f', 'ogg', 'pipe:1'], { stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000 });
    const chunks = [];
    for (let offset = 0; offset < bytes.length; offset += VOICE_CHUNK_BYTES) {
      const part = bytes.subarray(offset, offset + VOICE_CHUNK_BYTES);
      chunks.push({ index: chunks.length, byteSize: part.length, sha256: bytesDigest(part) });
    }
    const input = { contentType: 'audio/ogg', codec: 'opus', channels: 1, byteSize: bytes.length, durationMs: 2000, sha256: bytesDigest(bytes), chunks };
    const initialized = voiceUploadResponseSchema.parse((await f.http(p.a, 'post', `${p.path}/voice-uploads`, input, key).expect(201)).body);
    const uploadPath = `${p.path}/voice-uploads/${initialized.upload.id}`;
    for (const chunk of chunks) await f.http(p.a, 'put', `${uploadPath}/chunks/${chunk.index}`, bytes.subarray(chunk.index * VOICE_CHUNK_BYTES, (chunk.index + 1) * VOICE_CHUNK_BYTES)).expect(200);
    const accepted = voiceUploadResponseSchema.parse((await f.http(p.a, 'post', `${uploadPath}/finalize`, {}, key).expect(200)).body);
    const asset = await f.db.client.mediaAsset.findFirstOrThrow({ where: { discussionId: p.discussionId } }); objects.add(asset.objectKey);
    for (const fragment of await f.db.client.mediaFragment.findMany({ where: { uploadId: initialized.upload.id } })) objects.add(fragment.objectKey);
    await close(p);
    const ledgerKey = ledger.key(p.discussionId);
    const stored = await ledger.read(ledgerKey);
    expect(stored).toMatchObject({ schemaVersion: 1, consentVersion: 1, discussionId: p.discussionId,
      noteId: p.noteId, coupleId: p.coupleId, proposerUserId: p.a.userId, consentingUserId: p.b.userId });
    const head = await s3.send(new HeadObjectCommand({ Bucket: ledger.settings.bucket, Key: ledgerKey }));
    expect(head.ServerSideEncryption).toBe('AES256');
    const anonymous = await fetch(`https://${ledger.settings.bucket}.s3.eu-north-1.amazonaws.com/${ledgerKey}`, { signal: AbortSignal.timeout(10_000) });
    expect(anonymous.status).toBe(403); await anonymous.body?.cancel();
    await f.http(p.a, 'get', `${p.path}/messages/${accepted.upload.message!.id}/audio`).expect(404);
    await worker.clean();
    expect(await f.db.client.note.findUnique({ where: { id: p.noteId } })).toBeNull();
    expect(await f.db.client.chatMessage.count({ where: { discussionId: p.discussionId } })).toBe(0);
    expect(await f.db.client.voiceUpload.count({ where: { discussionId: p.discussionId } })).toBe(0);
    const chat = f.app.get(ChatWorker); await chat.clean();
    await expect(media.bytes(asset.objectKey, asset.byteSize)).rejects.toMatchObject({ code: 'VOICE_UPLOAD_INCOMPLETE' });
    expect(await ledger.read(ledgerKey)).toEqual(stored);
    await f.http(p.a, 'post', `${uploadPath}/finalize`, {}, key).expect(404);
  }, 60_000);

  it('fences a real OPEN ETag and S3 refuses a delayed destructive conditional write from the old incarnation', async () => {
    const p = await pair(); const key = ledger.key(p.discussionId);
    const old = { schemaVersion: 1, state: 'OPEN', coupleId: p.coupleId, discussionId: p.discussionId,
      noteId: p.noteId, consentVersion: 1, incarnation: ledger.incarnation, fence: randomUUID() };
    const created = await s3.send(new PutObjectCommand({ Bucket: ledger.settings.bucket, Key: key,
      Body: JSON.stringify(old), ContentType: 'application/json', ServerSideEncryption: 'AES256', IfNoneMatch: '*' }));
    const next = new DeletionLedgerService();
    try {
      await next.fenceOpenRecords();
      const manifest: DeletionManifest = { schemaVersion: 1, consentVersion: 1, coupleId: p.coupleId, discussionId: p.discussionId,
        noteId: p.noteId, proposerUserId: p.a.userId, consentingUserId: p.b.userId, deletedAt: new Date().toISOString(),
        noteCreation: await f.db.client.noteCreationReceipt.findUniqueOrThrow({ where: { noteId: p.noteId }, select: { authorUserId: true, key: true, requestDigest: true } }) };
      await expect(s3.send(new PutObjectCommand({ Bucket: ledger.settings.bucket, Key: key,
        Body: JSON.stringify({ state: 'DELETED', incarnation: ledger.incarnation, manifest }),
        ContentType: 'application/json', ServerSideEncryption: 'AES256', IfMatch: created.ETag }))).rejects.toMatchObject({ $metadata: { httpStatusCode: 412 } });
      expect(await next.read(key)).toBeNull();
      await expect(ledger.record(manifest)).rejects.toMatchObject({ outcome: 'NOT_ATTEMPTED' });
      // This is a transport fencing test, not a user consent or deletion.
      expect(await f.db.client.discussion.findUniqueOrThrow({ where: { id: p.discussionId } })).toMatchObject({ state: 'OPEN' });
    } finally { next.onApplicationShutdown(); await ledger.fenceOpenRecords(); }
  }, 30_000);

  it('retries SQL cleanup after a real committed record cannot temporarily be read, retaining inaccessible data until safe purge', async () => {
    const p = await pair(); await close(p);
    const read = jest.spyOn(ledger, 'read').mockRejectedValueOnce(Error('isolated read outage'));
    try { await worker.clean(); } finally { read.mockRestore(); }
    expect(await f.db.client.note.findUnique({ where: { id: p.noteId } })).not.toBeNull();
    await f.http(p.b, 'get', p.path).expect(404);
    await f.db.client.discussionClosure.update({ where: { discussionId: p.discussionId }, data: { availableAt: new Date(0) } });
    await worker.clean();
    expect(await f.db.client.note.findUnique({ where: { id: p.noteId } })).toBeNull();
  }, 30_000);

  it('reapplies the independent real ledger to a deliberately rehydrated old SQL fixture without resurrecting content or receipts', async () => {
    const p = await pair(); await close(p); await worker.clean();
    const stored = await s3.send(new GetObjectCommand({ Bucket: ledger.settings.bucket, Key: ledger.key(p.discussionId) }));
    const ledgerBytes = await stored.Body!.transformToByteArray();
    const time = new Date(Date.now() - 1000);
    // A fixture rehydration, not a claim to have restored a backup. No HTTP
    // access is made while this intentionally obsolete SQL image is present.
    await f.db.client.note.create({ data: { id: p.noteId, coupleId: p.coupleId, authorUserId: p.a.userId,
      content: 'RESTORED_PRIVATE_FIXTURE', visibility: 'SHARED', revealAt: time, sharedAt: time,
      sharingKey: randomUUID(), sharingRequestDigest: 'a'.repeat(64) } });
    await f.db.client.discussion.create({ data: { id: p.discussionId, coupleId: p.coupleId, noteId: p.noteId, openedAt: time } });
    const dryRun = await replayDeletionLedger(f.db.client, ledger, false);
    expect(dryRun.applied).toBe(0); expect(await f.db.client.note.findUnique({ where: { id: p.noteId } })).not.toBeNull();
    const applied = await replayDeletionLedger(f.db.client, ledger, true);
    expect(applied.applied).toBeGreaterThan(0);
    expect(await f.db.client.note.findUnique({ where: { id: p.noteId } })).toBeNull();
    expect(await f.db.client.discussion.findUnique({ where: { id: p.discussionId } })).toBeNull();
    expect(await f.db.client.noteCreationReceipt.count({ where: { noteId: p.noteId } })).toBe(1);
    const after = await s3.send(new GetObjectCommand({ Bucket: ledger.settings.bucket, Key: ledger.key(p.discussionId) }));
    expect(await after.Body!.transformToByteArray()).toEqual(ledgerBytes);
    expect(closureResponseSchema.parse((await f.http(p.a, 'get', `${p.path}/closure`).expect(200)).body).closure.state).toBe('DELETED');
  }, 30_000);

  it('restores the rejection receipt when an old SQL image predates the original CREATE, so its lost ACK cannot create another note', async () => {
    const base = await pair(); const operationId = randomUUID(); const content = 'REAL_CREATE_CLOSED_OLD_ACK_FIXTURE';
    const created = (await f.http(base.a, 'post', `/v1/couples/${base.coupleId}/notes`, { content }, operationId).expect(201)).body;
    await f.http(base.a, 'post', `/v1/couples/${base.coupleId}/notes/${created.note.id}/share`, { expectedVersion: created.note.version }).expect(201);
    const thread = await f.db.client.discussion.findUniqueOrThrow({ where: { noteId: created.note.id } });
    const p = { ...base, noteId: thread.noteId, discussionId: thread.id, path: `/v1/couples/${base.coupleId}/discussions/${thread.id}` };
    registryKeys.add(ledger.key(thread.id));
    await close(p); await worker.clean();
    const receipt = await f.db.client.noteCreationReceipt.findUniqueOrThrow({ where: { noteId: p.noteId } });
    const before = await ledger.read(ledger.key(p.discussionId));
    expect(before?.noteCreation).toEqual({ authorUserId: receipt.authorUserId, key: receipt.key, requestDigest: receipt.requestDigest });
    // Deliberately remove only synthetic post-snapshot metadata. This is an
    // isolated old-image fixture, not a full pg_dump/restore assertion.
    await f.db.client.noteCreationReceipt.delete({ where: { noteId: p.noteId } });
    await f.db.client.idempotencyRecord.deleteMany({ where: { scope: `note-create:${p.a.userId}`, key: operationId } });
    await f.db.client.discussionClosure.delete({ where: { discussionId: p.discussionId } });
    await f.db.client.closureConfirmationReceipt.deleteMany({ where: { discussionId: p.discussionId } });
    await replayDeletionLedger(f.db.client, ledger, true);
    expect(await f.db.client.noteCreationReceipt.findUniqueOrThrow({ where: { noteId: p.noteId } }))
      .toMatchObject({ authorUserId: receipt.authorUserId, key: receipt.key, requestDigest: receipt.requestDigest });
    const retry = await f.http(p.a, 'post', `/v1/couples/${p.coupleId}/notes`, { content }, operationId).expect(404);
    expect(retry.body.error.code).toBe('NOTE_UNAVAILABLE');
    expect(await f.db.client.note.count({ where: { authorUserId: p.a.userId, content } })).toBe(0);
    expect(await ledger.read(ledger.key(p.discussionId))).toEqual(before);
  }, 30_000);
});
