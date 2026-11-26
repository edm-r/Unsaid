import { render, screen } from '@testing-library/react-native';
import { Platform, Text } from 'react-native';
import { requireNativeView } from 'expo';

jest.mock('expo', () => ({ requireNativeView: jest.fn(() => { throw new Error('NATIVE_VIEW_UNAVAILABLE_IN_SERVER_EXPORT'); }) }));
const originalOS = Platform.OS;
afterAll(() => { Object.defineProperty(Platform, 'OS', { value: originalOS, configurable: true }); });

test('the server/web manifest can import a private surface without invoking an unavailable native-view API', async () => {
  Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });
  const { ProtectedSurface } = require('../src/features/protection/protected-surface') as typeof import('../src/features/protection/protected-surface');
  await render(<ProtectedSurface><Text>PRIVATE_SERVER_SENTINEL</Text></ProtectedSurface>);
  expect(requireNativeView).not.toHaveBeenCalled();
  expect(screen.queryByText('PRIVATE_SERVER_SENTINEL')).not.toBeOnTheScreen();
});
