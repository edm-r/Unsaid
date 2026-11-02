import { authorNoteResponseSchema, noteContentSchema, noteExcerpt, type Bootstrap, type NoteCard } from '@unsaid/contracts';
import { ApiFailure, isTemporaryFailure } from '@/api/client';
import type { SessionStore } from '@/auth/session-store';
import type { OutboxStorage } from './storage';
import type { PendingNote } from './types';

export type OutboxScope = { accountId: string; coupleId: string; generation: number };
type Snapshot = { pendingNotes: readonly PendingNote[]; ready: boolean; online: boolean; failure: string | null; scope: string };
const scopeKey = (scope: OutboxScope | null) => scope ? `${scope.generation}:${scope.accountId}:${scope.coupleId}` : '';
const impossible = 'Certains envois ne sont plus possibles. Les éléments concernés ont été supprimés de cet appareil.';
const accessSuspended = 'Les envois sont suspendus. L’accès à votre espace doit être vérifié.';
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
  uuid: () => string;
  now?: () => number;
};

/** One foreground coordinator. SQLite owns durability; this snapshot only presents it. */
export class OutboxCoordinator {
  private state: Snapshot = { pendingNotes: [], ready: false, online: false, failure: null, scope: '' };
  private listeners = new Set<() => void>();
  private serial: Promise<unknown> = Promise.resolve();
  private draining = false;
  private foreground = false;
  private online = false;
  private paused = false;
  private blockedCouples = new Set<string>();
  private suspendedGeneration: number | null = null;
  private persistedBootstrap: string | null = null;
  private epoch = 0;
  private failures = 0;
  private nextAttempt = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private now: () => number;
  constructor(private deps: Dependencies) { this.now = deps.now ?? Date.now; }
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
      && !this.blockedCouples.has(`${data.self.id}:${data.couple.id}`)
      ? { accountId: data.self.id, coupleId: data.couple.id, generation: session.generation } : null;
  }
  private current(scope: OutboxScope, epoch = this.epoch) { return epoch === this.epoch && scopeKey(this.scope()) === scopeKey(scope); }
  private sameSession(scope: OutboxScope, epoch: number) {
    const session = this.deps.session.snapshot();
    return epoch === this.epoch && session.status === 'signedIn' && session.generation === scope.generation && session.accountId === scope.accountId;
  }
  private assert(scope: OutboxScope, epoch: number) { if (!this.current(scope, epoch)) throw new ApiFailure('STALE_SESSION'); }
  private async reload() {
    const scope = this.scope(); const epoch = this.epoch;
    if (!scope) { this.publish({ pendingNotes: [], scope: '', ready: false }); return; }
    const store = await this.deps.storage();
    const entries = await store.list(scope.accountId, scope.coupleId);
    if (!this.current(scope, epoch)) return;
    this.publish({ ready: true, scope: scopeKey(scope), pendingNotes: entries.filter((entry) => entry.content !== null && (entry.state === 'PENDING' || entry.state === 'SENDING')).map((entry) => ({
      operationId: entry.operationId, coupleId: entry.coupleId, content: entry.content!, excerpt: noteExcerpt(entry.content!), createdAt: entry.createdAt, state: entry.state as 'PENDING' | 'SENDING',
    })) });
  }
  async scopeChanged() {
    if (this.state.scope !== scopeKey(this.scope())) {
      this.epoch++;
      this.publish({ pendingNotes: [], ready: false, scope: scopeKey(this.scope()), ...(this.deps.session.snapshot().status !== 'signedIn' ? { failure: null } : {}) });
    }
    try { await this.exclusive(() => this.reload()); }
    catch { this.publish({ ready: false }); }
    this.wake();
  }
  setEnvironment(online: boolean, foreground: boolean) {
    this.online = online; this.foreground = foreground;
    this.publish({ online });
    if (!foreground || !online) { clearTimeout(this.timer); this.timer = undefined; }
    else this.wake();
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
        this.publish({ ready: true, scope: scopeKey(scope), pendingNotes });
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
      const previous = this.deps.getBootstrap(generation);
      if (previous && previous.self.id === next.self.id && previous.version > next.version) return previous;
      const coupleId = next.gate === 'READY' && next.couple?.status === 'ACTIVE' ? next.couple.id : null;
      // Polling still authenticates against the server on every request. Only
      // identical encrypted persistence work is skipped; clock ticks are not a
      // business-state change. Include the session generation and account data.
      const persistenceKey = JSON.stringify([generation, { ...next, serverNow: undefined }]);
      const alreadyPersisted = this.persistedBootstrap === persistenceKey;
      if (previous?.couple?.id && previous.couple.id !== coupleId) { this.epoch++; this.deps.clearNotes(); }
      try {
        if (!alreadyPersisted) {
          this.persistedBootstrap = null;
          const store = await this.deps.storage();
          if (!active()) throw new ApiFailure('STALE_SESSION');
          if (!coupleId || (previous?.couple?.id && previous.couple.id !== coupleId)) {
            // Native storage first records an invalidation in SecureStore. Even
            // a full/broken SQLite disk must not restore the revoked READY cache.
            await store.clearBootstrap(next.self.id);
            if (!active()) throw new ApiFailure('STALE_SESSION');
          }
          const entries = await store.list(next.self.id);
          const obsolete = [...new Set(entries.filter((entry) => entry.coupleId !== coupleId).map((entry) => entry.coupleId))];
          for (const id of obsolete) {
            if (!active()) throw new ApiFailure('STALE_SESSION');
            await store.purgeCouple(next.self.id, id);
          }
          if (!active()) throw new ApiFailure('STALE_SESSION');
          if (obsolete.length) this.publish({ failure: impossible });
          if (coupleId) await store.saveBootstrap(next);
          else await store.clearBootstrap(next.self.id);
          if (!active()) throw new ApiFailure('STALE_SESSION');
          this.persistedBootstrap = persistenceKey;
        }
      } catch (error) {
        if (error instanceof ApiFailure && error.code === 'STALE_SESSION') throw error;
        // Failed encrypted persistence must not overwrite the newly known access
        // state with stale READY data, nor make an online account unusable.
        this.publish({ ready: false });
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
    return entries.filter((entry) => entry.state === 'PENDING' || entry.state === 'SENDING').length;
  }
  /** Covers normal polling too, including when there is no queued operation. */
  async handleBootstrapFailure(error: unknown, generation: number, expectedScope: OutboxScope | null, revision: number) {
    if (!expectedScope || expectedScope.generation !== generation || !this.current(expectedScope, revision)) return;
    if (!(error instanceof ApiFailure) || !['COUPLE_ACCESS_REVOKED', 'COUPLE_NOT_READY'].includes(error.code)) return;
    await this.denyCouple(expectedScope, revision);
  }
  private async denyCouple(scope: OutboxScope, epoch: number) {
    if (!this.sameSession(scope, epoch)) return;
    const deniedEpoch = ++this.epoch;
    this.persistedBootstrap = null;
    this.blockedCouples.add(`${scope.accountId}:${scope.coupleId}`);
    this.deps.clearNotes(); this.deps.clearBootstrap(scope.generation);
    this.publish({ pendingNotes: [], ready: false, scope: '' });
    try {
      await this.exclusive(async () => {
        if (!this.sameSession(scope, deniedEpoch)) return;
        const store = await this.deps.storage();
        if (!this.sameSession(scope, deniedEpoch)) return;
        await store.purgeCouple(scope.accountId, scope.coupleId);
        if (!this.sameSession(scope, deniedEpoch)) return;
        await store.clearBootstrap(scope.accountId);
      });
      if (this.sameSession(scope, deniedEpoch)) this.publish({ failure: impossible });
    } catch { if (this.sameSession(scope, deniedEpoch)) this.publish({ failure: accessSuspended }); }
  }
  /** Invalidates in-flight callbacks before waiting for any native storage write. */
  async purgeAccount(accountId: string) {
    this.paused = true; this.epoch++;
    this.persistedBootstrap = null;
    clearTimeout(this.timer); this.timer = undefined;
    this.publish({ pendingNotes: [], ready: false, scope: '' }); this.deps.clearNotes();
    await this.exclusive(async () => { await (await this.deps.storage()).purgeAccount(accountId); });
  }
  resume() { this.paused = false; void this.scopeChanged(); }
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
    if (this.draining || this.timer || !this.online || !this.foreground || !this.scope() || this.suspendedGeneration === this.scope()?.generation) return;
    const delay = Math.max(0, this.nextAttempt - this.now());
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.now() < this.nextAttempt) this.wake();
      else void this.drain();
    }, Math.min(delay, 2_147_483_647));
  }
  private async drain() {
    if (this.draining || !this.online || !this.foreground) return;
    this.draining = true;
    let retry = false;
    let retryNotBefore = 0;
    let scope = this.scope();
    const epoch = this.epoch;
    try {
      if (!scope) return;
      const store = await this.deps.storage();
      let entries = await store.list(scope.accountId, scope.coupleId);
      if (!entries.some((entry) => entry.state === 'PENDING' || entry.state === 'SENDING')) return;
      // Refresh (if needed), then obtain current membership before any replay.
      const bootstrap = await this.deps.session.request<Bootstrap>('/me/bootstrap');
      this.assert(scope, epoch);
      await this.acceptBootstrap(bootstrap, scope.generation);
      if (!this.current(scope, epoch)) return;
      scope = this.scope()!;
      entries = await store.list(scope.accountId, scope.coupleId);
      for (const entry of entries) {
        if (!entry.content || !['PENDING', 'SENDING'].includes(entry.state)) continue;
        this.assert(scope, epoch);
        if (!this.online || !this.foreground) { retry = true; break; }
        await this.exclusive(async () => { this.assert(scope!, epoch); await store.markSending(entry.operationId); await this.reload(); });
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
