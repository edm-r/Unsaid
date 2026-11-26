import { Modal, StyleSheet, type ModalProps } from 'react-native';
import { ProtectedSurface } from './protected-surface';
import { useProtection } from './provider';
import { useIsFocused } from 'expo-router';

/** Each RN Modal owns a separate native window and therefore a separate privacy surface. */
export function ProtectedModal({ children, visible = true, ...props }: ModalProps) {
  const protection = useProtection();
  const focused = useIsFocused();
  return <Modal {...props} visible={visible && focused && protection.snapshot.access === 'open'}>
    <ProtectedSurface style={styles.fill}>{children}</ProtectedSurface>
  </Modal>;
}
const styles = StyleSheet.create({ fill: { flex: 1 } });
