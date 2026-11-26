import { requireNativeView } from 'expo';
import { type PropsWithChildren } from 'react';
import { StyleSheet, View, type ViewProps } from 'react-native';
import { useProtection } from './provider';

const NativeSurface = requireNativeView<ViewProps & { scopeToken: string; presentationOpen: boolean }>('UnsaidProtection');
/** Keep the private tree mounted; the native surface also masks while JS is suspended. */
export function ProtectedSurface({ children, style, ...props }: PropsWithChildren<ViewProps>) {
  const protection = useProtection();
  const closed = protection.snapshot.access !== 'open';
  return <NativeSurface {...props} scopeToken={protection.snapshot.scope ?? ''} presentationOpen={!closed} style={[styles.fill, style]}>
    <View style={styles.fill} pointerEvents={closed ? 'none' : 'auto'} accessibilityElementsHidden={closed}
      importantForAccessibility={closed ? 'no-hide-descendants' : 'auto'}>{children}</View>
  </NativeSurface>;
}
const styles = StyleSheet.create({ fill: { flex: 1 } });
