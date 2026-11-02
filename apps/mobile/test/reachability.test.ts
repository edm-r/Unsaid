import NetInfo from '@react-native-community/netinfo';
import '../src/auth/provider';

jest.mock('@react-native-community/netinfo', () => ({ configure: jest.fn() }));
const configuration = jest.mocked(NetInfo.configure).mock.calls[0][0]!;

test('connectivity probes the unversioned health route, not the authenticated API prefix', () => {
  // HealthController is mounted directly at /health; /v1/health returns 404.
  // Confirmed against the staging server before freezing this regression.
  expect(new URL(configuration.reachabilityUrl!).pathname).toBe('/health/ready');
  expect(configuration).toMatchObject({ reachabilityMethod: 'GET', useNativeReachability: false });
});
test.each([
  [200, { service: 'unsaid-api', status: 'ok' }, true],
  [404, { service: 'unsaid-api' }, false],
  [503, { service: 'unsaid-api' }, false],
  [200, { service: 'captive-portal' }, false],
])('API reachability checks HTTP status and service identity (%s, %j)', async (status, body, expected) => {
  await expect(configuration.reachabilityTest!({ status, json: async () => body } as Response)).resolves.toBe(expected);
});
