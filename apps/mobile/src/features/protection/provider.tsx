import { createContext, type PropsWithChildren, type ReactNode, useContext, useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { Keyboard, StyleSheet, View } from 'react-native';
import { useAuth } from '@/auth/provider';
import { ProtectionController } from './controller';
import { privacyBridge } from './native';
import { protectionStorage } from './storage';
import { ProtectedSurface } from './protected-surface';

const Context = createContext<ProtectionController | null>(null);
const safeFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
export function ProtectionProvider({ children }: PropsWithChildren) {
  const { snapshot } = useAuth();
  const [controller] = useState(() => new ProtectionController(protectionStorage, privacyBridge, safeFrame));
  useLayoutEffect(() => {
    void controller.setScope({ accountId: snapshot.status === 'signedIn' ? snapshot.accountId ?? null : null, generation: snapshot.generation,
      unresolved: snapshot.status === 'signedIn' && !snapshot.accountId });
  }, [controller, snapshot.accountId, snapshot.generation, snapshot.status]);
  useEffect(() => controller.subscribeLocked(() => Keyboard.dismiss()), [controller]);
  useEffect(() => () => controller.dispose(), [controller]);
  return <Context.Provider value={controller}>{children}</Context.Provider>;
}
export function useProtection() {
  const controller = useContext(Context);
  const auth = useAuth();
  if (!controller) throw new Error('PROTECTION_PROVIDER_REQUIRED');
  const stored = useSyncExternalStore(controller.subscribe, controller.snapshot, controller.snapshot);
  const expectedScope = `${auth.snapshot.status === 'signedIn' ? auth.snapshot.accountId ?? 'unverified' : 'public'}:${auth.snapshot.generation}`;
  // A new account's render must already be masked before its layout-effect starts asynchronous native initialization.
  const snapshot = stored.scope === expectedScope ? stored : { ...stored, scope: expectedScope, access: 'closed' as const, policy: 'unknown' as const, reason: 'initializing' as const };
  return { snapshot, enable: controller.enable, disable: controller.disable, unlock: controller.unlock,
    lockNow: controller.lockNow, retry: controller.retry, canInteract: controller.canInteract, subscribeLocked: controller.subscribeLocked };
}
export function ProtectionBoundary({ children, lockedContent, publicCover = false }: PropsWithChildren<{ lockedContent: ReactNode; publicCover?: boolean }>) {
  const { snapshot } = useProtection();
  const closed = snapshot.access !== 'open';
  return <View style={styles.fill}><ProtectedSurface publicCover={publicCover}>{children}</ProtectedSurface>
    {closed && <View style={styles.overlay} accessibilityViewIsModal>{lockedContent}</View>}
  </View>;
}
const styles = StyleSheet.create({ fill: { flex: 1 }, overlay: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 } });
