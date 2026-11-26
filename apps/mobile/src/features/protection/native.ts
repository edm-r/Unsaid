import { requireNativeModule } from 'expo';
import type { AuthenticationResult, PrivacyBridge, PrivacySnapshot } from './controller';

type PrivacyModule = {
  configureAsync(scope: string): Promise<PrivacySnapshot>;
  setPolicyAsync(scope: string, enabled: boolean): Promise<void>;
  sealAsync(scope: string, authenticationRequired: boolean): Promise<PrivacySnapshot>;
  snapshotAsync(): Promise<PrivacySnapshot>;
  acknowledgeSafeFrameAsync(scope: string, epoch: number): Promise<boolean>;
  revealAsync(scope: string, epoch: number, promptId: string | null): Promise<boolean>;
  authenticateAsync(scope: string): Promise<AuthenticationResult>;
  cancelAuthenticationAsync(): Promise<void>;
  addListener(event: 'onPrivacy', listener: (value: PrivacySnapshot) => void): { remove(): void };
};
let module: PrivacyModule | undefined;
const native = () => module ??= requireNativeModule<PrivacyModule>('UnsaidProtection');
export const privacyBridge: PrivacyBridge = {
  configure: scope => native().configureAsync(scope),
  setPolicy: (scope, enabled) => native().setPolicyAsync(scope, enabled),
  seal: (scope, required) => native().sealAsync(scope, required),
  snapshot: () => native().snapshotAsync(),
  acknowledgeSafeFrame: (scope, epoch) => native().acknowledgeSafeFrameAsync(scope, epoch),
  reveal: (scope, epoch, receipt) => native().revealAsync(scope, epoch, receipt?.promptId ?? null),
  subscribe(listener) {
    try { const subscription = native().addListener('onPrivacy', listener); return () => subscription.remove(); }
    catch { return () => undefined; } // Initialization remains closed and reports the failure.
  },
  async authenticate(scope) {
    try {
      const result = await native().authenticateAsync(scope);
      if (result.status === 'success') {
        const proof = result.receipt;
        if (!proof || proof.scope !== scope || !Number.isSafeInteger(proof.epoch) || proof.epoch < 0 ||
          !Number.isSafeInteger(proof.cycle) || proof.cycle < 0 || typeof proof.promptId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(proof.promptId)) return { status: 'failure' };
        return { status: 'success', receipt: { scope, epoch: proof.epoch, cycle: proof.cycle, promptId: proof.promptId } };
      }
      return { status: ['cancelled', 'unavailable'].includes(result.status) ? result.status as 'cancelled' | 'unavailable' : 'failure' };
    } catch { return { status: 'failure' }; }
  },
  async cancel() { await native().cancelAuthenticationAsync(); },
};
