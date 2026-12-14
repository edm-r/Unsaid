import { authorNoteResponseSchema, closureResponseSchema, coupleSeparationResponseSchema, SEPARATION_CONSENT_VERSION, noteContentSchema, noteExcerpt, type Bootstrap, type ClosureResponse, type CoupleSeparationResponse, type NoteCard, type ChatMessage, type DiscussionResponse, type MessageResponse } from '@unsaid/contracts';
import { ApiFailure, isTemporaryFailure } from '@/api/client';
import type { SessionStore } from '@/auth/session-store';
import type { CoupleSeparationIntent, PendingCoupleSeparations } from '@/auth/pending-couple-separations';
import type { OutboxStorage , DurableVoice, OutboxEntry } from './storage';
import type { PendingNote } from './types';
import { ChatOutbox, pendingMessage, type PendingMessage } from './chat-coordinator';
import type { EncryptedVoiceAdapter } from './voice-adapter';
export type { PendingMessage } from './chat-coordinator';

export type OutboxScope = { accountId: string; coupleId: string; generation: number };
type Snapshot = { pendingMessages: readonly PendingMessage[]; pendingNotes: readonly PendingNote[]; ready: boolean; online: boolean; failure: string | null; scope: string };
const scopeKey = (scope: OutboxScope | null) => scope ? `${scope.generation}:${scope.accountId}:${scope.coupleId}` : '';
const impossible = 'Certains envois ne sont plus possibles. Les éléments concernés ont été supprimés de cet appareil.';
const accessSuspended = 'Les envois sont suspendus. L’accès à votre espace doit être vérifié.';
const localUnavailable = 'Le stockage sécurisé de cet appareil est indisponible. Libère de l’espace ou réessaie après avoir déverrouillé l’appareil.';
function serverRetryDeadline(error: unknown, localNow: number): number {
  if (!(error instanceof ApiFailure) || !isTemporaryFailure(error) || !error.retryAt) return 0;
  const retry = Date.parse(error.retryAt);
  const reference = error.serverNow ? Date.parse(error.serverNow) : localNow;
  // Server-relative duration avoids resending early when the device clock differs.
  return Number.isFinite(retry) && Number.isFinite(reference) ? localNow + Math.max(0, retry - reference) : 0;
}
type Dependencies = {
  session: SessionStore;
  storage: () => Promise<OutboxStorage>;
  getBootstrap: (generation: number) => Bootstrap | undefined;
  setBootstrap: (bootstrap: Bootstrap, generation: number) => void;
  clearBootstrap: (generation: number) => void;
  clearNotes: () => void;
  confirmed: (result: ReturnType<typeof authorNoteResponseSchema.parse>, scope: OutboxScope, isCurrent: () => boolean) => Promise<void>;
  confirmedMessage?: (result: MessageResponse, scope: OutboxScope, isCurrent: () => boolean) => Promise<void>;
  clearDiscussion?: (discussionId: string) => void;
  voice?: EncryptedVoiceAdapter;
  uuid: () => string;
  now?: () => number;
  separations?: PendingCoupleSeparations;
};

/** One foreground coordinator. SQLite owns durability; this snapshot only presents it. */
export class OutboxCoordinator {
  private state: Snapshot = { pendingMessages: [], pendingNotes: [], ready: false, online: false, failure: null, scope: '' };
  private listeners = new Set<() => void>();
  private serial: Promise<unknown> = Promise.resolve();
  private draining = false;
  private foreground = false;
  private online = false;
  private paused = false;
  private blockedCouples = new Set<string>();
  private separatingCouples = new Set<string>();
  private separationIntents: CoupleSeparationIntent[] = [];
  private separationRequests = new Map<string, Promise<CoupleSeparationResponse>>();
  private suspendedGeneration: number | null = null;
  private persistedBootstrap: string | null = null;
  private epoch = 0;
  private failures = 0;
  private nextAttempt = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private now: () => number;
  private chat: ChatOutbox;
  private recoveryAttempt = 0;
  private recoveryPending = false;
  private verifiedRecovery: string | null = null;
  private closureScan?: Promise<void>;
  private closureCursor: { scope: string; cursor?: string } = { scope: '' };
  private checkingClosures = new Set<string>();
  private unresolvedClosures = new Map<string, { discussionId: string; scope: OutboxScope; revision: number }>();
  constructor(private deps: Dependencies) {
    this.now = deps.now ?? Date.now;
    this.chat = new ChatOutbox({ session: deps.session, storage: deps.storage, uuid: deps.uuid, now: this.now,
      scope: () => this.scope(), revision: () => this.epoch, current: (scope, revision) => this.current(scope, revision),
      canDrain: () => this.recoveryReady(),
      exclusive: (work) => this.exclusive(work), reload: () => this.reload(),
      queued: (entry) => this.publishQueuedMessage(entry), failure: () => this.publish({ failure: impossible }),
      suspendedFailure: () => this.publish({ failure: accessSuspended }),
      confirmed: deps.confirmedMessage, clearDiscussion: (discussionId) => {
        this.publish({ pendingMessages: this.state.pendingMessages.filter((message) => message.discussionId !== discussionId) });
        deps.clearDiscussion?.(discussionId);
      }, voice: deps.voice,
      denyCouple: (scope, revision) => this.denyCouple(scope, revision),
      discussionUnavailable: (discussionId, scope, revision) => this.handleDiscussionFailure(new ApiFailure('DISCUSSION_UNAVAILABLE', 404), discussionId, scope, revision),
      refreshBootstrap: async (scope) => {
        const revision = this.epoch;
        const value = await deps.session.request<Bootstrap>('/me/bootstrap'); this.assert(scope, revision);
        await this.acceptBootstrap(value, scope.generation); this.assert(scope, revision);
      },
    });
  }
  private publishQueuedMessage(entry: OutboxEntry) {
    const item = pendingMessage(entry); if (!item) return;
    const previous = this.state.pendingMessages.filter((message) => message.operationId !== item.operationId);
    this.publish({ pendingMessages: [...previous, item].sort((a, b) => a.localOrder - b.localOrder) });
  }
  enqueueText(discussionId: string, content: string, operationId?: string) { return this.chat.enqueue(discussionId, { kind: 'SEND_TEXT', content }, operationId); }
  enqueueVoice(discussionId: string, voice: DurableVoice, operationId = voice.operationId) { return this.chat.enqueue(discussionId, { kind: 'SEND_VOICE', voice }, operationId); }
  rememberDiscussion(response: DiscussionResponse, generation: number) { return this.chat.remember(response, generation); }
  loadKnownDiscussion(discussionId: string) { return this.chat.load(discussionId); }
  async listKnownDiscussions(coupleId: string, cursor?: string) {
    const scope = this.scope(); const epoch = this.epoch;
    if (!scope || scope.coupleId !== coupleId) throw new ApiFailure('STALE_SESSION');
    const store = await this.deps.storage(); this.assert(scope, epoch);
    const page = await store.listDiscussions(scope.accountId, coupleId, cursor, 20);
    this.assert(scope, epoch);
    return { ...page, items: page.items.filter(card => !!card.discussionId && this.chat.allows(card.discussionId)) };
  }
  allowsDiscussion(discussionId: string) { return this.chat.allows(discussionId); }
  discussionWasClosed(discussionId: string) { return this.chat.wasClosed(discussionId); }
  checkingDiscussionClosure(discussionId: string) { const scope = this.scope(); return !!scope && this.checkingClosures.has(`${scopeKey(scope)}:${discussionId}`); }
  async acceptDiscussionClosure(value: unknown, discussionId: string, scope: OutboxScope | null, revision: number): Promise<ClosureResponse> {
    if (!scope || !this.current(scope, revision)) throw new ApiFailure('STALE_SESSION');
    const result = closureResponseSchema.safeParse(value);
    if (!result.success || result.data.coupleId !== scope.coupleId || result.data.discussionId !== discussionId) throw new ApiFailure('INVALID_RESPONSE');
    const identity = `${scopeKey(scope)}:${discussionId}`;
    const wasChecking = this.checkingClosures.has(identity);
    if (result.data.closure.state === 'DELETED') {
      await this.chat.deny(discussionId, scope, revision, 'closed');
      this.unresolvedClosures.delete(identity); this.checkingClosures.delete(identity);
    } else if (this.unresolvedClosures.has(identity)) {
      await this.chat.deny(discussionId, scope, revision);
      this.unresolvedClosures.delete(identity); this.checkingClosures.delete(identity);
    }
    if (!this.current(scope, revision)) throw new ApiFailure('STALE_SESSION');
    if (wasChecking && !this.checkingClosures.has(identity)) this.publish({});
    return result.data;
  }
  async readDiscussionClosure(discussionId: string, scope = this.scope(), revision = this.epoch) {
    if (!scope || !this.current(scope, revision)) throw new ApiFailure('STALE_SESSION');
    if (!this.online) throw new ApiFailure('NETWORK_UNAVAILABLE');
    const value = await this.deps.session.request(`/couples/${encodeURIComponent(scope.coupleId)}/discussions/${encodeURIComponent(discussionId)}/closure`);
    return this.acceptDiscussionClosure(value, discussionId, scope, revision);
  }
  /** A bounded page per foreground pass; the cursor continues through all known
   * threads. Send lanes separately reauthorize their own discussion before replay. */
  reconcileDiscussionClosures(): Promise<void> {
    if (this.closureScan) return this.closureScan;
    const scope = this.scope(); const revision = this.epoch;
    if (!scope || !this.online || !this.foreground) return Promise.resolve();
    const identity = `${revision}:${scopeKey(scope)}`;
    if (this.closureCursor.scope !== identity) this.closureCursor = { scope: identity };
    const task = (async () => {
      // These rows were already purged after an authoritative refusal. Retain
      // only their content-free cause check until REST can classify it. Rotate
      // unresolved checks so one prolonged failure cannot starve later threads.
      const unresolved = [...this.unresolvedClosures.entries()].filter(([, item]) => this.current(item.scope, item.revision)).slice(0, 20);
      for (let index = 0; index < unresolved.length; index += 2) {
        if (!this.current(scope, revision) || !this.online || !this.foreground) return;
        await Promise.allSettled(unresolved.slice(index, index + 2).map(async ([identity, item]) => {
          try { await this.readDiscussionClosure(item.discussionId, item.scope, item.revision); }
          finally {
            if (this.unresolvedClosures.get(identity) === item) {
              this.unresolvedClosures.delete(identity); this.unresolvedClosures.set(identity, item);
            }
          }
        }));
      }
      const page = await (await this.deps.storage()).listDiscussions(scope.accountId, scope.coupleId, this.closureCursor.cursor, 20);
      if (!this.current(scope, revision) || !this.online || !this.foreground) return;
      for (let index = 0; index < page.items.length; index += 2) {
        if (!this.current(scope, revision) || !this.online || !this.foreground) return;
        await Promise.allSettled(page.items.slice(index, index + 2).map(card => this.readDiscussionClosure(card.discussionId!, scope, revision)));
      }
      if (this.current(scope, revision)) this.closureCursor = { scope: identity, cursor: page.resetCursor ? undefined : page.nextCursor ?? undefined };
    })().finally(() => { if (this.closureScan === task) this.closureScan = undefined; });
    this.closureScan = task; return task;
  }
  reconcileMessages(messages: readonly ChatMessage[], scope: OutboxScope) { return this.chat.reconcile(messages, scope); }
  async handleDiscussionFailure(error: unknown, discussionId: string, expectedScope: OutboxScope | null, revision: number) {
    if (!expectedScope || !this.current(expectedScope, revision) || !(error instanceof ApiFailure)) return;
    if (['COUPLE_ACCESS_REVOKED', 'COUPLE_NOT_READY'].includes(error.code)) await this.denyCouple(expectedScope, revision);
    else if (error.code === 'DISCUSSION_UNAVAILABLE') {
      // A deletion has a silent product outcome. Only its authenticated REST
      // tombstone, never a socket hint or a generic404, establishes that cause.
      const identity = `${scopeKey(expectedScope)}:${discussionId}`;
      this.checkingClosures.add(identity);
      this.chat.block(discussionId, expectedScope, revision);
      try {
        const closure = await this.readDiscussionClosure(discussionId, expectedScope, revision);
        if (closure?.closure.state !== 'DELETED') await this.chat.deny(discussionId, expectedScope, revision);
      } catch (failure) {
        if (!this.current(expectedScope, revision)) return;
        if (this.chat.wasClosed(discussionId)) return;
        if (isTemporaryFailure(failure) || failure instanceof ApiFailure && failure.code === 'INVALID_RESPONSE') {
          this.unresolvedClosures.set(identity, { discussionId, scope: expectedScope, revision });
          await this.chat.deny(discussionId, expectedScope, revision, 'unresolved');
        } else if (failure instanceof ApiFailure && ['COUPLE_ACCESS_REVOKED', 'COUPLE_NOT_READY'].includes(failure.code)) {
          await this.denyCouple(expectedScope, revision);
        } else await this.chat.deny(discussionId, expectedScope, revision);
      } finally {
        if (!this.unresolvedClosures.has(identity)) this.checkingClosures.delete(identity);
        if (this.current(expectedScope, revision)) this.publish({});
      }
    }
  }
  snapshot = () => this.state;
  revision = () => this.epoch;
  allows(scope: OutboxScope, revision: number) { return this.current(scope, revision); }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(update: Partial<Snapshot>) { this.state = { ...this.state, ...update }; this.listeners.forEach((listener) => listener()); }
  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const task = this.serial.then(work, work); this.serial = task.catch(() => undefined); return task;
  }
  scope(): OutboxScope | null {
    const session = this.deps.session.snapshot();
    const data = this.deps.getBootstrap(session.generation);
    return !this.paused && session.status === 'signedIn' && session.accountId === data?.self.id && data?.gate === 'READY' && data.couple?.status === 'ACTIVE'
      && !this.blockedCouples.has(`${data.self.id}:${data.couple.id}`) && !this.separatingCouples.has(`${data.self.id}:${data.couple.id}`)
      ? { accountId: data.self.id, coupleId: data.couple.id, generation: session.generation } : null;
  }
  private current(scope: OutboxScope, epoch = this.epoch) { return epoch === this.epoch && scopeKey(this.scope()) === scopeKey(scope); }
  private sameSession(scope: OutboxScope, epoch: number) {
    const session = this.deps.session.snapshot();
    return epoch === this.epoch && session.status === 'signedIn' && session.generation === scope.generation && session.accountId === scope.accountId;
  }
  private assert(scope: OutboxScope, epoch: number) { if (!this.current(scope, epoch)) throw new ApiFailure('STALE_SESSION'); }
  private recoveryReady(scope = this.scope(), epoch = this.epoch) {
    return !!scope && !this.recoveryPending && (!this.deps.voice?.listDurable || this.verifiedRecovery === `${epoch}:${scopeKey(scope)}`);
  }
  private async reload() {
    const scope = this.scope(); const epoch = this.epoch;
    if (!scope) { this.publish({ pendingMessages: [], pendingNotes: [], scope: '', ready: false }); return; }
    const store = await this.deps.storage();
    const entries = await store.list(scope.accountId, scope.coupleId);
    if (!this.current(scope, epoch)) return;
    this.publish({ ready: this.recoveryReady(scope, epoch), scope: scopeKey(scope), pendingMessages: entries.filter(entry => !!entry.discussionId && this.chat.allows(entry.discussionId)).map(pendingMessage).filter((item): item is PendingMessage => item !== null), pendingNotes: entries.filter((entry) => entry.kind === 'CREATE_NOTE' && entry.content !== null && (entry.state === 'PENDING' || entry.state === 'SENDING')).map((entry) => ({
      operationId: entry.operationId, coupleId: entry.coupleId, content: entry.content!, excerpt: noteExcerpt(entry.content!), createdAt: entry.createdAt, state: entry.state as 'PENDING' | 'SENDING',
    })) });
  }
  private fenceSeparation(accountId: string, coupleId: string, ended = false) {
    const key = `${accountId}:${coupleId}`;
    const alreadyBlocked = this.blockedCouples.has(key) || this.separatingCouples.has(key);
    if (ended) this.blockedCouples.add(key);
    this.separatingCouples.add(key);
    this.persistedBootstrap = null;
    if (this.deps.session.snapshot().accountId !== accountId || this.deps.getBootstrap(this.deps.session.snapshot().generation)?.couple?.id !== coupleId) return;
    if (!alreadyBlocked) { this.chat.stop(); this.epoch++; this.deps.clearNotes(); }
    this.publish({ pendingMessages: [], pendingNotes: [], ready: false, scope: '' });
  }
  /** Called before restoring any encrypted READY cache. It never sends consent. */
  async restoreCoupleSeparations() {
    if (!this.deps.separations) return;
    this.separationIntents = await this.deps.separations.list();
    for (const intent of this.separationIntents) this.fenceSeparation(intent.accountId, intent.coupleId, intent.kind === 'PURGE');
    for (const intent of [...this.separationIntents]) {
      if (intent.kind !== 'PURGE') continue;
      await this.exclusive(() => this.purgeEndedCouple(intent.accountId, intent.coupleId))
        .catch(() => this.publish({ ready: false, failure: localUnavailable }));
    }
  }
  separationPending(coupleId: string) {
    const accountId = this.deps.session.snapshot().accountId;
    return !!accountId && this.separatingCouples.has(`${accountId}:${coupleId}`);
  }
  allowsCachedCouple(accountId: string, coupleId: string) {
    return !this.blockedCouples.has(`${accountId}:${coupleId}`) && !this.separatingCouples.has(`${accountId}:${coupleId}`);
  }
  private separationAccount(coupleId: string, generation: number) {
    const session = this.deps.session.snapshot();
    if (session.status !== 'signedIn' || session.generation !== generation || !session.accountId || this.paused) throw new ApiFailure('STALE_SESSION');
    const bootstrap = this.deps.getBootstrap(generation);
    if (bootstrap?.self.id !== session.accountId || bootstrap.couple?.id !== coupleId) {
      if (!this.separationIntents.some(intent => intent.accountId === session.accountId && intent.coupleId === coupleId)) throw new ApiFailure('STALE_SESSION');
      if (bootstrap?.couple && bootstrap.couple.id !== coupleId) throw new ApiFailure('STALE_SESSION');
    }
    return session.accountId;
  }
  private async recordSeparationEnd(accountId: string, coupleId: string) {
    this.fenceSeparation(accountId, coupleId, true);
    if (!this.deps.separations) return;
    const intent: CoupleSeparationIntent = { kind: 'PURGE', accountId, coupleId };
    this.separationIntents = [...this.separationIntents.filter(item => item.accountId !== accountId || item.coupleId !== coupleId), intent];
    try { await this.deps.separations.markEnded(accountId, coupleId); }
    catch {
      // Independent protection still gets its chance if the journal write is
      // unavailable: invalidate the offline cache and actually purge the scope.
      // Failure leaves the runtime barrier closed and is never a cleanup receipt.
      await this.purgeEndedCouple(accountId, coupleId);
    }
  }
  /** Complete the journal only after both SQL and native files really purged. */
  private async purgeEndedCouple(accountId: string, coupleId: string) {
    try {
      const store = await this.deps.storage();
      await store.clearBootstrap(accountId);
      await store.purgeCouple(accountId, coupleId);
    } finally { await this.chat.purgeFiles({ accountId, coupleId }); }
    // A failed markEnded write can leave the older CONFIRMATION on disk. Once
    // actual deletion finished, complete that exact persisted record as well.
    const persisted = (await this.deps.separations?.list())?.find(item => item.accountId === accountId && item.coupleId === coupleId);
    if (persisted) await this.deps.separations?.complete(persisted);
    this.separationIntents = this.separationIntents.filter(item => item.accountId !== accountId || item.coupleId !== coupleId);
    this.separatingCouples.delete(`${accountId}:${coupleId}`);
    this.publish({});
  }
  private async acceptCoupleSeparation(value: unknown, coupleId: string, accountId: string, generation: number) {
    const parsed = coupleSeparationResponseSchema.safeParse(value);
    if (!parsed.success || parsed.data.coupleId !== coupleId || parsed.data.bootstrap.self.id !== accountId) throw new ApiFailure('INVALID_RESPONSE');
    const result = parsed.data;
    await this.exclusive(async () => {
      const session = this.deps.session.snapshot();
      if (session.status !== 'signedIn' || session.generation !== generation || session.accountId !== accountId || this.paused) throw new ApiFailure('STALE_SESSION');
      if (result.separation.state === 'ENDED') await this.recordSeparationEnd(accountId, coupleId);
      else {
        if (this.blockedCouples.has(`${accountId}:${coupleId}`)) throw new ApiFailure('STALE_SESSION');
        const current = this.deps.getBootstrap(generation);
        if (current && (current.version > result.bootstrap.version || current.couple?.id !== coupleId)) throw new ApiFailure('STALE_SESSION');
        const intent = this.separationIntents.find(item => item.accountId === accountId && item.coupleId === coupleId);
        if (intent?.kind === 'CONFIRMATION') await this.deps.separations?.complete(intent);
        this.separationIntents = this.separationIntents.filter(item => item !== intent);
        this.separatingCouples.delete(`${accountId}:${coupleId}`);
        this.publish({});
      }
    });
    const bootstrap = await this.acceptBootstrap(result.bootstrap, generation);
    if (result.separation.state === 'ENDED' && this.separationIntents.some(intent => intent.accountId === accountId && intent.coupleId === coupleId)) throw new ApiFailure('LOCAL_CLEANUP_UNAVAILABLE');
    return { ...result, bootstrap };
  }
  readCoupleSeparation(coupleId: string, generation: number): Promise<CoupleSeparationResponse> {
    const accountId = this.separationAccount(coupleId, generation);
    const key = `${generation}:${accountId}:${coupleId}`;
    const active = this.separationRequests.get(key);
    if (active) return active;
    if (!this.online) return Promise.reject(new ApiFailure('NETWORK_UNAVAILABLE'));
    const task = this.deps.session.request(`/couples/${encodeURIComponent(coupleId)}/separation`)
      .then(value => this.acceptCoupleSeparation(value, coupleId, accountId, generation))
      .finally(() => { if (this.separationRequests.get(key) === task) this.separationRequests.delete(key); });
    this.separationRequests.set(key, task);
    return task;
  }
  /** Explicit UI action only. No outbox lane, timer or reconnect calls POST. */
  confirmCoupleSeparation(coupleId: string, generation: number): Promise<CoupleSeparationResponse> {
    const accountId = this.separationAccount(coupleId, generation);
    const key = `${generation}:${accountId}:${coupleId}`;
    const active = this.separationRequests.get(key);
    if (active) return active;
    if (!this.online) return Promise.reject(new ApiFailure('NETWORK_UNAVAILABLE'));
    const task = (async () => {
      if (!this.deps.separations) throw new ApiFailure('LOCAL_CLEANUP_UNAVAILABLE');
      this.fenceSeparation(accountId, coupleId);
      let intent: CoupleSeparationIntent & { kind: 'CONFIRMATION' };
      try { intent = await this.deps.separations.begin(accountId, coupleId); }
      catch (error) { await this.restoreCoupleSeparations().catch(() => undefined); throw error; }
      this.separationIntents = [...this.separationIntents.filter(item => item.accountId !== accountId || item.coupleId !== coupleId), intent];
      this.separationAccount(coupleId, generation);
      try {
        const value = await this.deps.session.request(`/couples/${encodeURIComponent(coupleId)}/separation`, {
          method: 'POST', key: intent.operationId,
          body: { consentVersion: SEPARATION_CONSENT_VERSION, confirmSeparation: true },
        });
        return await this.acceptCoupleSeparation(value, coupleId, accountId, generation);
      } catch (failure) {
        // An ACK can be lost after the permanent act. Reconcile with GET, never
        // automatically send another consent (including after a process restart).
        if (this.deps.session.snapshot().generation === generation && this.deps.session.snapshot().accountId === accountId) {
          const value = await this.deps.session.request(`/couples/${encodeURIComponent(coupleId)}/separation`).catch(() => null);
          if (value) {
            const result = await this.acceptCoupleSeparation(value, coupleId, accountId, generation);
            if (result.separation.state === 'ENDED') return result;
          }
        }
        throw failure;
      }
    })().finally(() => { if (this.separationRequests.get(key) === task) this.separationRequests.delete(key); });
    this.separationRequests.set(key, task);
    return task;
  }
  async reconcileCoupleSeparations(generation: number) {
    const accountId = this.deps.session.snapshot().accountId;
    for (const intent of [...this.separationIntents]) {
      if (intent.accountId !== accountId || intent.kind !== 'CONFIRMATION') continue;
      const canonical = this.deps.getBootstrap(generation);
      // A newly linked scope is reconciled by the following fresh bootstrap;
      // an old command must not prevent polling the current relationship.
      if (canonical?.couple && canonical.couple.id !== intent.coupleId) continue;
      await this.readCoupleSeparation(intent.coupleId, generation);
    }
  }
  async scopeChanged() {
    if (this.state.scope !== scopeKey(this.scope())) {
      this.chat.stop(); this.epoch++;
      this.publish({ pendingMessages: [], pendingNotes: [], ready: false, scope: scopeKey(this.scope()), ...(this.deps.session.snapshot().status !== 'signedIn' ? { failure: null } : {}) });
    }
    const attempt = ++this.recoveryAttempt;
    const epoch = this.epoch;
    const identity = `${epoch}:${scopeKey(this.scope())}`;
    const recoveryCurrent = () => attempt === this.recoveryAttempt && identity === `${this.epoch}:${scopeKey(this.scope())}`;
    this.recoveryPending = true; this.verifiedRecovery = null; this.publish({ ready: false });
    let recoveryFailed = false;
    try { await this.chat.recoverCommitted(); }
    catch { recoveryFailed = true; }
    finally { if (recoveryCurrent()) this.recoveryPending = false; }
    // An older recovery must not reopen, block or display an error in a newer scope.
    if (!recoveryCurrent()) return;
    try {
      if (recoveryFailed) throw new Error();
      this.verifiedRecovery = identity;
      await this.exclusive(async () => { if (recoveryCurrent()) await this.reload(); });
      if (!recoveryCurrent()) return;
      if (this.state.failure === localUnavailable && this.state.ready) this.publish({ failure: null });
    } catch {
      if (!recoveryCurrent()) return;
      this.publish({ ready: false, failure: localUnavailable });
    }
    const current = this.scope();
    if (current) void this.chat.cleanup(current.accountId).catch(() => undefined);
    this.wake();
  }
  async cleanupVoiceFiles(): Promise<void> {
    const scope = this.scope();
    if (scope) await this.chat.cleanup(scope.accountId);
  }
  setEnvironment(online: boolean, foreground: boolean) {
    const resumed = foreground && !this.foreground;
    this.online = online; this.foreground = foreground; this.chat.environment(online, foreground);
    this.publish({ online });
    if (!foreground || !online) { clearTimeout(this.timer); this.timer = undefined; }
    else this.wake();
    if (resumed && this.deps.voice?.listDurable) void this.scopeChanged();
  }
  async enqueueNote(content: string, operationId = this.deps.uuid()) {
    const parsed = noteContentSchema.parse(content);
    const scope = this.scope(); const epoch = this.epoch;
    if (!scope) throw new ApiFailure('STALE_SESSION');
    try {
      await this.exclusive(async () => {
        this.assert(scope, epoch);
        const store = await this.deps.storage(); this.assert(scope, epoch);
        const entry = await store.enqueue({ operationId, accountId: scope.accountId, coupleId: scope.coupleId, content: parsed, createdAt: new Date(this.now()).toISOString() });
        if (!this.current(scope, epoch)) {
          // A logout/purge is ordered after this transaction. Never publish its late result.
          throw new ApiFailure('STALE_SESSION');
        }
        // enqueue returns only after COMMIT. A subsequent read failure must not
        // make the editor report this durable operation as an unsuccessful save.
        const pending: PendingNote = { operationId: entry.operationId, coupleId: entry.coupleId,
          content: entry.content!, excerpt: noteExcerpt(entry.content!), createdAt: entry.createdAt, state: entry.state as 'PENDING' | 'SENDING' };
        const previous = this.state.scope === scopeKey(scope) ? this.state.pendingNotes : [];
        const pendingNotes = previous.some((note) => note.operationId === entry.operationId)
          ? previous.map((note) => note.operationId === entry.operationId ? pending : note) : [...previous, pending];
        this.publish({ ready: this.recoveryReady(scope, epoch), scope: scopeKey(scope), pendingNotes });
      });
    } catch (error) {
      if (error instanceof ApiFailure && error.code === 'STALE_SESSION') throw error;
      throw new ApiFailure('LOCAL_STORAGE_UNAVAILABLE');
    }
    this.wake();
  }
  /** Called only for authenticated server data, never for the offline cache. */
  acceptBootstrap(next: Bootstrap, generation: number): Promise<Bootstrap> {
    return this.exclusive(async () => {
      const active = () => this.deps.session.snapshot().generation === generation && this.deps.session.snapshot().status === 'signedIn' && !this.paused;
      if (!active()) throw new ApiFailure('STALE_SESSION');
      if (!next?.self?.id || !Number.isSafeInteger(next.version)) throw new ApiFailure('INVALID_RESPONSE');
      await this.deps.session.identify(next.self.id, generation);
      if (!active()) throw new ApiFailure('STALE_SESSION');
      // A READY request begun before a canonical refusal must not clear its
      // durable invalidation and re-enable the old relationship after restart.
      if (next.couple && this.blockedCouples.has(`${next.self.id}:${next.couple.id}`)) throw new ApiFailure('STALE_SESSION');
      const previous = this.deps.getBootstrap(generation);
      if (previous && previous.self.id === next.self.id && previous.version > next.version) next = previous;
      const coupleId = next.gate === 'READY' && next.couple?.status === 'ACTIVE' ? next.couple.id : null;
      // Polling still authenticates against the server on every request. Only
      // identical encrypted persistence work is skipped; clock ticks are not a
      // business-state change. Include the session generation and account data.
      const persistenceKey = JSON.stringify([generation, { ...next, serverNow: undefined }]);
      const alreadyPersisted = this.persistedBootstrap === persistenceKey;
      if (previous?.couple?.id && previous.couple.id !== coupleId) { this.chat.stop(); this.epoch++; this.deps.clearNotes(); }
      try {
        if (!alreadyPersisted) {
          this.persistedBootstrap = null;
          // Persist the canonical loss of access before opening SQLite. A full
          // SQL disk must not erase the independent cold-start barrier.
          if (this.deps.separations) {
            const knownEnded = new Set([
              ...(next.separation ? [next.separation.coupleId] : []),
              ...(previous?.couple?.id && previous.couple.id !== next.couple?.id ? [previous.couple.id] : []),
              ...this.separationIntents.filter(intent => intent.accountId === next.self.id && intent.coupleId !== next.couple?.id).map(intent => intent.coupleId),
            ]);
            for (const id of knownEnded) { await this.recordSeparationEnd(next.self.id, id); if (!active()) throw new ApiFailure('STALE_SESSION'); }
          }
          const store = await this.deps.storage();
          if (!active()) throw new ApiFailure('STALE_SESSION');
          if (!coupleId || (previous?.couple?.id && previous.couple.id !== coupleId)) {
            // Native storage first records an invalidation in SecureStore. Even
            // a full/broken SQLite disk must not restore the revoked READY cache.
            await store.clearBootstrap(next.self.id);
            if (!active()) throw new ApiFailure('STALE_SESSION');
          }
          const obsolete = (await store.listCoupleIds(next.self.id)).filter((id) => id !== next.couple?.id);
          const ended = new Set([
            ...obsolete,
            ...(next.separation ? [next.separation.coupleId] : []),
            ...(previous?.couple?.id && previous.couple.id !== next.couple?.id ? [previous.couple.id] : []),
            ...this.separationIntents.filter(intent => intent.accountId === next.self.id && (intent.kind === 'PURGE' || intent.coupleId !== next.couple?.id)).map(intent => intent.coupleId),
          ]);
          if (this.deps.separations) {
            for (const id of ended) { await this.recordSeparationEnd(next.self.id, id); if (!active()) throw new ApiFailure('STALE_SESSION'); }
          }
          for (const id of this.deps.separations ? ended : obsolete) {
            if (!active()) throw new ApiFailure('STALE_SESSION');
            if (this.deps.separations) {
              await this.purgeEndedCouple(next.self.id, id);
            } else {
              try { await store.purgeCouple(next.self.id, id); }
              finally { await this.chat.purgeFiles({ accountId: next.self.id, coupleId: id }); }
            }
          }
          if (!active()) throw new ApiFailure('STALE_SESSION');
          if (obsolete.length) this.publish({ failure: impossible });
          if (coupleId && !this.separatingCouples.has(`${next.self.id}:${coupleId}`)) await store.saveBootstrap(next);
          else await store.clearBootstrap(next.self.id);
          if (!active()) throw new ApiFailure('STALE_SESSION');
          if (!coupleId || !this.separatingCouples.has(`${next.self.id}:${coupleId}`)) this.persistedBootstrap = persistenceKey;
        }
      } catch (error) {
        if (error instanceof ApiFailure && error.code === 'STALE_SESSION') throw error;
        // Failed encrypted persistence must not overwrite the newly known access
        // state with stale READY data, nor make an online account unusable.
        this.publish({ ready: false, ...(this.separationIntents.some(intent => intent.kind === 'PURGE' && intent.accountId === next.self.id) ? { failure: localUnavailable } : {}) });
      }
      if (!active()) throw new ApiFailure('STALE_SESSION');
      this.suspendedGeneration = null;
      if (this.state.failure === accessSuspended) this.publish({ failure: null });
      this.deps.setBootstrap(next, generation);
      if (!alreadyPersisted || !this.state.ready || this.state.scope !== scopeKey(this.scope())) {
        await this.reload().catch(() => this.publish({ ready: false }));
      }
      this.wake();
      return next;
    });
  }
  async pendingCount(accountId: string) {
    const entries = await (await this.deps.storage()).list(accountId);
    const operations = new Set(entries.filter((entry) => entry.state === 'PENDING' || entry.state === 'SENDING').map(entry => entry.operationId));
    if (this.deps.voice?.listDurable) for (const voice of await this.deps.voice.listDurable({ accountId })) {
      if (voice.accountId !== accountId) throw new ApiFailure('INVALID_RESPONSE');
      const entry = entries.find(item => item.operationId === voice.operationId);
      if (!entry || entry.state === 'PENDING' || entry.state === 'SENDING') operations.add(voice.operationId);
    }
    return operations.size;
  }
  async operationState(operationId: string) {
    const scope = this.scope(); const revision = this.epoch;
    if (!scope) throw new ApiFailure('STALE_SESSION');
    const entries = await (await this.deps.storage()).list(scope.accountId, scope.coupleId);
    this.assert(scope, revision);
    return entries.find(entry => entry.operationId === operationId)?.state;
  }
  /** Covers normal polling too, including when there is no queued operation. */
  async handleBootstrapFailure(error: unknown, generation: number, expectedScope: OutboxScope | null, revision: number) {
    if (!expectedScope || expectedScope.generation !== generation || !this.current(expectedScope, revision)) return;
    if (!(error instanceof ApiFailure) || !['COUPLE_ACCESS_REVOKED', 'COUPLE_NOT_READY'].includes(error.code)) return;
    await this.denyCouple(expectedScope, revision);
  }
  private async denyCouple(scope: OutboxScope, epoch: number) {
    if (!this.sameSession(scope, epoch)) return;
    this.chat.stop();
    const deniedEpoch = ++this.epoch;
    this.persistedBootstrap = null;
    this.blockedCouples.add(`${scope.accountId}:${scope.coupleId}`);
    this.deps.clearNotes(); this.deps.clearBootstrap(scope.generation);
    this.publish({ pendingMessages: [], pendingNotes: [], ready: false, scope: '' });
    try {
      await this.exclusive(async () => {
        if (!this.sameSession(scope, deniedEpoch)) return;
        const store = await this.deps.storage();
        if (!this.sameSession(scope, deniedEpoch)) return;
        try { await store.purgeCouple(scope.accountId, scope.coupleId); }
        finally { await this.chat.purgeFiles({ accountId: scope.accountId, coupleId: scope.coupleId }); }
        if (!this.sameSession(scope, deniedEpoch)) return;
        await store.clearBootstrap(scope.accountId);
      });
      if (this.sameSession(scope, deniedEpoch)) this.publish({ failure: impossible });
    } catch { if (this.sameSession(scope, deniedEpoch)) this.publish({ failure: accessSuspended }); }
  }
  /** Invalidates in-flight callbacks before waiting for any native storage write. */
  async purgeAccount(accountId: string, beforePurge?: () => Promise<void>) {
    this.paused = true; this.chat.stop(); this.epoch++;
    this.persistedBootstrap = null;
    clearTimeout(this.timer); this.timer = undefined;
    this.publish({ pendingMessages: [], pendingNotes: [], ready: false, scope: '' }); this.deps.clearNotes();
    await beforePurge?.();
    await this.exclusive(async () => {
      try { await (await this.deps.storage()).purgeAccount(accountId); }
      finally { await this.chat.purgeFiles({ accountId }); }
    });
  }
  resume() { this.paused = false; this.chat.resume(); void this.scopeChanged(); }
  async reconcileCards(cards: readonly NoteCard[], scope: OutboxScope) {
    const epoch = this.epoch;
    await this.exclusive(async () => {
      if (!this.current(scope, epoch)) return;
      const store = await this.deps.storage();
      const queued = await store.list(scope.accountId, scope.coupleId);
      for (const card of cards) {
        if (!this.current(scope, epoch)) return;
        if (card.ownership === 'AUTHOR' && queued.some((entry) => entry.operationId === card.operationId)) await store.acknowledge(card.operationId);
      }
      await this.reload();
    });
  }
  private wake() {
    this.chat.wake();
    if (this.draining || this.timer || !this.online || !this.foreground || !this.recoveryReady() || this.suspendedGeneration === this.scope()?.generation) return;
    const delay = Math.max(0, this.nextAttempt - this.now());
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.now() < this.nextAttempt) this.wake();
      else void this.drain();
    }, Math.min(delay, 2_147_483_647));
  }
  private async drain() {
    if (this.draining || !this.online || !this.foreground || !this.recoveryReady()) return;
    this.draining = true;
    let retry = false;
    let retryNotBefore = 0;
    let scope = this.scope();
    const epoch = this.epoch;
    try {
      if (!scope) return;
      const store = await this.deps.storage();
      let entries = await store.list(scope.accountId, scope.coupleId);
      if (!entries.some((entry) => entry.kind === 'CREATE_NOTE' && (entry.state === 'PENDING' || entry.state === 'SENDING'))) return;
      // Refresh (if needed), then obtain current membership before any replay.
      const bootstrap = await this.deps.session.request<Bootstrap>('/me/bootstrap');
      this.assert(scope, epoch);
      await this.acceptBootstrap(bootstrap, scope.generation);
      if (!this.current(scope, epoch) || !this.recoveryReady(scope, epoch)) return;
      scope = this.scope()!;
      entries = await store.list(scope.accountId, scope.coupleId);
      for (const entry of entries) {
        if (entry.kind !== 'CREATE_NOTE' || !entry.content || !['PENDING', 'SENDING'].includes(entry.state)) continue;
        this.assert(scope, epoch);
        if (!this.recoveryReady(scope, epoch)) break;
        if (!this.online || !this.foreground) { retry = true; break; }
        await this.exclusive(async () => { this.assert(scope!, epoch); await store.markSending(entry.operationId); await this.reload(); });
        if (!this.recoveryReady(scope, epoch)) break;
        try {
          const response = await this.deps.session.request(`/couples/${encodeURIComponent(scope.coupleId)}/notes`, { method: 'POST', key: entry.operationId, body: { content: entry.content } });
          this.assert(scope, epoch);
          const parsed = authorNoteResponseSchema.safeParse(response);
          if (!parsed.success || parsed.data.coupleId !== scope.coupleId || parsed.data.note.operationId !== entry.operationId) throw new ApiFailure('INVALID_RESPONSE');
          const confirmedScope = scope;
          await this.exclusive(async () => {
            this.assert(confirmedScope, epoch);
            // Publish canonical card first; its operationId hides a concurrent
            // optimistic row, even if a list response arrived before this ack.
            await this.deps.confirmed(parsed.data, confirmedScope, () => this.current(confirmedScope, epoch));
            this.assert(confirmedScope, epoch);
            await store.acknowledge(entry.operationId);
            await this.reload();
          });
          this.failures = 0;
        } catch (error) {
          if (!this.current(scope, epoch)) break;
          if (error instanceof ApiFailure && ['SESSION_EXPIRED', 'SESSION_REVOKED', 'REFRESH_ALREADY_ROTATED', 'STALE_SESSION'].includes(error.code)) {
            this.suspendedGeneration = scope.generation; break;
          }
          if (error instanceof ApiFailure && ['COUPLE_ACCESS_REVOKED', 'COUPLE_NOT_READY'].includes(error.code)) {
            await this.denyCouple(scope, epoch);
            break;
          }
          if (error instanceof ApiFailure && error.status >= 400 && error.status < 500 && !isTemporaryFailure(error)) {
            await this.exclusive(async () => { this.assert(scope!, epoch); await store.markFailed(entry.operationId, error.code); await this.reload(); });
            this.publish({ failure: impossible });
            continue;
          }
          retryNotBefore = serverRetryDeadline(error, this.now());
          await this.exclusive(async () => { this.assert(scope!, epoch); await store.markPending(entry.operationId, error instanceof ApiFailure ? error.code : 'REQUEST_FAILED'); await this.reload(); });
          retry = true;
          break;
        }
      }
    } catch (error) {
      retryNotBefore = Math.max(retryNotBefore, serverRetryDeadline(error, this.now()));
      if (scope && this.current(scope, epoch) && error instanceof ApiFailure && ['COUPLE_ACCESS_REVOKED', 'COUPLE_NOT_READY'].includes(error.code)) {
        await this.denyCouple(scope, epoch);
      } else if (scope && this.current(scope, epoch) && error instanceof ApiFailure && error.status >= 400 && error.status < 500 && !isTemporaryFailure(error)) {
        this.suspendedGeneration = scope.generation;
        // A generic preflight refusal is not evidence that a specific note was
        // rejected or the couple ended. Keep its encrypted entry until verified.
        if (!['SESSION_EXPIRED', 'SESSION_REVOKED', 'REFRESH_ALREADY_ROTATED'].includes(error.code)) this.publish({ failure: accessSuspended });
      } else {
        if (scope && error instanceof ApiFailure && ['SESSION_EXPIRED', 'SESSION_REVOKED', 'REFRESH_ALREADY_ROTATED'].includes(error.code)) this.suspendedGeneration = scope.generation;
        retry = !!scope && this.current(scope, epoch) && !(error instanceof ApiFailure && ['STALE_SESSION', 'SESSION_EXPIRED', 'SESSION_REVOKED', 'REFRESH_ALREADY_ROTATED'].includes(error.code));
      }
    } finally {
      this.draining = false;
      this.nextAttempt = Math.max(retryNotBefore, this.now() + (retry ? Math.min(60_000, 5_000 * 2 ** Math.min(this.failures++, 4)) : 1_000));
      if (retry) this.wake();
      // A deposit made while a batch was draining must also get its turn.
      else if (this.state.pendingNotes.length && this.current(scope!, epoch)) this.wake();
    }
  }
}
