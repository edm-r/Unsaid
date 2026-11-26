import { Modal, type ModalProps } from 'react-native';
import { LockScreen } from './lock-screen';
import { ProtectionBoundary } from './provider';
import { useIsFocused } from 'expo-router';

/** Each RN Modal owns a separate native window and therefore a separate privacy surface. */
export function ProtectedModal({ children, visible = true, ...props }: ModalProps) {
  const focused = useIsFocused();
  // Native focus can briefly move between the Activity and this modal's window.
  // Seal its private surface in place instead of restarting the window transition.
  return <Modal {...props} visible={visible && focused}>
    <ProtectionBoundary lockedContent={<LockScreen />}>{children}</ProtectionBoundary>
  </Modal>;
}
