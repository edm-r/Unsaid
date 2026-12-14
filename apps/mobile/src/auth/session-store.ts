import type { RefreshResponse } from '@unsaid/contracts';
import { ApiFailure, isTemporaryFailure, type RequestOptions, type Transport } from '../api/client';

export interface SecretStorage { get(): Promise<string | null>; set(value: string): Promise<void>; remove(): Promise<void> }
type Vault = { refreshToken: string; refreshKey?: string; accountId?: string };
export type SessionSnapshot = { status: 'loading' | 'signedOut' | 'signedIn' | 'recovery'; generation: number; accountId?: string; error?: ApiFailure };
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const accountPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Session access is kept in memory; only the refresh and its pending operation enter SecureStore. */
export class SessionStore {
  private current: SessionSnapshot = { status: 'loading', generation: 0 };
  private listeners = new Set<() => void>();
  private vault: Vault | null = null;
  private access: { token: string; expiresAt: number } | null = null;
  private refreshing: Promise<void> | null = null;
  private storageQueue: Promise<unknown> = Promise.resolve();

  constructor(private transport: Transport, private storage: SecretStorage, private uuid: () => string, private now = Date.now,
    private invalidateOffline: (accountId: string) => Promise<void> = async () => undefined) {}
  snapshot = () => this.current;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(update: Partial<SessionSnapshot>) {
    this.current = { ...this.current, error: undefined, ...update };
    this.listeners.forEach((listener) => listener());
  }
  private async stored(operation: () => Promise<unknown>) {
    const pending = this.storageQueue.then(operation, operation);
    this.storageQueue = pending.catch(() => undefined);
    try { await pending; } catch (error) { throw error instanceof ApiFailure ? error : new ApiFailure('SECURE_STORAGE_UNAVAILABLE'); }
  }
  private assertCurrent(generation: number) {
    if (this.current.generation !== generation) throw new ApiFailure('STALE_SESSION');
  }
  async restore() {
    const generation = this.current.generation;
    this.publish({ status: 'loading' });
    try {
      const raw = await this.storage.get();
      this.assertCurrent(generation);
      if (!raw) { this.publish({ status: 'signedOut' }); return; }
      let saved: Vault;
      try { saved = JSON.parse(raw); } catch { throw new ApiFailure('SECURE_STORAGE_UNAVAILABLE'); }
      if (!saved || !tokenPattern.test(saved.refreshToken) || (saved.accountId !== undefined && !accountPattern.test(saved.accountId))) throw new ApiFailure('SECURE_STORAGE_UNAVAILABLE');
      this.vault = saved;
      this.publish({ accountId: saved.accountId });
      await this.refresh();
    } catch (error) {
      if (this.current.generation !== generation || this.current.status === 'signedOut') return;
      // A previously verified identity may open its encrypted local space. This
      // grants no server access: request() still refreshes before every write.
      if (isTemporaryFailure(error) && this.vault?.accountId) {
        this.publish({ status: 'signedIn', accountId: this.vault.accountId });
        return;
      }
      this.publish({ status: 'recovery', error: error instanceof ApiFailure ? error : new ApiFailure('SECURE_STORAGE_UNAVAILABLE') });
    }
  }
  async accept(tokens: RefreshResponse, generation = this.current.generation, accountId?: string) {
    this.assertCurrent(generation);
    this.validateTokens(tokens);
    if (accountId !== undefined && !accountPattern.test(accountId)) throw new ApiFailure('INVALID_RESPONSE');
    await this.stored(async () => {
      this.assertCurrent(generation);
      const next: Vault = { refreshToken: tokens.refreshToken, ...(accountId ?? this.vault?.accountId ? { accountId: accountId ?? this.vault?.accountId } : {}) };
      await this.storage.set(JSON.stringify(next));
      this.assertCurrent(generation);
      this.vault = next;
    });
    this.assertCurrent(generation);
    this.access = { token: tokens.accessToken, expiresAt: this.now() + Math.max(0, Date.parse(tokens.accessExpiresAt) - Date.parse(tokens.serverNow)) };
    this.publish({ status: 'signedIn', accountId: this.vault?.accountId });
  }
  /** Only call with identity from an authenticated server response. */
  async identify(accountId: string, generation = this.current.generation) {
    this.assertCurrent(generation);
    if (!accountPattern.test(accountId)) throw new ApiFailure('INVALID_RESPONSE');
    if (this.vault?.accountId === accountId) return;
    await this.stored(async () => {
      this.assertCurrent(generation);
      if (!this.vault || (this.vault.accountId && this.vault.accountId !== accountId)) throw new ApiFailure('STALE_SESSION');
      const next = { ...this.vault, accountId };
      await this.storage.set(JSON.stringify(next));
      this.assertCurrent(generation);
      this.vault = next;
    });
    this.assertCurrent(generation);
    this.publish({ accountId });
  }
  async cancelSignIn() {
    if (this.current.status !== 'signedOut') return;
    this.publish({ generation: this.current.generation + 1 });
    try { await this.stored(() => this.storage.remove()); }
    catch (error) { this.publish({ status: 'recovery', error: error as ApiFailure }); }
  }
  private validateTokens(tokens: RefreshResponse) {
    if (!tokens || !tokenPattern.test(tokens.accessToken) || !tokenPattern.test(tokens.refreshToken)
      || !Number.isFinite(Date.parse(tokens.accessExpiresAt)) || !Number.isFinite(Date.parse(tokens.serverNow))) {
      throw new ApiFailure('INVALID_RESPONSE');
    }
  }
  private refresh(): Promise<void> {
    if (this.refreshing) return this.refreshing;
    const generation = this.current.generation;
    this.refreshing = (async () => {
      if (!this.vault) throw new ApiFailure('SESSION_EXPIRED', 401);
      const pending = { ...this.vault, refreshKey: this.vault.refreshKey ?? this.uuid() };
      await this.stored(async () => {
        this.assertCurrent(generation);
        if (this.vault?.accountId) pending.accountId = this.vault.accountId;
        await this.storage.set(JSON.stringify(pending));
      });
      this.assertCurrent(generation);
      this.vault = pending;
      try {
        const result = await this.transport<RefreshResponse>('/auth/session/refresh', { method: 'POST', body: { refreshToken: pending.refreshToken }, key: pending.refreshKey });
        this.assertCurrent(generation);
        await this.accept(result);
      } catch (error) {
        this.assertCurrent(generation);
        if (error instanceof ApiFailure && ['SESSION_EXPIRED', 'SESSION_REVOKED'].includes(error.code)) await this.forget(true);
        throw error;
      }
    })().finally(() => { this.refreshing = null; });
    return this.refreshing;
  }
  async request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const generation = this.current.generation;
    if (!this.access || this.access.expiresAt <= this.now() + 5_000) await this.refresh();
    this.assertCurrent(generation);
    const sentToken = this.access!.token;
    try {
      const result = await this.transport<T>(path, { ...options, token: sentToken });
      this.assertCurrent(generation);
      return result;
    } catch (error) {
      this.assertCurrent(generation);
      if (error instanceof ApiFailure && error.code === 'SESSION_EXPIRED') {
        if (this.access?.token === sentToken) await this.refresh();
        this.assertCurrent(generation);
        try {
          const result = await this.transport<T>(path, { ...options, token: this.access!.token });
          this.assertCurrent(generation);
          return result;
        } catch (retryError) {
          this.assertCurrent(generation);
          if (retryError instanceof ApiFailure && ['SESSION_EXPIRED', 'SESSION_REVOKED'].includes(retryError.code)) await this.forget(true);
          throw retryError;
        }
      }
      if (error instanceof ApiFailure && error.code === 'SESSION_REVOKED') await this.forget(true);
      throw error;
    }
  }
  /** Short-lived socket/media credential, scoped to the mounted session. */
  async realtimeCredential(generation: number, rejectedToken?: string): Promise<string> {
    this.assertCurrent(generation);
    if (this.current.status !== 'signedIn') throw new ApiFailure('STALE_SESSION');
    if (!this.access || this.access.expiresAt <= this.now() + 5_000 || (rejectedToken !== undefined && this.access.token === rejectedToken)) await this.refresh();
    this.assertCurrent(generation);
    if (this.current.status !== 'signedIn' || !this.access) throw new ApiFailure('STALE_SESSION');
    return this.access.token;
  }
  async logout() {
    const generation = this.current.generation;
    if (this.vault) await this.transport('/auth/session/revoke', { method: 'POST', body: { refreshToken: this.vault.refreshToken }, key: this.uuid() });
    // A second logout may already have finished and a newer session may exist.
    // Refresh rotation within this generation still belongs to the revoked family.
    if (this.current.generation !== generation) return;
    await this.forget();
  }
  async forget(invalidateOffline = false) {
    const accountId = this.vault?.accountId;
    this.publish({ status: 'loading', generation: this.current.generation + 1, accountId: undefined });
    const generation = this.current.generation;
    this.access = null;
    this.vault = null;
    try {
      // Invalidate the encrypted READY cache before removing the vault. If
      // vault deletion fails, an offline restart still cannot reopen revoked
      // access. Always attempt removal even when cache invalidation fails.
      await this.stored(async () => {
        this.assertCurrent(generation);
        if (invalidateOffline && accountId) {
          try { await this.invalidateOffline(accountId); } catch { /* Vault removal is the independent second barrier. */ }
        }
        this.assertCurrent(generation);
        await this.storage.remove();
      });
      if (this.current.generation !== generation) return;
      this.publish({ status: 'signedOut' });
    } catch (error) {
      if (this.current.generation !== generation) return;
      this.publish({ status: 'recovery', error: error as ApiFailure });
      throw error;
    }
  }
}
