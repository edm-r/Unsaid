jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
  useLocalSearchParams: () => ({}),
  useIsFocused: () => true,
}));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => '7c6373b3-4aa4-4d4c-91a3-b97aff41a62a') }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
