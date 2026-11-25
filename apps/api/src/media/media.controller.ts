import { once } from 'node:events';
import { Body, Controller, Get, Head, Headers, HttpCode, Param, Post, Put, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { emptyBodySchema, VOICE_CHUNK_BYTES, voiceUploadManifestSchema } from '@unsaid/contracts';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard.js';
import { AuthService } from '../auth/auth.service.js';
import { RevocationService } from '../auth/revocation.service.js';
import { RateLimitService } from '../auth/rate-limit.service.js';
import { DomainError } from '../common/domain-error.js';
import { parse, requestKey, resourceId } from '../common/validation.js';
import { DatabaseService } from '../database/database.service.js';
import { transaction } from '../database/transactions.js';
import { requireDiscussionAccess } from '../discussions/discussion-access.js';
import { MediaStorageService } from './media-storage.service.js';
import { mediaRange } from './media-range.js';
import { VoiceService } from './voice.service.js';

@Controller('v1/couples/:coupleId/discussions/:discussionId') @UseGuards(AuthGuard)
export class MediaController {
  constructor(private readonly voice: VoiceService, private readonly storage: MediaStorageService,
    private readonly database: DatabaseService, private readonly auth: AuthService,
    private readonly revocation: RevocationService, private readonly rate: RateLimitService) {}
  @Post('voice-uploads')
  async init(@Req() request: AuthenticatedRequest, @Param('coupleId') coupleId: string, @Param('discussionId') discussionId: string,
    @Body() body: unknown, @Headers('idempotency-key') key?: string) {
    const manifest = parse(voiceUploadManifestSchema, body); const operationId = requestKey(key);
    await this.rate.check('voice-init-user', request.auth.userId, 30, 60);
    return this.voice.init(request.auth, resourceId(coupleId), resourceId(discussionId), manifest, operationId);
  }
  @Get('voice-uploads/:uploadId')
  status(@Req() request: AuthenticatedRequest, @Param('coupleId') coupleId: string,
    @Param('discussionId') discussionId: string, @Param('uploadId') uploadId: string) {
    return this.voice.status(request.auth, resourceId(coupleId), resourceId(discussionId), resourceId(uploadId));
  }
  @Put('voice-uploads/:uploadId/chunks/:index') @HttpCode(200)
  async chunk(@Req() request: AuthenticatedRequest, @Param('coupleId') coupleId: string, @Param('discussionId') discussionId: string,
    @Param('uploadId') uploadId: string, @Param('index') rawIndex: string) {
    if (!/^(?:[0-9]|1[0-9])$/.test(rawIndex) || !request.is('application/octet-stream')) throw new DomainError('VOICE_UPLOAD_CONFLICT', 400);
    if (Number(request.headers['content-length']) > VOICE_CHUNK_BYTES) throw new DomainError('VOICE_INVALID', 413);
    await this.rate.check('voice-chunk-user', request.auth.userId, 240, 60);
    const chunks: Buffer[] = []; let size = 0;
    for await (const raw of request) {
      const bytes = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as Uint8Array);
      size += bytes.length;
      if (size > VOICE_CHUNK_BYTES) throw new DomainError('VOICE_INVALID', 413);
      chunks.push(bytes);
    }
    return this.voice.chunk(request.auth, resourceId(coupleId), resourceId(discussionId), resourceId(uploadId), Number(rawIndex), Buffer.concat(chunks, size));
  }
  @Post('voice-uploads/:uploadId/finalize') @HttpCode(200)
  async finalize(@Req() request: AuthenticatedRequest, @Param('coupleId') coupleId: string, @Param('discussionId') discussionId: string,
    @Param('uploadId') uploadId: string, @Body() body: unknown, @Headers('idempotency-key') key?: string) {
    parse(emptyBodySchema, body); const operationId = requestKey(key);
    await this.rate.check('voice-finalize-user', request.auth.userId, 60, 60);
    return this.voice.finalize(request.auth, resourceId(coupleId), resourceId(discussionId), resourceId(uploadId), operationId);
  }
  @Get('messages/:messageId/audio')
  get(@Req() request: AuthenticatedRequest, @Res() response: Response, @Param('coupleId') coupleId: string,
    @Param('discussionId') discussionId: string, @Param('messageId') messageId: string) {
    return this.audio(request, response, resourceId(coupleId), resourceId(discussionId), resourceId(messageId), false);
  }
  @Head('messages/:messageId/audio')
  head(@Req() request: AuthenticatedRequest, @Res() response: Response, @Param('coupleId') coupleId: string,
    @Param('discussionId') discussionId: string, @Param('messageId') messageId: string) {
    return this.audio(request, response, resourceId(coupleId), resourceId(discussionId), resourceId(messageId), true);
  }
  private async audio(request: AuthenticatedRequest, response: Response, coupleId: string, discussionId: string, messageId: string, head: boolean) {
    await this.rate.check('media-read-user', request.auth.userId, 300, 60);
    const authorize = async () => {
      const actor = await this.auth.authenticate(request.headers.authorization!.slice(7));
      return transaction(this.database.client, async (tx) => {
        await requireDiscussionAccess(tx, actor, coupleId, discussionId, false);
        const message = await tx.chatMessage.findFirst({ where: { id: messageId, discussionId, coupleId, kind: 'VOICE' }, select: { media: true } });
        if (!message?.media) throw new DomainError('MESSAGE_UNAVAILABLE', 404);
        return message.media;
      });
    };
    const asset = await authorize();
    response.setHeader('Accept-Ranges', 'bytes');
    let range;
    try { range = mediaRange(request.headers.range, asset.byteSize); }
    catch (error) { response.setHeader('Content-Range', `bytes */${asset.byteSize}`); throw error; }
    response.status(range ? 206 : 200);
    response.setHeader('Content-Type', 'audio/ogg');
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('ETag', `"${asset.sha256}"`);
    response.setHeader('Content-Length', range ? range.end - range.start + 1 : asset.byteSize);
    if (range) response.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${asset.byteSize}`);
    if (head || request.method === 'HEAD') { response.end(); return; }
    const controller = new AbortController();
    const abort = () => { controller.abort(); response.destroy(); };
    const close = this.revocation.watch(request.auth.sessionId, async () => { await authorize(); }, abort, discussionId, coupleId);
    if (!close) {
      for (const header of ['Content-Length', 'Content-Range', 'ETag', 'Content-Type']) response.removeHeader(header);
      throw new DomainError('RATE_LIMITED', 429);
    }
    response.once('close', abort);
    let stream;
    try {
      stream = await this.storage.stream(asset.objectKey, range ? `bytes=${range.start}-${range.end}` : undefined, controller.signal);
      await authorize();
      let transferred = 0; const expected = range ? range.end - range.start + 1 : asset.byteSize;
      for await (const raw of stream) {
        const bytes = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as Uint8Array);
        transferred += bytes.length;
        if (controller.signal.aborted || transferred > expected) throw Error('Media stream aborted');
        for (let offset = 0; offset < bytes.length; offset += 65536) {
          if (controller.signal.aborted) throw Error('Media stream aborted');
          if (!response.write(bytes.subarray(offset, offset + 65536))) await once(response, 'drain', { signal: controller.signal });
        }
      }
      if (transferred !== expected) throw Error('Media stream incomplete');
      response.end();
    } catch {
      if (response.headersSent || controller.signal.aborted) response.destroy();
      else {
        for (const header of ['Content-Length', 'Content-Range', 'ETag', 'Content-Type']) response.removeHeader(header);
        throw new DomainError('SERVICE_UNAVAILABLE', 503);
      }
    } finally { close(); response.off('close', abort); controller.abort(); stream?.destroy(); }
  }
}
