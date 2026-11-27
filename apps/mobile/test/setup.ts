jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
  useLocalSearchParams: () => ({}),
  useIsFocused: () => true,
}));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => '7c6373b3-4aa4-4d4c-91a3-b97aff41a62a') }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
// Existing journey tests isolate presentation services; activity has its own integration tests.
jest.mock('../src/features/activity/provider', () => ({
  ActivityProvider: ({ children }: { children: import('react').ReactNode }) => children,
  useActivity: () => ({ activity: { isPending: false, isFetching: false, error: null, refetch: async () => undefined },
    preferences: { data: { pushEnabled: false, deliveryAvailable: false }, error: null, refetch: async () => undefined },
    permission: null, registered: false, page: { items: [], unreadCount: 0 }, error: null, busy: false,
    clearError: () => undefined, cancelOpen: () => undefined, openingId: null, loadingMore: false, openActivity: async () => false, setPushEnabled: async () => undefined, loadMore: async () => undefined }),
}));
// Route regression tests exercise business state without a native security prompt.
// Dedicated protection tests import the real controller/adapter and own their native doubles.
jest.mock('../src/features/protection/provider', () => {
  const canInteract = () => true;
  const subscribeLocked = () => () => undefined;
  return {
  ProtectionProvider: ({ children }: { children: unknown }) => children,
  ProtectionBoundary: ({ children }: { children: unknown }) => children,
  useProtection: () => ({
    snapshot: { scope: 'test:1', resetVersion: 0, policy: 'disabled', access: 'open', busy: false, error: null, reason: null },
    canInteract, subscribeLocked,
    enable: jest.fn(), disable: jest.fn(), unlock: jest.fn(), lockNow: jest.fn(), retry: jest.fn(),
  }),
  };
});
jest.mock('../src/features/protection/protected-modal', () => ({ ProtectedModal: jest.requireActual('react-native').Modal }));
