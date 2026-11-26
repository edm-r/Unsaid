import { ProtectionController, type PrivacyBridge, type PrivacySnapshot, type AuthenticationResult } from '../src/features/protection/controller';

const accountA = 'a95c044d-d0c0-4286-a7a5-085e6904316b';
const accountB = '4bbf6465-1970-4d52-bb54-0318e4d20eb6';
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(value => { resolve = value; }); return { promise, resolve }; };
const success = (state: PrivacySnapshot): Extract<AuthenticationResult, { status: 'success' }> => ({ status: 'success', receipt: { scope: state.scope, epoch: state.epoch, cycle: state.cycle, promptId: '20447d36-7c63-47fa-ae12-37dbd581a722' } });
const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
function environment(enabled = false) {
  let policyEnabled = true;
  let state: PrivacySnapshot = { scope: '', epoch: 0, cycle: 0, active: true, open: false, requiresAuthentication: true };
  let listener: (value: PrivacySnapshot) => void = () => undefined;
  const changeNative = (changes: Partial<PrivacySnapshot>) => { state = { ...state, ...changes }; };
  const emit = (changes: Partial<PrivacySnapshot>) => { changeNative(changes); listener({ ...state }); };
  const bridge: PrivacyBridge = {
    configure: jest.fn(async scope => (state = { ...state, scope, epoch: state.epoch + 1, cycle: state.cycle + 1, open: false, requiresAuthentication: true })),
    setPolicy: jest.fn(async (_scope, enabled) => { policyEnabled = enabled; state = { ...state, requiresAuthentication: enabled && !state.open }; }),
    seal: jest.fn(async (scope, required) => {
      state = { ...state, scope, open: false, epoch: state.epoch + 1, cycle: state.cycle + Number(required), requiresAuthentication: state.requiresAuthentication || required };
      listener({ ...state }); return { ...state };
    }),
    snapshot: jest.fn(async () => ({ ...state })),
    acknowledgeSafeFrame: jest.fn(async (scope, epoch) => scope === state.scope && epoch === state.epoch && state.active),
    reveal: jest.fn(async (scope, epoch, proof) => { if (scope !== state.scope || epoch !== state.epoch || !state.active || (state.requiresAuthentication && !proof) || (proof && (proof.scope !== scope || proof.epoch !== epoch || proof.cycle !== state.cycle))) return false; state = { ...state, open: true, requiresAuthentication: false }; return true; }),
    subscribe: fn => { listener = fn; return () => { listener = () => undefined; }; },
    authenticate: jest.fn(async () => success(state)), cancel: jest.fn(async () => undefined),
  };
  const storage = { read: jest.fn(async () => enabled), write: jest.fn(async (): Promise<void> => undefined) };
  const frame = jest.fn(async (): Promise<void> => undefined);
  const controller = new ProtectionController(storage, bridge, frame);
  return { controller, bridge, storage, frame, emit, changeNative, state: () => ({ ...state }), background: () => emit({ epoch: state.epoch + 1, cycle: state.cycle + 1, active: false, open: false, requiresAuthentication: policyEnabled }), active: () => emit({ active: true }) };
}
test('default disabled policy opens only after the native safe-frame handshake', async () => {
  const e = environment(); expect(e.controller.canInteract()).toBe(false);
  await e.controller.setScope({ accountId: accountA, generation: 1 });
  expect(e.storage.read).toHaveBeenCalledWith(accountA);
  expect(e.bridge.acknowledgeSafeFrame).toHaveBeenCalled(); expect(e.bridge.reveal).toHaveBeenCalled();
  expect(e.controller.snapshot()).toMatchObject({ policy: 'disabled', access: 'open' });
  expect(e.bridge.authenticate).not.toHaveBeenCalled();
});
test('a signed-in session without a verified account stays sealed until identity resolution', async () => {
  const e = environment();
  await e.controller.setScope({ accountId: null, generation: 1, unresolved: true });
  expect(e.controller.snapshot()).toMatchObject({ scope: 'unverified:1', policy: 'unknown', access: 'closed' });
  expect(e.storage.read).not.toHaveBeenCalled(); expect(e.bridge.reveal).not.toHaveBeenCalled();
  await e.controller.setScope({ accountId: accountA, generation: 1 });
  expect(e.controller.snapshot()).toMatchObject({ scope: `${accountA}:1`, policy: 'disabled', access: 'open' });
});
test('enabled cold start verifies once and does not change its account generation', async () => {
  const e = environment(true); await e.controller.setScope({ accountId: accountA, generation: 8 });
  expect(e.bridge.authenticate).toHaveBeenCalledTimes(1);
  expect(e.controller.snapshot()).toMatchObject({ scope: `${accountA}:8`, policy: 'enabled', access: 'open', busy: false });
});
test('read error stays closed and retry rereads durable policy', async () => {
  const e = environment(); e.storage.read.mockRejectedValueOnce(new Error('private native detail'));
  await e.controller.setScope({ accountId: accountA, generation: 1 });
  expect(e.controller.snapshot()).toMatchObject({ policy: 'unknown', access: 'closed', error: 'storage' });
  expect(e.bridge.reveal).not.toHaveBeenCalled();
  await e.controller.retry(); expect(e.controller.snapshot().access).toBe('open');
});
test('a late preference read cannot publish in another account', async () => {
  const e = environment(); const read = deferred<boolean>(); e.storage.read.mockReturnValueOnce(read.promise);
  const first = e.controller.setScope({ accountId: accountA, generation: 1 }); await settle();
  await e.controller.setScope({ accountId: accountB, generation: 2 }); read.resolve(true); await first;
  expect(e.controller.snapshot()).toMatchObject({ scope: `${accountB}:2`, policy: 'disabled', access: 'open' });
  expect(e.bridge.authenticate).not.toHaveBeenCalled();
});
test.each(['cancelled', 'unavailable', 'failure'] as const)('enable %s preserves default false and returns to the original mounted route', async result => {
  const e = environment(); await e.controller.setScope({ accountId: accountA, generation: 1 });
  jest.mocked(e.bridge.authenticate).mockResolvedValueOnce({ status: result });
  expect(await e.controller.enable()).toBe(false); expect(e.storage.write).not.toHaveBeenCalled();
  expect(e.controller.snapshot()).toMatchObject({ policy: 'disabled', access: 'open', error: result === 'failure' ? 'verification' : result });
});
test('enable writes only after current native success', async () => {
  const e = environment(); const auth = deferred<AuthenticationResult>(); await e.controller.setScope({ accountId: accountA, generation: 1 });
  jest.mocked(e.bridge.authenticate).mockReturnValueOnce(auth.promise);
  const operation = e.controller.enable(); await settle();
  expect(e.controller.snapshot()).toMatchObject({ policy: 'disabled', access: 'closed', busy: true }); expect(e.storage.write).not.toHaveBeenCalled();
  auth.resolve(success(e.state())); expect(await operation).toBe(true); expect(e.storage.write).toHaveBeenCalledWith(accountA, true);
});
test('double activation owns a single native prompt', async () => {
  const e = environment(); await e.controller.setScope({ accountId: accountA, generation: 1 });
  const auth = deferred<AuthenticationResult>(); jest.mocked(e.bridge.authenticate).mockReturnValueOnce(auth.promise);
  const first = e.controller.enable(); await settle(); expect(await e.controller.enable()).toBe(false);
  auth.resolve(success(e.state())); await first; expect(e.bridge.authenticate).toHaveBeenCalledTimes(1);
});
test('an ambiguous preference write stays closed and unknown until reread', async () => {
  const e = environment(); await e.controller.setScope({ accountId: accountA, generation: 1 });
  e.storage.write.mockRejectedValueOnce(new Error('private path'));
  expect(await e.controller.enable()).toBe(false); expect(e.controller.snapshot()).toMatchObject({ policy: 'unknown', access: 'closed', error: 'storage' });
  e.storage.read.mockResolvedValueOnce(true); await e.controller.retry(); expect(e.controller.snapshot()).toMatchObject({ policy: 'enabled', access: 'open' });
});
test('cancelled disable preserves enabled and remains closed', async () => {
  const e = environment(true); await e.controller.setScope({ accountId: accountA, generation: 1 });
  jest.mocked(e.bridge.authenticate).mockResolvedValueOnce({ status: 'cancelled' });
  expect(await e.controller.disable()).toBe(false); expect(e.storage.write).not.toHaveBeenCalled();
  expect(e.controller.snapshot()).toMatchObject({ policy: 'enabled', access: 'closed', error: 'cancelled' });
});
test('disable requires fresh verification and successful durable false', async () => {
  const e = environment(true); await e.controller.setScope({ accountId: accountA, generation: 1 });
  expect(await e.controller.disable()).toBe(true); expect(e.bridge.authenticate).toHaveBeenCalledTimes(2);
  expect(e.storage.write).toHaveBeenCalledWith(accountA, false); expect(e.controller.snapshot().policy).toBe('disabled');
});
test.each(['enable', 'disable'] as const)('%s waits for authoritative focus when its subscription event is late', async purpose => {
  const e = environment(purpose === 'disable'); await e.controller.setScope({ accountId: accountA, generation: 1 });
  const auth = deferred<AuthenticationResult>(); jest.mocked(e.bridge.authenticate).mockClear().mockReturnValueOnce(auth.promise);
  jest.mocked(e.bridge.reveal).mockClear(); jest.mocked(e.bridge.snapshot).mockClear();
  const operation = e.controller[purpose](); await settle();
  // The OS has removed focus, but the corresponding bridge event has not reached JS.
  e.changeNative({ active: false }); const issued = success(e.state()); auth.resolve(issued); await settle();
  expect(e.bridge.snapshot).toHaveBeenCalled(); expect(e.storage.write).not.toHaveBeenCalled();
  expect(e.bridge.reveal).not.toHaveBeenCalled(); expect(e.controller.snapshot()).toMatchObject({ access: 'closed', busy: true });
  e.active(); expect(await operation).toBe(true);
  expect(e.bridge.authenticate).toHaveBeenCalledTimes(1); expect(e.storage.write).toHaveBeenCalledTimes(1);
  expect(e.storage.write).toHaveBeenCalledWith(accountA, purpose === 'enable');
  expect(e.bridge.reveal).toHaveBeenCalledTimes(1);
  expect(e.bridge.reveal).toHaveBeenCalledWith(issued.receipt.scope, issued.receipt.epoch, issued.receipt);
  expect(e.controller.snapshot()).toMatchObject({ policy: purpose === 'enable' ? 'enabled' : 'disabled', access: 'open', busy: false });
});
test.each(['enable', 'disable'] as const)('%s cannot persist a receipt from an older background cycle', async purpose => {
  const e = environment(purpose === 'disable'); await e.controller.setScope({ accountId: accountA, generation: 1 });
  const auth = deferred<AuthenticationResult>(); jest.mocked(e.bridge.authenticate).mockReturnValueOnce(auth.promise);
  jest.mocked(e.bridge.reveal).mockClear();
  const operation = e.controller[purpose](); await settle(); const issued = success(e.state());
  e.background(); e.active(); auth.resolve(issued);
  expect(await operation).toBe(false); expect(e.storage.write).not.toHaveBeenCalled(); expect(e.bridge.reveal).not.toHaveBeenCalled();
  expect(e.controller.snapshot()).toMatchObject({ policy: purpose === 'enable' ? 'disabled' : 'enabled', access: 'closed', busy: false });
});
test.each(['enable', 'disable'] as const)('%s does not let a delayed inactive snapshot overwrite a newer focus event', async purpose => {
  const e = environment(purpose === 'disable'); await e.controller.setScope({ accountId: accountA, generation: 1 });
  const auth = deferred<AuthenticationResult>(); jest.mocked(e.bridge.authenticate).mockReturnValueOnce(auth.promise);
  const operation = e.controller[purpose](); await settle(); e.changeNative({ active: false });
  const inactive = e.state(), read = deferred<PrivacySnapshot>(); jest.mocked(e.bridge.snapshot).mockClear().mockReturnValueOnce(read.promise);
  auth.resolve(success(inactive)); await settle(); expect(e.bridge.snapshot).toHaveBeenCalledTimes(1);
  // Native focus returns after this read, but its event reaches JS before the read's result.
  e.active(); read.resolve(inactive); await settle();
  expect(e.bridge.snapshot).toHaveBeenCalledTimes(3); expect(await operation).toBe(true);
  expect(e.storage.write).toHaveBeenCalledTimes(1); expect(e.storage.write).toHaveBeenCalledWith(accountA, purpose === 'enable');
});
test.each(['enable', 'disable'] as const)('cancelled %s waits for focus without changing its preference', async purpose => {
  const e = environment(purpose === 'disable'); await e.controller.setScope({ accountId: accountA, generation: 1 });
  const auth = deferred<AuthenticationResult>(); jest.mocked(e.bridge.authenticate).mockClear().mockReturnValueOnce(auth.promise);
  const operation = e.controller[purpose](); await settle(); e.changeNative({ active: false }); auth.resolve({ status: 'cancelled' }); await settle();
  expect(e.controller.snapshot()).toMatchObject({ access: 'closed', busy: true }); expect(e.storage.write).not.toHaveBeenCalled();
  e.active(); expect(await operation).toBe(false); expect(e.storage.write).not.toHaveBeenCalled();
  expect(e.bridge.authenticate).toHaveBeenCalledTimes(1);
  expect(e.controller.snapshot()).toMatchObject({ policy: purpose === 'enable' ? 'disabled' : 'enabled', access: purpose === 'enable' ? 'open' : 'closed', busy: false, error: 'cancelled' });
});
test.each(['enable', 'disable'] as const)('%s rejects a receipt invalidated while waiting for focus', async purpose => {
  const e = environment(purpose === 'disable'); await e.controller.setScope({ accountId: accountA, generation: 1 });
  const auth = deferred<AuthenticationResult>(); jest.mocked(e.bridge.authenticate).mockReturnValueOnce(auth.promise);
  jest.mocked(e.bridge.reveal).mockClear();
  const operation = e.controller[purpose](); await settle(); e.changeNative({ active: false }); auth.resolve(success(e.state())); await settle();
  e.background(); e.active(); expect(await operation).toBe(false);
  expect(e.storage.write).not.toHaveBeenCalled(); expect(e.bridge.reveal).not.toHaveBeenCalled();
  expect(e.controller.snapshot()).toMatchObject({ policy: purpose === 'enable' ? 'disabled' : 'enabled', access: 'closed', busy: false });
});
test('a focus loss during the safe frame waits for the same receipt instead of failing', async () => {
  const e = environment(true); await e.controller.setScope({ accountId: accountA, generation: 1 }); await e.controller.lockNow();
  const frame = deferred<void>(); e.frame.mockResolvedValueOnce(undefined).mockReturnValueOnce(frame.promise);
  jest.mocked(e.bridge.authenticate).mockClear(); jest.mocked(e.bridge.reveal).mockClear();
  const operation = e.controller.unlock(); await settle();
  e.changeNative({ active: false }); frame.resolve(); await settle();
  expect(e.controller.snapshot()).toMatchObject({ access: 'closed', busy: true }); expect(e.bridge.reveal).not.toHaveBeenCalled();
  e.active(); expect(await operation).toBe(true);
  expect(e.bridge.authenticate).toHaveBeenCalledTimes(1); expect(e.bridge.reveal).toHaveBeenCalledTimes(1);
});
test.each(['acknowledgement', 'reveal'] as const)('focus loss during %s waits without consuming or replacing the receipt', async stage => {
  const e = environment(true); await e.controller.setScope({ accountId: accountA, generation: 1 }); await e.controller.lockNow();
  jest.mocked(e.bridge.authenticate).mockClear(); jest.mocked(e.bridge.reveal).mockClear(); jest.mocked(e.bridge.acknowledgeSafeFrame).mockClear();
  const failOnce = async () => { e.changeNative({ active: false }); return false; };
  if (stage === 'acknowledgement') jest.mocked(e.bridge.acknowledgeSafeFrame).mockImplementationOnce(failOnce);
  else jest.mocked(e.bridge.reveal).mockImplementationOnce(failOnce);
  const operation = e.controller.unlock(); await settle();
  expect(e.controller.snapshot()).toMatchObject({ access: 'closed', busy: true });
  expect(e.bridge.reveal).toHaveBeenCalledTimes(stage === 'reveal' ? 1 : 0);
  e.active(); expect(await operation).toBe(true); expect(e.bridge.authenticate).toHaveBeenCalledTimes(1);
  expect(e.bridge.acknowledgeSafeFrame).toHaveBeenCalledTimes(2); expect(e.bridge.reveal).toHaveBeenCalledTimes(stage === 'reveal' ? 2 : 1);
  const issued = (await jest.mocked(e.bridge.authenticate).mock.results[0].value) as Extract<AuthenticationResult, { status: 'success' }>;
  for (const [scope, epoch, receipt] of jest.mocked(e.bridge.reveal).mock.calls) expect({ scope, epoch, receipt }).toEqual({ scope: issued.receipt.scope, epoch: issued.receipt.epoch, receipt: issued.receipt });
});
test.each(['acknowledgement', 'reveal'] as const)('a new background during %s invalidates the receipt instead of waiting or replaying', async stage => {
  const e = environment(true); await e.controller.setScope({ accountId: accountA, generation: 1 }); await e.controller.lockNow();
  jest.mocked(e.bridge.authenticate).mockClear(); jest.mocked(e.bridge.reveal).mockClear(); jest.mocked(e.bridge.acknowledgeSafeFrame).mockClear();
  const failOnce = async () => { e.background(); return false; };
  if (stage === 'acknowledgement') jest.mocked(e.bridge.acknowledgeSafeFrame).mockImplementationOnce(failOnce);
  else jest.mocked(e.bridge.reveal).mockImplementationOnce(failOnce);
  expect(await e.controller.unlock()).toBe(false);
  expect(e.controller.snapshot()).toMatchObject({ access: 'closed', busy: false }); expect(e.bridge.authenticate).toHaveBeenCalledTimes(1);
  expect(e.bridge.acknowledgeSafeFrame).toHaveBeenCalledTimes(1); expect(e.bridge.reveal).toHaveBeenCalledTimes(stage === 'reveal' ? 1 : 0);
});
test('Lock now is disabled before activation and does not start a new prompt', async () => {
  const e = environment(); await e.controller.setScope({ accountId: accountA, generation: 1 });
  await e.controller.lockNow(); expect(e.bridge.seal).not.toHaveBeenCalled();
  await e.controller.enable(); const count = jest.mocked(e.bridge.authenticate).mock.calls.length;
  await e.controller.lockNow(); await settle(); expect(e.controller.snapshot()).toMatchObject({ access: 'closed', busy: false });
  expect(e.bridge.authenticate).toHaveBeenCalledTimes(count);
});
test('successful authentication after a manual newer lock cannot reveal', async () => {
  const e = environment(true); await e.controller.setScope({ accountId: accountA, generation: 1 }); await e.controller.lockNow();
  const auth = deferred<AuthenticationResult>(); jest.mocked(e.bridge.authenticate).mockReturnValueOnce(auth.promise);
  const unlock = e.controller.unlock(); await settle(); await e.controller.lockNow(); auth.resolve(success(e.state()));
  expect(await unlock).toBe(false); expect(e.controller.snapshot().access).toBe('closed');
});
test('successful authentication after logout cannot reveal the prior account', async () => {
  const e = environment(true); const auth = deferred<AuthenticationResult>(); jest.mocked(e.bridge.authenticate).mockReturnValueOnce(auth.promise);
  const first = e.controller.setScope({ accountId: accountA, generation: 1 }); await settle();
  await e.controller.setScope({ accountId: null, generation: 2 }); auth.resolve(success(e.state())); await first;
  expect(e.controller.snapshot()).toMatchObject({ scope: 'public:2', policy: 'disabled', access: 'open' }); expect(e.storage.write).not.toHaveBeenCalled();
});
test('own native prompt inactive/active transitions do not launch another prompt', async () => {
  const e = environment(true); const auth = deferred<AuthenticationResult>(); jest.mocked(e.bridge.authenticate).mockReturnValueOnce(auth.promise);
  const start = e.controller.setScope({ accountId: accountA, generation: 1 }); await settle();
  e.emit({ epoch: e.state().epoch + 1, active: false, open: false }); e.active(); await settle();
  expect(e.bridge.authenticate).toHaveBeenCalledTimes(1); auth.resolve(success(e.state())); await start;
  expect(e.controller.snapshot().access).toBe('open');
});
test('a success can wait for its existing native prompt cycle to regain focus', async () => {
  const e = environment(true); const auth = deferred<AuthenticationResult>(); jest.mocked(e.bridge.authenticate).mockReturnValueOnce(auth.promise);
  const first = e.controller.setScope({ accountId: accountA, generation: 1 }); await settle(); e.background(); auth.resolve(success(e.state())); await settle();
  expect(e.controller.snapshot().access).toBe('closed'); expect(e.bridge.reveal).not.toHaveBeenCalled();
  e.active(); await first; expect(e.controller.snapshot().access).toBe('open'); expect(e.bridge.authenticate).toHaveBeenCalledTimes(1);
});
test('a new background after successful verification during a delayed safe frame stays sealed', async () => {
  const e = environment(true); await e.controller.setScope({ accountId: accountA, generation: 1 }); await e.controller.lockNow();
  const frame = deferred<void>(); e.frame.mockResolvedValueOnce(undefined).mockReturnValueOnce(frame.promise);
  const operation = e.controller.unlock(); await settle();
  const reveals = jest.mocked(e.bridge.reveal).mock.calls.length;
  e.background(); e.active(); frame.resolve(); expect(await operation).toBe(false);
  expect(e.controller.snapshot().access).toBe('closed'); expect(e.bridge.reveal).toHaveBeenCalledTimes(reveals);
});
test('an OS callback receipt delayed on the JS bridge cannot adopt a newer native cycle', async () => {
  const e = environment(true); await e.controller.setScope({ accountId: accountA, generation: 1 }); await e.controller.lockNow();
  const auth = deferred<AuthenticationResult>(); jest.mocked(e.bridge.authenticate).mockReturnValueOnce(auth.promise);
  const operation = e.controller.unlock(); await settle();
  const issuedAtNativeCallback = success(e.state());
  e.background(); e.active(); auth.resolve(issuedAtNativeCallback); expect(await operation).toBe(false);
  expect(e.controller.snapshot().access).toBe('closed');
});
test('a disabled closed policy recovers a native failure by reinitializing its same scope', async () => {
  const e = environment(); jest.mocked(e.bridge.reveal).mockResolvedValueOnce(false);
  await e.controller.setScope({ accountId: accountA, generation: 1 }); expect(e.controller.snapshot().access).toBe('closed');
  await e.controller.retry(); expect(e.bridge.configure).toHaveBeenCalledTimes(2);
  expect(e.controller.snapshot()).toMatchObject({ policy: 'disabled', access: 'open' });
});
test('native reopening failure from a foreground event is handled and remains recoverable', async () => {
  const e = environment(); await e.controller.setScope({ accountId: accountA, generation: 1 });
  jest.mocked(e.bridge.snapshot).mockRejectedValueOnce(new Error('native bridge detail'));
  e.background(); e.active(); await settle();
  expect(e.controller.snapshot()).toMatchObject({ policy: 'disabled', access: 'closed', error: 'native' });
  await e.controller.retry(); expect(e.controller.snapshot().access).toBe('open');
});
test('a background while activation persists does not reveal the new cycle with the old success', async () => {
  const e = environment(); await e.controller.setScope({ accountId: accountA, generation: 1 });
  const write = deferred<void>(); e.storage.write.mockReturnValueOnce(write.promise);
  const operation = e.controller.enable(); await settle();
  const reveals = jest.mocked(e.bridge.reveal).mock.calls.length;
  e.background(); e.active(); write.resolve(); expect(await operation).toBe(false);
  expect(e.controller.snapshot()).toMatchObject({ policy: 'enabled', access: 'closed' }); expect(e.bridge.reveal).toHaveBeenCalledTimes(reveals);
});
test('true background locks synchronously then verifies once at foreground', async () => {
  const e = environment(true); await e.controller.setScope({ accountId: accountA, generation: 1 });
  const locked = jest.fn(); e.controller.subscribeLocked(locked); e.background();
  expect(e.controller.canInteract()).toBe(false); expect(locked).toHaveBeenCalledTimes(1);
  e.active(); await settle(); expect(e.bridge.authenticate).toHaveBeenCalledTimes(2); expect(e.controller.snapshot().access).toBe('open');
});
test('disabled protection masks background and reopens without a biometric prompt', async () => {
  const e = environment(); await e.controller.setScope({ accountId: accountA, generation: 1 }); e.background(); e.active(); await settle();
  expect(e.bridge.authenticate).not.toHaveBeenCalled(); expect(e.controller.snapshot().access).toBe('open');
});
test('a delayed disabled safe frame cannot reveal during a newer enable prompt', async () => {
  const e = environment(); await e.controller.setScope({ accountId: accountA, generation: 1 });
  const frame = deferred<void>(); e.frame.mockReturnValueOnce(frame.promise); e.background(); e.active(); await settle();
  const auth = deferred<AuthenticationResult>(); jest.mocked(e.bridge.authenticate).mockReturnValueOnce(auth.promise);
  const enable = e.controller.enable(); await settle(); frame.resolve(); await settle();
  expect(e.controller.snapshot()).toMatchObject({ access: 'closed', busy: true });
  auth.resolve(success(e.state())); await enable; expect(e.controller.snapshot().policy).toBe('enabled');
});
test('same-account new generation restores its preference; another account reads separately', async () => {
  const e = environment(true); await e.controller.setScope({ accountId: accountA, generation: 1 });
  await e.controller.setScope({ accountId: null, generation: 2 });
  await e.controller.setScope({ accountId: accountA, generation: 3 });
  expect(e.storage.read.mock.calls).toEqual([[accountA], [accountA]]); expect(e.controller.snapshot().policy).toBe('enabled');
});
