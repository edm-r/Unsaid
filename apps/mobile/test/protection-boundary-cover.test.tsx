import { render } from '@testing-library/react-native';
import { Platform, Text, View } from 'react-native';
import { ProtectionBoundary, ProtectionProvider } from '../src/features/protection/provider';
import { ProtectedModal } from '../src/features/protection/protected-modal';

jest.unmock('../src/features/protection/provider');
jest.unmock('../src/features/protection/protected-modal');

const mockNativeProps = jest.fn();
const mockAuth = { status: 'signedIn', accountId: 'unit-account', generation: 1 };
const mockState = { scope: 'unit-account:1', access: 'open', policy: 'enabled' };
jest.mock('../src/auth/provider', () => ({ useAuth: () => ({ snapshot: mockAuth }) }));
jest.mock('../src/features/protection/storage', () => ({ protectionStorage: {} }));
jest.mock('../src/features/protection/native', () => ({ privacyBridge: {} }));
jest.mock('../src/features/protection/controller', () => ({
  ProtectionController: jest.fn(() => ({
    setScope: jest.fn(), subscribe: () => () => undefined, snapshot: () => mockState,
    subscribeLocked: () => () => undefined, dispose: jest.fn(),
  })),
}));
jest.mock('expo', () => ({
  requireNativeView: () => (props: object) => {
    mockNativeProps(props);
    const { View: NativeView } = jest.requireActual<typeof import('react-native')>('react-native');
    return <NativeView {...props} />;
  },
}));
jest.mock('../src/features/protection/lock-screen', () => ({ LockScreen: () => null }));

const originalOS = Platform.OS;
beforeEach(() => { Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true }); });
afterAll(() => { Object.defineProperty(Platform, 'OS', { value: originalOS, configurable: true }); });

test('the real protected modal remains plain inside an explicitly branded root boundary', async () => {
  await render(<ProtectionProvider>
    <ProtectionBoundary publicCover lockedContent={<View />}>
      <ProtectedModal visible><Text>PRIVATE_MODAL_SENTINEL</Text></ProtectedModal>
    </ProtectionBoundary>
  </ProtectionProvider>);
  expect(mockNativeProps.mock.calls.map(([props]) => props.publicCover)).toEqual([true, false]);
});
