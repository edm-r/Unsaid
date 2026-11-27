import { render } from '@testing-library/react-native';
import { Platform, Text } from 'react-native';
import { darkColors, lightColors } from '../src/theme/colors';
import { ProtectedSurface } from '../src/features/protection/protected-surface';

let mockColors = lightColors;
let mockAccess: 'open' | 'closed' = 'open';
const mockNativeProps = jest.fn();
jest.mock('expo', () => ({
  requireNativeView: () => (props: object) => {
    mockNativeProps(props);
    const { View } = jest.requireActual<typeof import('react-native')>('react-native');
    return <View {...props} />;
  },
}));
jest.mock('../src/features/protection/provider', () => ({
  useProtection: () => ({ snapshot: { scope: 'unit-test:1', access: mockAccess } }),
}));
jest.mock('../src/theme', () => ({ useUnsaidTheme: () => ({ colors: mockColors }) }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 12, left: 0, right: 0 }),
}));

const originalOS = Platform.OS;
beforeEach(() => {
  Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
  mockColors = lightColors;
  mockAccess = 'open';
  mockNativeProps.mockClear();
});
afterAll(() => { Object.defineProperty(Platform, 'OS', { value: originalOS, configurable: true }); });

test('the root public cover receives the current opaque theme and safe area without opening a closed private surface', async () => {
  mockColors = darkColors;
  mockAccess = 'closed';
  await render(<ProtectedSurface publicCover><Text>PRIVATE_SENTINEL</Text></ProtectedSurface>);
  expect(mockNativeProps.mock.lastCall?.[0]).toMatchObject({
    publicCover: true, privacyBackgroundColor: darkColors.surface, privacyAccentColor: darkColors.primary,
    coverTopInset: 24, coverBottomInset: 12, presentationOpen: false, scopeToken: 'unit-test:1',
  });
});

test('ordinary protected surfaces keep the artwork off and do not inherit full-screen insets', async () => {
  await render(<ProtectedSurface><Text>PRIVATE_SENTINEL</Text></ProtectedSurface>);
  expect(mockNativeProps.mock.lastCall?.[0]).toMatchObject({
    publicCover: false, coverTopInset: 0, coverBottomInset: 0, presentationOpen: true,
  });
});

test('the Android-only cover contract is omitted from the iOS native view', async () => {
  Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
  await render(<ProtectedSurface publicCover><Text>PRIVATE_SENTINEL</Text></ProtectedSurface>);
  const props = mockNativeProps.mock.lastCall?.[0];
  for (const key of ['publicCover', 'privacyBackgroundColor', 'privacyAccentColor', 'coverTopInset', 'coverBottomInset']) {
    expect(props).not.toHaveProperty(key);
  }
});
