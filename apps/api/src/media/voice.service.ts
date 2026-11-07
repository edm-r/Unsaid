import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { VoiceUploadManifest, VoiceUploadResponse } from '@unsaid/contracts';
import type { AuthenticatedRequest } from '../auth/auth.guard.js';
import { AuthConfig } from '../auth/auth-config.js';
import { DomainError } from '../common/domain-error.js';
import { DatabaseService } from '../database/database.service.js';
import { now, transaction, type Transaction } from '../database/transactions.js';
import { ChatService } from '../discussions/chat.service.js';
import { requireDiscussionAccess } from '../discussions/discussion-access.js';
import { MediaStorageService, bytesDigest } from './media-storage.service.js';
import { assertVoiceDuration, validateVoice } from './ogg-validation.js';

type Actor = AuthenticatedRequest['auth'];
const UPLOAD_TTL = 7 * 86400_000;
const LEASE_MS = 120_000;
@Injectable()
export class VoiceService {
  private finalizers = 0;
  constructor(private readonly database: DatabaseService, private readonly config: AuthConfig,
    private readonly storage: MediaStorageService, private readonly chat: ChatService) {}

  private async owned(tx: Transaction, actor: Actor, coupleId: string, discussionId: string, uploadId: string) {
    await requireDiscussionAccess(tx, actor, coupleId, discussionId, true);
    await tx.$queryRaw`SELECT id FROM "VoiceUpload" WHERE id = ${uploadId}::uuid FOR UPDATE`;
    const upload = await tx.voiceUpload.findFirst({ where: { id: uploadId, authorUserId: actor.userId, coupleId, discussionId },
      include: { fragments: { orderBy: { index: 'asc' } } } });
    if (!upload || upload.state === 'ABORTED') throw new DomainError('VOICE_UPLOAD_UNAVAILABLE', 410);
    return upload;
  }

  private async response(tx: Transaction, actor: Actor, coupleId: string, discussionId: string, uploadId: string): Promise<VoiceUploadResponse> {
    const upload = await this.owned(tx, actor, coupleId, discussionId, uploadId);
    if (upload.state === 'ABORTED') throw new DomainError('VOICE_UPLOAD_UNAVAILABLE', 410);
    const { discussion, time } = await requireDiscussionAccess(tx, actor, coupleId, discussionId, false);
    const receipt = upload.state === 'ACCEPTED' ? await tx.messageCreationReceipt.findUnique({
      where: { authorUserId_operationId: { authorUserId: actor.userId, operationId: upload.operationId } } }) : null;
    const accepted = receipt ? await this.chat.response(tx, actor, coupleId, discussionId, receipt.messageId) : null;
    if (upload.state === 'ACCEPTED' && !accepted) throw new DomainError('MESSAGE_UNAVAILABLE', 404);
    return { coupleId, discussionId, serverNow: time.toISOString(), lastSequence: discussion.lastSequence.toString(),
      upload: { id: upload.id, operationId: upload.operationId, status: upload.state,
        missingChunks: upload.fragments.filter((fragment) => !fragment.storedAt).map((fragment) => fragment.index), message: accepted?.message ?? null } };
  }

  init(actor: Actor, coupleId: string, discussionId: string, manifest: VoiceUploadManifest, operationId: string) {
    return transaction(this.database.client, async (tx) => {
      await requireDiscussionAccess(tx, actor, coupleId, discussionId, true);
      const digest = this.config.crypto.digest('voice-init', JSON.stringify({ coupleId, discussionId, ...manifest }));
      const existing = await tx.voiceUpload.findUnique({ where: { authorUserId_operationId: { authorUserId: actor.userId, operationId } } });
      const receipt = await tx.messageCreationReceipt.findUnique({ where: { authorUserId_operationId: { authorUserId: actor.userId, operationId } } });
      if (existing) {
        if (!this.config.crypto.matches(existing.requestDigest, digest)) throw new DomainError('IDEMPOTENCY_CONFLICT', 409);
        if (existing.state !== 'ABORTED') return this.response(tx, actor, coupleId, discussionId, existing.id);
        if (receipt) throw new DomainError('MESSAGE_UNAVAILABLE', 404);
        // Expired chunks can restart, with new immutable keys: an old cleanup
        // task must never delete the resumed upload's newly transferred bytes.
        const generation = randomUUID(); const time = await now(tx);
        await tx.mediaPurge.upsert({ where: { objectKey: existing.assembledKey }, create: { objectKey: existing.assembledKey }, update: {} });
        await tx.mediaFragment.deleteMany({ where: { uploadId: existing.id } });
        await tx.voiceUpload.update({ where: { id: existing.id }, data: { state: 'UPLOADING', leaseId: null, leaseUntil: null,
          expiresAt: new Date(time.getTime() + UPLOAD_TTL), assembledKey: this.storage.key(generation, 'assembled.ogg'),
          fragments: { create: manifest.chunks.map((chunk) => ({ ...chunk, objectKey: this.storage.key(generation, `${chunk.index}-${chunk.sha256}`) })) } } });
        return this.response(tx, actor, coupleId, discussionId, existing.id);
      }
      if (receipt) throw new DomainError('IDEMPOTENCY_CONFLICT', 409);
      const id = randomUUID(); const time = await now(tx);
      await tx.voiceUpload.create({ data: { id, coupleId, discussionId, authorUserId: actor.userId, operationId,
        requestDigest: digest, byteSize: manifest.byteSize, durationMs: manifest.durationMs, sha256: manifest.sha256,
        assembledKey: this.storage.key(id, 'assembled.ogg'), expiresAt: new Date(time.getTime() + UPLOAD_TTL),
        fragments: { create: manifest.chunks.map((chunk) => ({ ...chunk, objectKey: this.storage.key(id, `${chunk.index}-${chunk.sha256}`) })) } } });
      return this.response(tx, actor, coupleId, discussionId, id);
    });
  }

  status(actor: Actor, coupleId: string, discussionId: string, uploadId: string) {
    return transaction(this.database.client, (tx) => this.response(tx, actor, coupleId, discussionId, uploadId));
  }

  async chunk(actor: Actor, coupleId: string, discussionId: string, uploadId: string, index: number, bytes: Buffer) {
    const fragment = await transaction(this.database.client, async (tx) => {
      const upload = await this.owned(tx, actor, coupleId, discussionId, uploadId);
      const fragment = upload.fragments.find((item) => item.index === index);
      if (!fragment || bytes.length !== fragment.byteSize || bytesDigest(bytes) !== fragment.sha256) throw new DomainError('VOICE_UPLOAD_CONFLICT', 409);
      if (upload.state !== 'UPLOADING' && !fragment.storedAt) throw new DomainError('VOICE_UPLOAD_CONFLICT', 409);
      return fragment;
    });
    if (!fragment.storedAt) {
      try {
        await this.storage.put(fragment.objectKey, bytes);
        await transaction(this.database.client, async (tx) => {
          const upload = await this.owned(tx, actor, coupleId, discussionId, uploadId);
          const current = upload.fragments.find((item) => item.index === index);
          if (!current || current.objectKey !== fragment.objectKey || upload.state !== 'UPLOADING') throw new DomainError('VOICE_UPLOAD_UNAVAILABLE', 410);
          await tx.mediaFragment.update({ where: { uploadId_index: { uploadId, index } }, data: { storedAt: await now(tx) } });
        });
      } catch (error) {
        // A timed-out PUT may have completed. Its immutable key remains owned
        // by the manifest and can safely be retried; a queued delete could race
        // that retry. Abandoned/revoked upload cleanup owns these keys.
        if (error instanceof DomainError && error.code !== 'SERVICE_UNAVAILABLE') {
          await transaction(this.database.client, async (tx) => {
            const current = await tx.mediaFragment.findUnique({ where: { objectKey: fragment.objectKey }, select: { uploadId: true } });
            if (!current) await tx.mediaPurge.upsert({ where: { objectKey: fragment.objectKey },
              create: { objectKey: fragment.objectKey }, update: { availableAt: await now(tx) } });
          });
        }
        if (error instanceof DomainError) throw error;
        throw new DomainError('SERVICE_UNAVAILABLE', 503);
      }
    }
    return this.status(actor, coupleId, discussionId, uploadId);
  }

  private async queuePurge(objectKey: string) {
    await transaction(this.database.client, async (tx) => {
      const accepted = await tx.mediaAsset.findUnique({ where: { objectKey }, select: { id: true } });
      if (!accepted) await tx.mediaPurge.upsert({ where: { objectKey }, create: { objectKey }, update: { availableAt: await now(tx) } });
    });
  }

  async finalize(actor: Actor, coupleId: string, discussionId: string, uploadId: string, operationId: string) {
    if (this.finalizers >= 2) throw new DomainError('SERVICE_UNAVAILABLE', 503);
    this.finalizers++;
    try { return await this.finalizeAdmitted(actor, coupleId, discussionId, uploadId, operationId); }
    finally { this.finalizers--; }
  }
  private async finalizeAdmitted(actor: Actor, coupleId: string, discussionId: string, uploadId: string, operationId: string) {
    const claimed = await transaction(this.database.client, async (tx) => {
      const upload = await this.owned(tx, actor, coupleId, discussionId, uploadId);
      if (upload.operationId !== operationId) throw new DomainError('IDEMPOTENCY_CONFLICT', 409);
      const time = await now(tx);
      if (upload.state === 'ACCEPTED' || (upload.state === 'FINALIZING' && upload.leaseUntil && upload.leaseUntil > time)) return null;
      if (upload.fragments.some((fragment) => !fragment.storedAt)) throw new DomainError('VOICE_UPLOAD_INCOMPLETE', 409);
      const leaseId = randomUUID();
      const leaseUntil = new Date(time.getTime() + LEASE_MS);
      const assembledKey = this.storage.key(randomUUID(), 'assembled.ogg');
      await tx.mediaPurge.upsert({ where: { objectKey: upload.assembledKey }, create: { objectKey: upload.assembledKey }, update: {} });
      await tx.voiceUpload.update({ where: { id: upload.id }, data: { state: 'FINALIZING', leaseId, assembledKey,
        leaseUntil } });
      return { ...upload, leaseId, leaseUntil, assembledKey };
    });
    if (!claimed) return this.status(actor, coupleId, discussionId, uploadId);
    try {
      const parts: Buffer[] = [];
      for (const fragment of claimed.fragments) {
        if (Date.now() >= claimed.leaseUntil.getTime()) throw new DomainError('SERVICE_UNAVAILABLE', 503);
        let bytes: Buffer;
        try { bytes = await this.storage.bytes(fragment.objectKey, fragment.byteSize); }
        catch (error) {
          if (error instanceof DomainError && error.code === 'VOICE_UPLOAD_INCOMPLETE') {
            await this.database.client.mediaFragment.updateMany({ where: { uploadId, index: fragment.index, objectKey: fragment.objectKey }, data: { storedAt: null } });
          }
          throw error;
        }
        if (bytesDigest(bytes) !== fragment.sha256) throw new DomainError('VOICE_INVALID', 400);
        parts.push(bytes);
      }
      const bytes = Buffer.concat(parts);
      if (bytes.length !== claimed.byteSize || bytesDigest(bytes) !== claimed.sha256) throw new DomainError('VOICE_INVALID', 400);
      const verified = await validateVoice(bytes);
      assertVoiceDuration(claimed.durationMs, verified.durationMs);
      await this.storage.put(claimed.assembledKey, bytes);
      return await transaction(this.database.client, async (tx) => {
        const upload = await this.owned(tx, actor, coupleId, discussionId, uploadId);
        if (upload.state !== 'FINALIZING' || upload.leaseId !== claimed.leaseId) throw new DomainError('VOICE_UPLOAD_CONFLICT', 409);
        if (!upload.leaseUntil || upload.leaseUntil <= await now(tx)) throw new DomainError('SERVICE_UNAVAILABLE', 503);
        const media = await tx.mediaAsset.create({ data: { authorUserId: actor.userId, coupleId, discussionId,
          objectKey: upload.assembledKey, byteSize: bytes.length, sha256: upload.sha256, durationMs: verified.durationMs } });
        const digest = this.config.crypto.digest('chat-create', JSON.stringify({ coupleId, discussionId, kind: 'VOICE',
          sha256: upload.sha256, byteSize: upload.byteSize }));
        await this.chat.accept(tx, actor, coupleId, discussionId, { kind: 'VOICE', mediaAssetId: media.id }, operationId, digest);
        await tx.voiceUpload.update({ where: { id: uploadId }, data: { state: 'ACCEPTED', leaseId: null, leaseUntil: null } });
        await tx.mediaFragment.deleteMany({ where: { uploadId } });
        return this.response(tx, actor, coupleId, discussionId, uploadId);
      });
    } catch (error) {
      const terminal = error instanceof DomainError && !['SERVICE_UNAVAILABLE', 'VOICE_UPLOAD_INCOMPLETE'].includes(error.code);
      await transaction(this.database.client, async (tx) => {
        const updated = await tx.voiceUpload.updateMany({ where: { id: uploadId, state: 'FINALIZING', leaseId: claimed.leaseId },
          data: { state: terminal ? 'ABORTED' : 'UPLOADING', leaseId: null, leaseUntil: null } });
        if (terminal && updated.count) await tx.mediaFragment.deleteMany({ where: { uploadId } });
      });
      await this.queuePurge(claimed.assembledKey);
      if (error instanceof DomainError) throw error;
      throw new DomainError('SERVICE_UNAVAILABLE', 503);
    }
  }
}
