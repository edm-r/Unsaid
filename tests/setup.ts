jest.mock("@react-native-async-storage/async-storage", () =>
  require("@react-native-async-storage/async-storage/jest/async-storage-mock"),
);

jest.mock("expo-clipboard", () => ({
  setStringAsync: jest.fn().mockResolvedValue(true),
}));
jest.mock("@/features/onboarding/notifications", () => ({
  requestNotificationPermission: jest.fn().mockResolvedValue("granted"),
  readNotificationPermission: jest.fn().mockResolvedValue("granted"),
}));
