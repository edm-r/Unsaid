import { useEffect, useState } from 'react';
import { Platform, TextInput, type ViewProps } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { AuthenticationResult, PrivacySnapshot } from '../src/features/protection/controller';
import { ProtectedModal } from '../src/features/protection/protected-modal';
import { ProtectionProvider } from '../src/features/protection/provider';
import { privacyBridge } from '../src/features/protection/native';
import { protectionStorage } from '../src/features/protection/storage';

// Exercise the real modal, provider, controller, boundary and lock screen rather
// than the presentation-only doubles supplied by the global test setup.
jest.unmock('../src/features/protection/protected-modal');
jest.unmock('../src/features/protection/provider');
jest.mock('@/auth/provider', () => ({
  useAuth: () => ({ snapshot: { status: 'signedIn', accountId: 'a95c044d-d0c0-4286-a7a5-085e6904316b', generation: 1 } }),
}));
jest.mock('../src/features/protection/native', () => ({ privacyBridge: {
  configure: jest.fn(), setPolicy: jest.fn(), seal: jest.fn(), snapshot: jest.fn(),
  acknowledgeSafeFrame: jest.fn(), reveal: jest.fn(), subscribe: jest.fn(), authenticate: jest.fn(), cancel: jest.fn(),
} }));
jest.mock('../src/features/protection/storage', () => ({ protectionStorage: { read: jest.fn(), write: jest.fn() } }));
jest.mock('expo', () => ({
  ...jest.requireActual('expo'),
  requireNativeView: (name: string) => name !== 'UnsaidProtection' ? jest.requireActual('expo').requireNativeView(name) : function MockNativeSurface(props: ViewProps & { scopeToken: string; presentationOpen: boolean }) {
    const { View: NativeView } = jest.requireActual('react-native');
    mockSurfaceProps = { scopeToken: props.scopeToken, presentationOpen: props.presentationOpen };
    return <NativeView {...props} testID="native-privacy-surface" />;
  },
}));

const bridge = jest.mocked(privacyBridge);
const storage = jest.mocked(protectionStorage);
const originalOS = Platform.OS;
let native: PrivacySnapshot;
let listener: (snapshot: PrivacySnapshot) => void;
let mockSurfaceProps: { scopeToken: string; presentationOpen: boolean } | null = null;
let mounts = 0;
let unmounts = 0;

function PrivateDraft() {
  const [draft, setDraft] = useState('mémoire');
  useEffect(() => { mounts++; return () => { unmounts++; }; }, []);
  return <TextInput accessibilityLabel="Brouillon privé" value={draft} onChangeText={setDraft} />;
}
function Panel({ visible = true }: { visible?: boolean }) {
  return <ProtectionProvider><ProtectedModal visible={visible} animationType="slide" testID="private-modal"><PrivateDraft /></ProtectedModal></ProtectionProvider>;
}
function emit(changes: Partial<PrivacySnapshot>) {
  native = { ...native, ...changes };
  listener({ ...native });
}
async function waitUntilOpen() {
  await waitFor(() => expect(mockSurfaceProps?.presentationOpen).toBe(true));
}

beforeEach(() => {
  Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
  jest.spyOn(global, 'requestAnimationFrame').mockImplementation(callback => { callback(0); return 0; });
  mounts = 0; unmounts = 0;
  mockSurfaceProps = null;
  native = { scope: '', epoch: 0, cycle: 0, active: true, open: false, requiresAuthentication: true };
  listener = () => undefined;
  bridge.subscribe.mockImplementation(next => { listener = next; return () => { listener = () => undefined; }; });
  bridge.configure.mockImplementation(async scope => {
    native = { ...native, scope, epoch: native.epoch + 1, cycle: native.cycle + 1, open: false, requiresAuthentication: true };
    return { ...native };
  });
  bridge.setPolicy.mockImplementation(async (_scope, enabled) => { native = { ...native, requiresAuthentication: enabled && !native.open }; });
  bridge.seal.mockImplementation(async (scope, required) => {
    native = { ...native, scope, open: false, epoch: native.epoch + 1, cycle: native.cycle + Number(required), requiresAuthentication: native.requiresAuthentication || required };
    listener({ ...native }); return { ...native };
  });
  bridge.snapshot.mockImplementation(async () => ({ ...native }));
  bridge.acknowledgeSafeFrame.mockImplementation(async (scope, epoch) => native.scope === scope && native.epoch === epoch && native.active);
  bridge.reveal.mockImplementation(async (scope, epoch, receipt) => {
    if (scope !== native.scope || epoch !== native.epoch || !native.active || (native.requiresAuthentication && !receipt)) return false;
    native = { ...native, open: true, requiresAuthentication: false }; return true;
  });
  bridge.authenticate.mockImplementation(async (): Promise<AuthenticationResult> => ({ status: 'success', receipt: {
    scope: native.scope, epoch: native.epoch, cycle: native.cycle, promptId: '20447d36-7c63-47fa-ae12-37dbd581a722',
  } }));
  bridge.cancel.mockResolvedValue(undefined);
  storage.read.mockResolvedValue(false);
  storage.write.mockResolvedValue(undefined);
});
afterEach(() => {
  jest.restoreAllMocks();
  Object.defineProperty(Platform, 'OS', { value: originalOS, configurable: true });
});

test('a native focus gap seals the private surface without dismissing or recreating its caller-owned modal', async () => {
  await render(<Panel />);
  await waitUntilOpen();
  await fireEvent.changeText(screen.getByLabelText('Brouillon privé'), 'texte conservé');
  const initialMounts = mounts;

  await act(() => { emit({ epoch: native.epoch + 1, active: false, open: false, requiresAuthentication: false }); });

  expect(screen.getByTestId('private-modal').props.visible).toBe(true);
  expect(mockSurfaceProps?.presentationOpen).toBe(false);
  expect(screen.getByTestId('protection-lock-screen')).toBeVisible();
  expect(screen.getByLabelText('Vérification de la protection')).toBeVisible();
  expect(screen.queryByLabelText('Brouillon privé')).toBeNull();
  const privateInput = screen.getByLabelText('Brouillon privé', { includeHiddenElements: true });
  expect(privateInput.props.value).toBe('texte conservé');
  expect(privateInput.parent?.props).toMatchObject({ pointerEvents: 'none', accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' });
  expect(unmounts).toBe(0);

  await act(() => { emit({ active: true }); });
  await waitUntilOpen();

  expect(screen.getByTestId('private-modal').props.visible).toBe(true);
  expect(screen.queryByTestId('protection-lock-screen')).toBeNull();
  expect(screen.getByLabelText('Brouillon privé').props.value).toBe('texte conservé');
  expect(mounts).toBe(initialMounts);
  expect(unmounts).toBe(0);
});

test('an enabled policy keeps its public unlock action reachable inside the same modal after cancellation', async () => {
  storage.read.mockResolvedValue(true);
  await render(<Panel />);
  await waitUntilOpen();
  await fireEvent.changeText(screen.getByLabelText('Brouillon privé'), 'brouillon biométrique');
  bridge.authenticate.mockResolvedValueOnce({ status: 'cancelled' });
  await act(() => { emit({ epoch: native.epoch + 1, cycle: native.cycle + 1, active: false, open: false, requiresAuthentication: true }); });
  await act(() => { emit({ active: true }); });
  await waitFor(() => expect(screen.getByText('Vérification annulée.')).toBeVisible());

  expect(screen.getByTestId('private-modal').props.visible).toBe(true);
  expect(mockSurfaceProps?.presentationOpen).toBe(false);
  expect(screen.queryByLabelText('Brouillon privé')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Déverrouiller Unsaid' }));
  await waitUntilOpen();
  expect(screen.getByLabelText('Brouillon privé').props.value).toBe('brouillon biométrique');
  expect(bridge.authenticate).toHaveBeenCalledTimes(3);
  expect(unmounts).toBe(0);
});

test('the caller can still dismiss its modal independently of the protection state', async () => {
  const result = await render(<Panel />);
  await waitUntilOpen();
  await result.rerender(<Panel visible={false} />);
  expect(screen.queryByTestId('private-modal')).toBeNull();
  expect(screen.queryByLabelText('Brouillon privé')).toBeNull();
});

test('initialization failure offers the real retry action inside the caller-owned modal', async () => {
  storage.read.mockRejectedValueOnce(new Error('storage unavailable'));
  await render(<Panel />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Réessayer' })).toBeVisible());
  expect(screen.getByTestId('private-modal').props.visible).toBe(true);
  expect(mockSurfaceProps?.presentationOpen).toBe(false);
  expect(screen.queryByLabelText('Brouillon privé')).toBeNull();

  await fireEvent.press(screen.getByRole('button', { name: 'Réessayer' }));
  await waitUntilOpen();

  expect(storage.read).toHaveBeenCalledTimes(2);
  expect(screen.queryByTestId('protection-lock-screen')).toBeNull();
  expect(screen.getByLabelText('Brouillon privé').props.value).toBe('mémoire');
  expect(mounts).toBe(1);
  expect(unmounts).toBe(0);
});
