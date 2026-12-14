import { chatMessageSchema, chatTextSchema, discussionResponseSchema, messageResponseSchema, voiceUploadManifestSchema, voiceUploadResponseSchema,
  VOICE_CHUNK_BYTES, type ChatMessage, type DiscussionResponse, type MessageResponse } from '@unsaid/contracts';
import { ApiFailure, isTemporaryFailure } from '@/api/client';
import type { SessionStore } from '@/auth/session-store';
import type { OutboxScope } from './coordinator';
import type { DurableVoice, EnqueueMessage, OutboxEntry, OutboxStorage } from './storage';
import { binaryRange, voiceManifest, type EncryptedVoiceAdapter } from './voice-adapter';

export type PendingMessage = {
  operationId: string; coupleId: string; discussionId: string; localOrder: number; createdAt: string;
  state: 'PENDING' | 'SENDING';
} & ({ kind: 'TEXT'; content: string } | { kind: 'VOICE'; voice: DurableVoice });
export function pendingMessage(entry: OutboxEntry): PendingMessage | null {
  if (!entry.discussionId || !['PENDING', 'SENDING'].includes(entry.state)) return null;
  const common = { operationId: entry.operationId, coupleId: entry.coupleId, discussionId: entry.discussionId,
    localOrder: entry.localOrder, createdAt: entry.createdAt, state: entry.state as 'PENDING' | 'SENDING' };
  return entry.kind === 'SEND_TEXT' && entry.content !== null ? { ...common, kind: 'TEXT', content: entry.content }
    : entry.kind === 'SEND_VOICE' && entry.voiceJson ? { ...common, kind: 'VOICE', voice: JSON.parse(entry.voiceJson) as DurableVoice } : null;
}
type Dependencies = {
  session: SessionStore; storage: () => Promise<OutboxStorage>; uuid: () => string; now: () => number;
  scope: () => OutboxScope | null; current: (scope: OutboxScope, revision: number) => boolean; revision: () => number;
  canDrain: () => boolean;
  exclusive: <T>(work: () => Promise<T>) => Promise<T>; refreshBootstrap: (scope: OutboxScope) => Promise<void>;
  reload: () => Promise<void>; queued: (entry: OutboxEntry) => void; failure: () => void; suspendedFailure: () => void;
  confirmed?: (result: MessageResponse, scope: OutboxScope, current: () => boolean) => Promise<void>;
  clearDiscussion?: (discussionId: string) => void; voice?: EncryptedVoiceAdapter;
  denyCouple: (scope: OutboxScope, revision: number) => Promise<void>;
  discussionUnavailable?: (discussionId: string, scope: OutboxScope, revision: number) => Promise<void>;
};
const key = (scope: OutboxScope, discussionId: string) => `${scope.accountId}:${scope.coupleId}:${discussionId}`;
class SettledOperation extends Error {}

/** Owned by the one app coordinator. One in-flight operation per discussion, at most two independent lanes. */
export class ChatOutbox {
  private online = false; private foreground = false; private pumping = false;
  private lanes = new Map<string, AbortController>(); private denied = new Set<string>();
  private closed = new Set<string>();
  private denials = new Map<string, Promise<void>>();
  private due = new Map<string, number>(); private attempts = new Map<string, number>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private suspendedGeneration: number | null = null;
  private recoveries = new Map<string, Promise<void>>();
  private wakeRequested = false;
  constructor(private deps: Dependencies) {}
  allows(discussionId: string) { const scope = this.deps.scope(); return !!scope && this.current(scope, this.deps.revision(), discussionId); }
  wasClosed(discussionId: string) { const scope = this.deps.scope(); return !!scope && this.closed.has(key(scope, discussionId)); }
  private current(scope: OutboxScope, revision: number, discussionId: string) {
    return this.deps.current(scope, revision) && !this.denied.has(key(scope, discussionId));
  }
  stop() {
    clearTimeout(this.timer); this.timer = undefined;
    this.wakeRequested = false;
    for (const controller of this.lanes.values()) controller.abort();
  }
  environment(online: boolean, foreground: boolean) {
    this.online = online; this.foreground = foreground;
    if (!online || !foreground) this.stop(); else this.wake();
  }
  resume() { this.suspendedGeneration = null; this.wake(); }
  private async known(scope: OutboxScope, discussionId: string) {
    return (await this.deps.storage()).loadDiscussion(scope.accountId, scope.coupleId, discussionId);
  }
  async remember(response: DiscussionResponse, generation: number) {
    const scope = this.deps.scope(); const revision = this.deps.revision();
    const parsed = discussionResponseSchema.safeParse(response);
    if (!scope || scope.generation !== generation || !parsed.success || parsed.data.coupleId !== scope.coupleId
      || !this.current(scope, revision, parsed.data.discussion.id)) throw new ApiFailure('STALE_SESSION');
    await this.deps.exclusive(async () => {
      if (!this.current(scope, revision, response.discussion.id)) throw new ApiFailure('STALE_SESSION');
      await (await this.deps.storage()).saveDiscussion(scope.accountId, parsed.data);
    });
  }
  async load(discussionId: string) {
    const scope = this.deps.scope(); const revision = this.deps.revision();
    if (!scope || !this.current(scope, revision, discussionId)) return null;
    const result = await this.known(scope, discussionId);
    return this.current(scope, revision, discussionId) ? result : null;
  }
  async enqueue(discussionId: string, input: { kind: 'SEND_TEXT'; content: string } | { kind: 'SEND_VOICE'; voice: DurableVoice }, operationId = this.deps.uuid()) {
    const scope = this.deps.scope(); const revision = this.deps.revision();
    if (!scope || !this.current(scope, revision, discussionId)) throw new ApiFailure('STALE_SESSION');
    if (input.kind === 'SEND_TEXT') chatTextSchema.parse(input.content);
    if (input.kind === 'SEND_VOICE' && (!this.deps.voice || input.voice.operationId !== operationId
      || !voiceUploadManifestSchema.safeParse(voiceManifest(input.voice)).success)) throw new ApiFailure('LOCAL_STORAGE_UNAVAILABLE');
    try {
      await this.deps.exclusive(async () => {
        if (!this.current(scope, revision, discussionId) || !await this.known(scope, discussionId)) throw new ApiFailure('DISCUSSION_UNAVAILABLE');
        const store = await this.deps.storage();
        let entry: OutboxEntry;
        try {
          entry = await store.enqueueMessage({ ...input, operationId, discussionId, accountId: scope.accountId,
            coupleId: scope.coupleId, createdAt: new Date(this.deps.now()).toISOString() } as EnqueueMessage);
        } catch (error) {
          // COMMIT can succeed before its native reply fails. Only a matching
          // durable row is evidence of acceptance; an unreadable/absent row is not.
          if (!this.current(scope, revision, discussionId)) throw new ApiFailure('STALE_SESSION');
          let recovered: OutboxEntry | undefined;
          try { recovered = (await store.list(scope.accountId, scope.coupleId)).find(row => row.operationId === operationId); }
          catch { throw error; }
          if (!this.current(scope, revision, discussionId)) throw new ApiFailure('STALE_SESSION');
          const sameScope = recovered?.accountId === scope.accountId && recovered.coupleId === scope.coupleId
            && recovered.discussionId === discussionId && recovered.kind === input.kind;
          const samePayload = input.kind === 'SEND_TEXT' ? recovered?.content === input.content && recovered.voiceJson === null
            : input.voice.accountId === scope.accountId && input.voice.coupleId === scope.coupleId && input.voice.discussionId === discussionId
              && recovered?.content === null && recovered.voiceJson === JSON.stringify({ accountId: scope.accountId, coupleId: scope.coupleId, discussionId,
                operationId, token: input.voice.token, mime: 'audio/ogg', codec: 'opus', channels: 1,
                byteSize: input.voice.byteSize, sha256: input.voice.sha256, durationMs: input.voice.durationMs,
                chunks: input.voice.chunks.map(({ index, byteSize, sha256 }) => ({ index, byteSize, sha256 })) });
          if (!recovered || !sameScope || !samePayload || !['PENDING', 'SENDING'].includes(recovered.state)) throw error;
          entry = recovered;
        }
        if (!this.current(scope, revision, discussionId)) throw new ApiFailure('STALE_SESSION');
        // Publish only after COMMIT; a later hydration failure cannot turn a durable send into a failed save.
        this.deps.queued(entry);
      });
    } catch (error) {
      if (error instanceof ApiFailure) throw error;
      throw new ApiFailure('LOCAL_STORAGE_UNAVAILABLE');
    }
    this.wake();
  }
  block(discussionId: string, scope: OutboxScope, revision: number) {
    if (!this.deps.current(scope, revision)) return;
    this.denied.add(key(scope, discussionId)); this.lanes.get(key(scope, discussionId))?.abort();
    this.deps.clearDiscussion?.(discussionId);
  }
  async deny(discussionId: string, scope: OutboxScope, revision: number, disposition: 'refused' | 'closed' | 'unresolved' = 'refused') {
    if (!this.deps.current(scope, revision)) return;
    const identity = key(scope, discussionId);
    const workIdentity = `${scope.generation}:${revision}:${identity}`;
    if (disposition === 'closed') this.closed.add(identity);
    this.block(discussionId, scope, revision);
    const previous = this.denials.get(workIdentity);
    const task = previous ?? this.deps.exclusive(async () => {
      if (!this.deps.current(scope, revision)) return;
      try { await (await this.deps.storage()).purgeDiscussion(scope.accountId, scope.coupleId, discussionId); }
      finally { await this.deps.voice?.purgeScope({ accountId: scope.accountId, coupleId: scope.coupleId, discussionId }); }
      await this.cleanup(scope.accountId);
      await this.deps.reload();
    }).catch(error => {
      if (this.denials.get(workIdentity) === task) this.denials.delete(workIdentity);
      throw error;
    });
    this.denials.set(workIdentity, task);
    await task;
    if (disposition === 'refused' && this.deps.current(scope, revision) && !this.closed.has(identity)) this.deps.failure();
  }
  async cleanup(accountId: string) {
    if (!this.deps.voice) return;
    const store = await this.deps.storage();
    // Capture jobs first: a newly committed ACK must never be classified using
    // an older PENDING snapshot and sent through forced removal.
    const cleanup = await store.listVoiceCleanup(accountId);
    if (!cleanup.length) return;
    const acknowledged = new Set((await store.list(accountId)).filter(row => row.state === 'ACKNOWLEDGED' && row.kind === 'SEND_VOICE').map(row => row.operationId));
    for (const row of cleanup) {
      const scope = { accountId: row.accountId, coupleId: row.coupleId, discussionId: row.discussionId };
      if (acknowledged.has(row.operationId) && this.deps.voice.removeAcknowledged) {
        // A busy reader retains its durable cleanup job; it must not hold a send lane.
        if (!await this.deps.voice.removeAcknowledged(scope, row.token)) continue;
      } else await this.deps.voice.remove(scope, row.token);
      await store.finishVoiceCleanup(row.operationId);
    }
  }
  recoverCommitted(): Promise<void> {
    const scope = this.deps.scope(); const revision = this.deps.revision();
    const adapter = this.deps.voice;
    if (!scope || !adapter?.listDurable) return Promise.resolve();
    const recoveryKey = `${revision}:${scope.generation}:${scope.accountId}:${scope.coupleId}`;
    const existing = this.recoveries.get(recoveryKey); if (existing) return existing;
    const task = (async () => {
      const current = () => this.deps.current(scope, revision);
      const voices = await adapter.listDurable!({ accountId: scope.accountId, coupleId: scope.coupleId });
      for (const voice of voices) {
        if (!current()) return;
        if (voice.accountId !== scope.accountId || voice.coupleId !== scope.coupleId) throw new ApiFailure('INVALID_RESPONSE');
        const store = await this.deps.storage();
        const entries = await store.list(scope.accountId, scope.coupleId); if (!current()) return;
        const recorded = entries.find(entry => entry.operationId === voice.operationId);
        if (recorded) {
          if (recorded.state === 'ACKNOWLEDGED' && adapter.removeAcknowledged) await adapter.removeAcknowledged(voice, voice.token);
          else if (recorded.state === 'ACKNOWLEDGED' || recorded.state === 'FAILED') await adapter.remove(voice, voice.token);
          continue;
        }
        const known = this.current(scope, revision, voice.discussionId) && await this.known(scope, voice.discussionId);
        if (!current()) return;
        if (!known) { await adapter.remove(voice, voice.token); continue; }
        // Recover only an explicit release fsynced natively before a crash in
        // the following SQL transaction, preserving its original operation UUID.
        await this.enqueue(voice.discussionId, { kind: 'SEND_VOICE', voice }, voice.operationId);
      }
    })().finally(() => { if (this.recoveries.get(recoveryKey) === task) this.recoveries.delete(recoveryKey); });
    this.recoveries.set(recoveryKey, task); return task;
  }
  async purgeFiles(scope: { accountId: string; coupleId?: string }) { await this.deps.voice?.purgeScope(scope); await this.cleanup(scope.accountId); }
  async reconcile(messages: readonly ChatMessage[], scope: OutboxScope) {
    const revision = this.deps.revision();
    await this.deps.exclusive(async () => {
      if (!this.deps.current(scope, revision)) return;
      const store = await this.deps.storage(); const entries = await store.list(scope.accountId, scope.coupleId);
      for (const raw of messages) {
        const parsed = chatMessageSchema.safeParse(raw); if (!parsed.success) continue;
        const message = parsed.data;
        if (!this.current(scope, revision, message.discussionId) || message.ownership !== 'AUTHOR' || message.authorUserId !== scope.accountId) continue;
        const entry = entries.find((item) => item.operationId === message.operationId && item.discussionId === message.discussionId);
        if (!entry || !this.matches(entry, message)) continue;
        await store.acknowledge(entry.operationId);
        this.lanes.get(key(scope, message.discussionId))?.abort();
      }
      await this.deps.reload();
    });
    await this.cleanup(scope.accountId).catch(() => undefined);
    this.wake();
  }
  private matches(entry: OutboxEntry, message: ChatMessage) {
    if (message.ownership !== 'AUTHOR' || message.authorUserId !== entry.accountId || message.operationId !== entry.operationId || message.discussionId !== entry.discussionId) return false;
    if (entry.kind === 'SEND_TEXT') return message.kind === 'TEXT' && message.content === entry.content;
    if (entry.kind !== 'SEND_VOICE' || !entry.voiceJson || message.kind !== 'VOICE') return false;
    const voice = JSON.parse(entry.voiceJson) as DurableVoice;
    return message.voice.sha256 === voice.sha256 && message.voice.byteSize === voice.byteSize && message.voice.durationMs === voice.durationMs;
  }
  wake() {
    if (!this.online || !this.foreground || !this.deps.canDrain() || !this.deps.scope() || this.suspendedGeneration === this.deps.scope()?.generation) return;
    // A future backoff in one lane must not delay a newly queued independent
    // thread. The per-lane due dates still prevent its own premature retry.
    clearTimeout(this.timer); this.timer = undefined;
    if (this.pumping) { this.wakeRequested = true; return; }
    this.timer = setTimeout(() => { this.timer = undefined; void this.pump(); }, 0);
  }
  private async pump() {
    if (this.pumping || !this.online || !this.foreground || !this.deps.canDrain()) return;
    this.pumping = true;
    let nextDue = Infinity;
    try {
      const scope = this.deps.scope(); if (!scope || this.suspendedGeneration === scope.generation) return;
      const revision = this.deps.revision();
      const entries = await (await this.deps.storage()).list(scope.accountId, scope.coupleId);
      if (!this.deps.current(scope, revision)) return;
      const first = new Map<string, OutboxEntry>();
      for (const entry of entries) if (entry.discussionId && ['PENDING', 'SENDING'].includes(entry.state) && !first.has(entry.discussionId)) first.set(entry.discussionId, entry);
      for (const [discussionId, entry] of first) {
        const lane = key(scope, discussionId);
        if (!this.current(scope, revision, discussionId) || this.lanes.has(lane)) continue;
        const due = this.due.get(lane) ?? 0;
        if (due > this.deps.now()) { nextDue = Math.min(nextDue, due); continue; }
        if (this.lanes.size >= 2) continue;
        const controller = new AbortController(); this.lanes.set(lane, controller);
        void this.send(entry, scope, revision, controller).catch(() => { this.due.set(lane, this.deps.now() + 5000); }).finally(() => {
          if (this.lanes.get(lane) === controller) this.lanes.delete(lane);
          this.wake();
        });
      }
    } catch { nextDue = this.deps.now() + 5000; }
    finally {
      this.pumping = false;
      if (this.wakeRequested) { this.wakeRequested = false; this.wake(); }
      else if (Number.isFinite(nextDue) && !this.timer && this.online && this.foreground) this.timer = setTimeout(() => { this.timer = undefined; void this.pump(); }, Math.max(1, nextDue - this.deps.now()));
    }
  }
  private async send(entry: OutboxEntry, scope: OutboxScope, revision: number, controller: AbortController) {
    const discussionId = entry.discussionId!; const lane = key(scope, discussionId);
    const current = () => this.current(scope, revision, discussionId) && this.deps.canDrain() && !controller.signal.aborted;
    const store = await this.deps.storage();
    const check = async () => {
      if (!current()) throw new SettledOperation();
      const row = (await store.list(scope.accountId, scope.coupleId)).find((item) => item.operationId === entry.operationId);
      if (!current() || !row || !['PENDING', 'SENDING'].includes(row.state)) throw new SettledOperation();
    };
    const base = `/couples/${encodeURIComponent(scope.coupleId)}/discussions/${encodeURIComponent(discussionId)}`;
    let preflightCompleted = false;
    try {
      await this.deps.refreshBootstrap(scope); await check();
      const response = discussionResponseSchema.parse(await this.deps.session.request(base, { signal: controller.signal })); await check();
      if (response.coupleId !== scope.coupleId || response.discussion.id !== discussionId) throw new ApiFailure('INVALID_RESPONSE');
      await this.remember(response, scope.generation); await check();
      preflightCompleted = true;
      await this.deps.exclusive(async () => { await check(); await store.markSending(entry.operationId); await this.deps.reload(); });
      let confirmed: MessageResponse;
      if (entry.kind === 'SEND_TEXT') confirmed = messageResponseSchema.parse(await this.deps.session.request(`${base}/messages`, { method: 'POST', key: entry.operationId, body: { kind: 'TEXT', content: entry.content }, signal: controller.signal }));
      else {
        const voice = JSON.parse(entry.voiceJson!) as DurableVoice; const adapter = this.deps.voice;
        if (!adapter) throw new ApiFailure('LOCAL_STORAGE_UNAVAILABLE');
        const uploads = `${base}/voice-uploads`;
        const initialize = () => this.deps.session.request(uploads, { method: 'POST', key: entry.operationId, body: voiceManifest(voice), signal: controller.signal });
        const value = entry.uploadId ? await this.deps.session.request(`${uploads}/${encodeURIComponent(entry.uploadId)}`, { signal: controller.signal }).catch((error) => {
          if (error instanceof ApiFailure && error.code === 'VOICE_UPLOAD_UNAVAILABLE' && error.status === 410) return initialize();
          throw error;
        }) : await initialize();
        let result = voiceUploadResponseSchema.parse(value);
        const uploadId = result.upload.id;
        const verify = () => {
          if (result.coupleId !== scope.coupleId || result.discussionId !== discussionId || result.upload.operationId !== entry.operationId || result.upload.id !== uploadId
            || new Set(result.upload.missingChunks).size !== result.upload.missingChunks.length || result.upload.missingChunks.some((index) => !voice.chunks[index])) throw new ApiFailure('INVALID_RESPONSE');
        };
        await check(); verify(); await store.setUpload(entry.operationId, result.upload.id);
        for (const index of result.upload.missingChunks) {
          if (result.upload.status === 'ACCEPTED') break;
          await check(); const chunk = voice.chunks[index];
          const range = await adapter.readRange({ accountId: scope.accountId, coupleId: scope.coupleId, discussionId }, voice.token, index * VOICE_CHUNK_BYTES, chunk.byteSize).catch((error: unknown) => {
            if (error instanceof Error && ['VOICE_INVALID_FILE', 'VOICE_ACCESS_REVOKED', 'VOICE_INVALID_SCOPE'].includes(error.message)) throw new ApiFailure('VOICE_INVALID', 422);
            throw error;
          }); await check();
          if (range.byteSize !== chunk.byteSize || range.sha256 !== chunk.sha256) throw new ApiFailure('VOICE_INVALID', 422);
          let bytes: Uint8Array;
          try { bytes = binaryRange(range.base64, range.byteSize); }
          catch { throw new ApiFailure('VOICE_INVALID', 422); }
          result = voiceUploadResponseSchema.parse(await this.deps.session.request(`${uploads}/${encodeURIComponent(result.upload.id)}/chunks/${index}`, { method: 'PUT', binary: bytes, signal: controller.signal }));
          await check(); verify();
        }
        if (result.upload.status !== 'ACCEPTED') {
          result = voiceUploadResponseSchema.parse(await this.deps.session.request(`${uploads}/${encodeURIComponent(result.upload.id)}/finalize`, { method: 'POST', key: entry.operationId, body: {}, signal: controller.signal }));
          await check(); verify();
        }
        if (result.upload.status !== 'ACCEPTED' || !result.upload.message) throw new ApiFailure('SERVICE_UNAVAILABLE', 503);
        confirmed = messageResponseSchema.parse({ coupleId: result.coupleId, discussionId: result.discussionId, serverNow: result.serverNow, lastSequence: result.lastSequence, message: result.upload.message });
      }
      await check();
      if (confirmed.coupleId !== scope.coupleId || confirmed.discussionId !== discussionId || BigInt(confirmed.lastSequence) < BigInt(confirmed.message.sequence) || !this.matches(entry, confirmed.message)) throw new ApiFailure('INVALID_RESPONSE');
      await this.deps.exclusive(async () => {
        await check(); await this.deps.confirmed?.(confirmed, scope, current); await check();
        await store.acknowledge(entry.operationId); await this.deps.reload();
      });
      this.attempts.delete(lane); this.due.delete(lane);
      await this.cleanup(scope.accountId).catch(() => undefined);
    } catch (error) {
      if (error instanceof SettledOperation || !current()) return;
      if (error instanceof ApiFailure && ['SESSION_EXPIRED', 'SESSION_REVOKED', 'REFRESH_ALREADY_ROTATED', 'STALE_SESSION'].includes(error.code)) { this.suspendedGeneration = scope.generation; return; }
      if (error instanceof ApiFailure && ['COUPLE_ACCESS_REVOKED', 'COUPLE_NOT_READY'].includes(error.code)) { await this.deps.denyCouple(scope, revision); return; }
      if (error instanceof ApiFailure && error.code === 'DISCUSSION_UNAVAILABLE') {
        if (this.deps.discussionUnavailable) await this.deps.discussionUnavailable(discussionId, scope, revision);
        else await this.deny(discussionId, scope, revision);
        return;
      }
      if (!preflightCompleted && error instanceof ApiFailure && error.status >= 400 && error.status < 500 && !isTemporaryFailure(error)) {
        // A generic preflight refusal does not prove that this pending payload was rejected.
        this.suspendedGeneration = scope.generation; this.deps.suspendedFailure(); return;
      }
      try {
        await this.deps.exclusive(async () => {
          if (!this.current(scope, revision, discussionId)) return;
          if (error instanceof ApiFailure && error.status >= 400 && error.status < 500 && !isTemporaryFailure(error) && error.code !== 'VOICE_UPLOAD_INCOMPLETE') { await store.markFailed(entry.operationId, error.code); this.deps.failure(); }
          else {
            await store.markPending(entry.operationId, error instanceof ApiFailure ? error.code : 'REQUEST_FAILED');
            const attempt = this.attempts.get(lane) ?? 0; this.attempts.set(lane, attempt + 1);
            const delay = Math.min(60_000, 5000 * 2 ** Math.min(attempt, 4));
            const retry = error instanceof ApiFailure && error.retryAt ? Date.parse(error.retryAt) - (error.serverNow ? Date.parse(error.serverNow) : this.deps.now()) : 0;
            this.due.set(lane, this.deps.now() + Math.max(delay, Number.isFinite(retry) ? retry : 0));
          }
          await this.deps.reload();
        });
      } catch { this.due.set(lane, this.deps.now() + 5000); }
      await this.cleanup(scope.accountId).catch(() => undefined);
    }
  }
}
