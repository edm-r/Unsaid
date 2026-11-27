export type ProtectionScope = { accountId: string | null; generation: number; unresolved?: boolean };
export type PrivacySnapshot = { scope: string; epoch: number; cycle: number; active: boolean; open: boolean; requiresAuthentication: boolean };
export type AuthenticationReceipt = Pick<PrivacySnapshot, 'scope' | 'epoch' | 'cycle'> & { promptId: string };
export type AuthenticationResult = { status: 'success'; receipt: AuthenticationReceipt } | { status: 'cancelled' | 'unavailable' | 'failure' };
export type ProtectionError = 'storage' | 'unavailable' | 'cancelled' | 'verification' | 'native';
export type ProtectionSnapshot = {
  scope: string | null; resetVersion: number; policy: 'unknown' | 'disabled' | 'enabled';
  access: 'closed' | 'open'; busy: boolean; error: ProtectionError | null;
  reason: 'initializing' | 'lock' | 'prompt' | 'storage' | null;
};
export interface ProtectionStorage { read(accountId: string): Promise<boolean>; write(accountId: string, enabled: boolean): Promise<void> }
export interface PrivacyBridge {
  configure(scope: string): Promise<PrivacySnapshot>;
  setPolicy(scope: string, enabled: boolean): Promise<void>;
  seal(scope: string, authenticationRequired: boolean): Promise<PrivacySnapshot>;
  snapshot(): Promise<PrivacySnapshot>;
  acknowledgeSafeFrame(scope: string, epoch: number): Promise<boolean>;
  reveal(scope: string, epoch: number, receipt?: AuthenticationReceipt): Promise<boolean>;
  subscribe(listener: (snapshot: PrivacySnapshot) => void): () => void;
  authenticate(scope: string): Promise<AuthenticationResult>;
  cancel(): Promise<void>;
}

/** Presentation protection is deliberately independent of session/outbox generations. */
export class ProtectionController {
  private value: ProtectionSnapshot = { scope: null, resetVersion: 0, policy: 'unknown', access: 'closed', busy: false, error: null, reason: 'initializing' };
  private listeners = new Set<() => void>();
  private lockListeners = new Set<() => void>();
  private account: string | null = null;
  private unresolved = false;
  private revision = 0;
  private attempt = 0;
  private native: PrivacySnapshot | null = null;
  private nativeEvents = 0;
  private autoCycle = -1;
  private disposed = false;
  private stop: () => void;
  private activeWaiters = new Set<() => void>();

  constructor(private storage: ProtectionStorage, private bridge: PrivacyBridge, private safeFrame: () => Promise<void>) {
    this.stop = bridge.subscribe(value => {
      ++this.nativeEvents;
      const revision = this.revision;
      void this.onNative(value).catch(() => {
        if (this.current(revision) && this.value.scope === value.scope) this.publish({ access: 'closed', busy: false, error: 'native', reason: 'lock' });
      });
    });
  }
  snapshot = () => this.value;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  subscribeLocked = (listener: () => void) => { this.lockListeners.add(listener); return () => { this.lockListeners.delete(listener); }; };
  canInteract = () => this.value.access === 'open' && this.native?.active === true && !this.value.busy;
  private publish(next: Partial<ProtectionSnapshot>) {
    const wasOpen = this.value.access === 'open';
    this.value = { ...this.value, ...next };
    if (wasOpen && this.value.access === 'closed') for (const listener of this.lockListeners) listener();
    for (const listener of this.listeners) listener();
  }
  private current(revision: number, attempt?: number) { return !this.disposed && this.revision === revision && (attempt === undefined || this.attempt === attempt); }
  private currentNative() { return this.native; }
  private acceptNative(value: PrivacySnapshot) {
    if (value.scope !== this.value.scope || (this.native && value.epoch < this.native.epoch)) return false;
    if (this.native?.open && value.epoch === this.native.epoch && !value.open) return false;
    this.native = value;
    if (!value.open) this.publish({ access: 'closed', reason: this.value.busy ? 'prompt' : 'lock' });
    if (value.active) for (const waiter of this.activeWaiters) waiter();
    return true;
  }
  private async onNative(value: PrivacySnapshot) {
    if (!this.acceptNative(value) || !value.active || this.value.busy || this.value.policy === 'unknown') return;
    if (this.value.policy === 'disabled' || !value.requiresAuthentication) await this.open(this.revision);
    else if (this.autoCycle !== value.cycle) {
      this.autoCycle = value.cycle;
      await this.unlock();
    }
  }
  async setScope(scope: ProtectionScope, force = false) {
    const token = `${scope.unresolved ? 'unverified' : scope.accountId ?? 'public'}:${scope.generation}`;
    if (!force && token === this.value.scope && this.value.policy !== 'unknown') return;
    const revision = ++this.revision; ++this.attempt; this.wakeWaiters();
    this.account = scope.accountId; this.unresolved = scope.unresolved ?? false; this.native = null; this.autoCycle = -1;
    this.publish({ scope: token, resetVersion: this.value.resetVersion + 1, access: 'closed', policy: 'unknown', busy: false, error: null, reason: 'initializing' });
    void this.bridge.cancel().catch(() => undefined);
    try {
      const native = await this.bridge.configure(token);
      if (!this.current(revision)) return;
      this.acceptNative(native);
      if (scope.unresolved) return;
      const enabled = scope.accountId ? await this.storage.read(scope.accountId) : false;
      if (!this.current(revision)) return;
      await this.bridge.setPolicy(token, enabled);
      if (!this.current(revision)) return;
      this.publish({ policy: enabled ? 'enabled' : 'disabled', reason: enabled ? 'lock' : null });
      if (enabled) {
        const latest = this.currentNative();
        if (latest?.active) { this.autoCycle = latest.cycle; await this.unlock(); }
      } else await this.open(revision);
    } catch {
      if (this.current(revision)) this.publish({ access: 'closed', policy: 'unknown', busy: false, error: 'storage', reason: 'storage' });
    }
  }
  private wakeWaiters() { for (const waiter of this.activeWaiters) waiter(); }
  private async waitActive(revision: number, attempt?: number) {
    while (this.current(revision, attempt) && !this.native?.active) await new Promise<void>(resolve => {
      const wake = () => { this.activeWaiters.delete(wake); resolve(); };
      this.activeWaiters.add(wake);
    });
  }
  private matchesCycle(native: PrivacySnapshot, expected?: Pick<PrivacySnapshot, 'scope' | 'epoch' | 'cycle'>) {
    return !expected || (native.scope === expected.scope && native.epoch === expected.epoch && native.cycle === expected.cycle);
  }
  private async readSnapshot(revision: number, attempt: number) {
    while (this.current(revision, attempt)) {
      const events = this.nativeEvents;
      const native = await this.bridge.snapshot();
      if (!this.current(revision, attempt)) return null;
      // Do not let an older async response overwrite a focus event already received.
      if (events !== this.nativeEvents) continue;
      return this.acceptNative(native) ? native : null;
    }
    return null;
  }
  private async activeSnapshot(revision: number, attempt: number, authorization?: AuthenticationReceipt) {
    while (this.current(revision, attempt)) {
      // A prompt's success callback may beat the window-focus event to JS.
      const native = await this.readSnapshot(revision, attempt);
      if (!native || !this.matchesCycle(native, authorization)) return null;
      if (native.active) return native;
      await this.waitActive(revision, attempt);
    }
    return null;
  }
  private async focusWasLost(revision: number, attempt: number, expected: PrivacySnapshot) {
    const native = await this.readSnapshot(revision, attempt);
    return native !== null && this.matchesCycle(native, expected) && !native.active;
  }
  private async open(revision: number, attempt = this.attempt, authorization?: AuthenticationReceipt) {
    while (this.current(revision, attempt)) {
      await this.waitActive(revision, attempt);
      if (!this.current(revision, attempt)) return false;
      await this.safeFrame();
      if (!this.current(revision, attempt)) return false;
      const native = await this.readSnapshot(revision, attempt);
      if (!native || !this.matchesCycle(native, authorization)) return false;
      if (!native.active) continue;
      if (!await this.bridge.acknowledgeSafeFrame(native.scope, native.epoch)) {
        if (await this.focusWasLost(revision, attempt, native)) continue;
        return false;
      }
      if (!this.current(revision, attempt)) return false;
      const opened = await this.bridge.reveal(native.scope, native.epoch, authorization);
      if (!opened) {
        // Native reveal refuses an unfocused window before consuming its receipt.
        if (await this.focusWasLost(revision, attempt, native)) continue;
        return false;
      }
      if (!this.current(revision, attempt) || this.native?.epoch !== native.epoch || !this.native.active) return false;
      this.native = { ...native, open: true, requiresAuthentication: false }; this.publish({ access: 'open', reason: null, error: null });
      return true;
    }
    return false;
  }
  private async verify(purpose: 'enable' | 'disable' | 'unlock') {
    if (this.value.busy || this.value.policy === 'unknown' || !this.account || !this.native?.active ||
      (purpose !== 'enable' && this.value.policy !== 'enabled') || (purpose === 'enable' && this.value.policy !== 'disabled')) return false;
    const revision = this.revision, attempt = ++this.attempt, account = this.account;
    this.publish({ access: 'closed', busy: true, error: null, reason: 'prompt' });
    try {
      const sealed = await this.bridge.seal(this.value.scope!, purpose === 'unlock');
      if (!this.current(revision, attempt)) return false;
      this.acceptNative(sealed);
      this.autoCycle = sealed.cycle;
      await this.safeFrame();
      if (!this.current(revision, attempt)) return false;
      const result = await this.bridge.authenticate(this.value.scope!);
      if (!this.current(revision, attempt)) return false;
      const authorization = result.status === 'success' ? result.receipt : undefined;
      const ready = await this.activeSnapshot(revision, attempt, authorization);
      if (!this.current(revision, attempt)) return false;
      if (!ready) { this.publish({ busy: false, error: 'native', reason: 'lock' }); return false; }
      this.autoCycle = ready.cycle;
      if (result.status !== 'success') {
        const error = result.status === 'failure' ? 'verification' : result.status;
        this.publish({ busy: false, error, reason: 'lock' });
        if (purpose === 'enable') { await this.open(revision, attempt); if (this.current(revision, attempt)) this.publish({ error }); }
        return false;
      }
      if (purpose !== 'unlock') {
        try { await this.storage.write(account, purpose === 'enable'); }
        catch {
          // An ambiguous write is not proof of either durable preference. Re-read explicitly.
          if (this.current(revision, attempt)) this.publish({ busy: false, policy: 'unknown', error: 'storage', reason: 'storage' });
          return false;
        }
        if (!this.current(revision, attempt)) return false;
        await this.bridge.setPolicy(this.value.scope!, purpose === 'enable');
        if (!this.current(revision, attempt)) return false;
        this.publish({ policy: purpose === 'enable' ? 'enabled' : 'disabled' });
      }
      const opened = authorization ? await this.open(revision, attempt, authorization) : false;
      if (this.current(revision, attempt)) this.publish({ busy: false, ...(opened ? {} : { error: 'native' as const, reason: 'lock' as const }) });
      return opened;
    } catch {
      if (this.current(revision, attempt)) this.publish({ busy: false, error: 'native', reason: 'lock' });
      return false;
    }
  }
  enable = () => this.verify('enable');
  disable = () => this.verify('disable');
  unlock = () => this.verify('unlock');
  lockNow = async () => {
    if (this.value.policy !== 'enabled' || !this.value.scope) return;
    const revision = this.revision; ++this.attempt; this.wakeWaiters();
    this.publish({ access: 'closed', busy: true, error: null, reason: 'lock' });
    void this.bridge.cancel().catch(() => undefined);
    try { const sealed = await this.bridge.seal(this.value.scope, true); if (this.current(revision)) { this.acceptNative(sealed); this.autoCycle = sealed.cycle; this.publish({ busy: false, reason: 'lock' }); } }
    catch { if (this.current(revision)) this.publish({ busy: false, error: 'native' }); }
  };
  retry = () => this.setScope({ accountId: this.account, generation: Number(this.value.scope?.split(':').at(-1) ?? 0), unresolved: this.unresolved }, true);
  dispose() {
    this.disposed = true; ++this.revision; ++this.attempt; this.wakeWaiters(); this.stop();
    if (this.value.scope) void this.bridge.seal(this.value.scope, true).catch(() => undefined);
    void this.bridge.cancel().catch(() => undefined);
    this.listeners.clear(); this.lockListeners.clear();
  }
}
