import { requireNativeView } from 'expo';
import { type PropsWithChildren } from 'react';
import { Platform, StyleSheet, View, type ViewProps } from 'react-native';
import { useProtection } from './provider';

type SurfaceProps = ViewProps & { scopeToken: string; presentationOpen: boolean };
// Expo Router also imports routes in its server manifest export. No native-view
// API exists there; omit the private tree instead of providing an open fallback.
function ClosedServerSurface({ style }: SurfaceProps) {
  return <View style={style} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />;
}
const NativeSurface = Platform.OS === 'android' || Platform.OS === 'ios'
  ? requireNativeView<SurfaceProps>('UnsaidProtection') : ClosedServerSurface;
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
