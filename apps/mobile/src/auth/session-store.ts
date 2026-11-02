import type { RefreshResponse } from '@unsaid/contracts';
import { ApiFailure, type RequestOptions, type Transport } from '../api/client';

export interface SecretStorage { get(): Promise<string | null>; set(value: string): Promise<void>; remove(): Promise<void> }
type Vault = { refreshToken: string; refreshKey?: string };
export type SessionSnapshot = { status: 'loading' | 'signedOut' | 'signedIn' | 'recovery'; generation: number; error?: ApiFailure };
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;

/** Session access is kept in memory; only the refresh and its pending operation enter SecureStore. */
export class SessionStore {
  private current: SessionSnapshot = { status: 'loading', generation: 0 };
  private listeners = new Set<() => void>();
  private vault: Vault | null = null;
  private access: { token: string; expiresAt: number } | null = null;
  private refreshing: Promise<void> | null = null;
  private storageQueue: Promise<unknown> = Promise.resolve();

  constructor(private transport: Transport, private storage: SecretStorage, private uuid: () => string, private now = Date.now) {}
  snapshot = () => this.current;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(update: Partial<SessionSnapshot>) {
    this.current = { ...this.current, error: undefined, ...update };
    this.listeners.forEach((listener) => listener());
  }
  private async stored(operation: () => Promise<unknown>) {
    const pending = this.storageQueue.then(operation, operation);
    this.storageQueue = pending.catch(() => undefined);
    try { await pending; } catch { throw new ApiFailure('SECURE_STORAGE_UNAVAILABLE'); }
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
      if (!saved || !tokenPattern.test(saved.refreshToken)) throw new ApiFailure('SECURE_STORAGE_UNAVAILABLE');
      this.vault = saved;
      await this.refresh();
    } catch (error) {
      if (this.current.generation !== generation || this.current.status === 'signedOut') return;
      this.publish({ status: 'recovery', error: error instanceof ApiFailure ? error : new ApiFailure('SECURE_STORAGE_UNAVAILABLE') });
    }
  }
  async accept(tokens: RefreshResponse, generation = this.current.generation) {
    this.assertCurrent(generation);
    this.validateTokens(tokens);
    await this.stored(() => this.storage.set(JSON.stringify({ refreshToken: tokens.refreshToken })));
    this.assertCurrent(generation);
    this.vault = { refreshToken: tokens.refreshToken };
    this.access = { token: tokens.accessToken, expiresAt: this.now() + Math.max(0, Date.parse(tokens.accessExpiresAt) - Date.parse(tokens.serverNow)) };
    this.publish({ status: 'signedIn' });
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
      await this.stored(() => this.storage.set(JSON.stringify(pending)));
      this.assertCurrent(generation);
      this.vault = pending;
      try {
        const result = await this.transport<RefreshResponse>('/auth/session/refresh', { method: 'POST', body: { refreshToken: pending.refreshToken }, key: pending.refreshKey });
        this.assertCurrent(generation);
        await this.accept(result);
      } catch (error) {
        this.assertCurrent(generation);
        if (error instanceof ApiFailure && ['SESSION_EXPIRED', 'SESSION_REVOKED'].includes(error.code)) await this.forget();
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
          if (retryError instanceof ApiFailure && ['SESSION_EXPIRED', 'SESSION_REVOKED'].includes(retryError.code)) await this.forget();
          throw retryError;
        }
      }
      if (error instanceof ApiFailure && error.code === 'SESSION_REVOKED') await this.forget();
      throw error;
    }
  }
  async logout() {
    const generation = this.current.generation;
    if (this.vault) await this.transport('/auth/session/revoke', { method: 'POST', body: { refreshToken: this.vault.refreshToken }, key: this.uuid() });
    // A second logout may already have finished and a newer session may exist.
    // Refresh rotation within this generation still belongs to the revoked family.
    if (this.current.generation !== generation) return;
    await this.forget();
  }
  async forget() {
    this.publish({ status: 'loading', generation: this.current.generation + 1 });
    this.access = null;
    this.vault = null;
    try {
      await this.stored(() => this.storage.remove());
      this.publish({ status: 'signedOut' });
    } catch (error) {
      this.publish({ status: 'recovery', error: error as ApiFailure });
      throw error;
    }
  }
}
