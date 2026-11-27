import { privacyBridge } from '../src/features/protection/native';
const proof = { scope: 'account:7', epoch: 42, cycle: 9, promptId: '20447d36-7c63-47fa-ae12-37dbd581a722' };
const mockNative = {
  configureAsync: jest.fn(), setPolicyAsync: jest.fn(), sealAsync: jest.fn(), snapshotAsync: jest.fn(),
  acknowledgeSafeFrameAsync: jest.fn(), revealAsync: jest.fn(), authenticateAsync: jest.fn(), cancelAuthenticationAsync: jest.fn(),
  addListener: jest.fn(() => ({ remove: jest.fn() })),
};
jest.mock('expo', () => ({ requireNativeModule: () => mockNative }));

test('native successful verification preserves its exact callback receipt', async () => {
  mockNative.authenticateAsync.mockResolvedValueOnce({ status: 'success', receipt: proof });
  expect(await privacyBridge.authenticate('account:7')).toEqual({ status: 'success', receipt: proof });
  expect(mockNative.authenticateAsync).toHaveBeenCalledWith('account:7');
});
test.each(['cancelled', 'unavailable', 'failure'])('native %s is normalized without raw platform details', async status => {
  mockNative.authenticateAsync.mockResolvedValueOnce({ status, error: 'private native detail' });
  expect(await privacyBridge.authenticate('account:7')).toEqual({ status });
});
test.each([
  { ...proof, scope: 'other:8' }, { ...proof, epoch: -1 }, { ...proof, cycle: 1.5 }, { ...proof, promptId: 'invalid' }, null,
])('a malformed or wrong-scope success cannot grant access', async receipt => {
  mockNative.authenticateAsync.mockResolvedValueOnce({ status: 'success', receipt });
  expect(await privacyBridge.authenticate('account:7')).toEqual({ status: 'failure' });
});
test('native failures never propagate platform error text to the UI', async () => {
  mockNative.authenticateAsync.mockRejectedValueOnce(new Error('private details'));
  expect(await privacyBridge.authenticate('account:7')).toEqual({ status: 'failure' });
});
test('programmatic cancellation reaches the native context on both platforms', async () => {
  await privacyBridge.cancel(); expect(mockNative.cancelAuthenticationAsync).toHaveBeenCalledTimes(1);
});
test('reveal sends the native proof ID and exact native epoch', async () => {
  mockNative.revealAsync.mockResolvedValueOnce(false);
  expect(await privacyBridge.reveal('account:7', 42, proof)).toBe(false);
  expect(mockNative.revealAsync).toHaveBeenCalledWith('account:7', 42, proof.promptId);
});
