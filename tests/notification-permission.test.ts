import { Platform } from "react-native";
import {
  getPermissionsAsync,
  requestPermissionsAsync,
  setNotificationChannelAsync,
} from "expo-notifications";

import {
  readNotificationPermission,
  requestNotificationPermission,
} from "@/features/onboarding/notifications";

jest.unmock("@/features/onboarding/notifications");
jest.mock("expo-notifications", () => ({
  AndroidImportance: { DEFAULT: 3 },
  AndroidNotificationVisibility: { PRIVATE: 0 },
  IosAuthorizationStatus: { PROVISIONAL: 3 },
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
  setNotificationChannelAsync: jest.fn().mockResolvedValue(null),
}));

function permission(granted: boolean, canAskAgain = true) {
  return {
    granted,
    canAskAgain,
    expires: "never" as const,
    status: granted ? "granted" : "denied",
  } as Awaited<ReturnType<typeof getPermissionsAsync>>;
}

it("keeps an existing authorization without asking again", async () => {
  jest.mocked(getPermissionsAsync).mockResolvedValue(permission(true));
  expect(await requestNotificationPermission()).toBe("granted");
  expect(requestPermissionsAsync).not.toHaveBeenCalled();
});

it("asks only when permitted, and creates the Android channel before requesting", async () => {
  jest.mocked(getPermissionsAsync).mockResolvedValue(permission(false));
  jest.mocked(requestPermissionsAsync).mockResolvedValue(permission(true));
  expect(await requestNotificationPermission()).toBe("granted");
  expect(requestPermissionsAsync).toHaveBeenCalledWith({
    ios: { allowAlert: true, allowBadge: true, allowSound: true },
  });
  if (Platform.OS === "android") {
    expect(setNotificationChannelAsync).toHaveBeenCalledWith(
      "unsaid",
      expect.objectContaining({ lockscreenVisibility: 0 }),
    );
    expect(
      jest.mocked(setNotificationChannelAsync).mock.invocationCallOrder[0],
    ).toBeLessThan(
      jest.mocked(requestPermissionsAsync).mock.invocationCallOrder[0],
    );
  } else {
    expect(setNotificationChannelAsync).not.toHaveBeenCalled();
  }
});

it("respects a permanent refusal without prompting again", async () => {
  jest.mocked(getPermissionsAsync).mockResolvedValue(permission(false, false));
  expect(await requestNotificationPermission()).toBe("denied");
  expect(requestPermissionsAsync).not.toHaveBeenCalled();
});

it("reads a provisional iOS authorization after settings without asking", async () => {
  const result = { ...permission(false), ios: { status: 3 } } as Awaited<
    ReturnType<typeof getPermissionsAsync>
  >;
  jest.mocked(getPermissionsAsync).mockResolvedValue(result);
  expect(await readNotificationPermission()).toBe("granted");
  expect(requestPermissionsAsync).not.toHaveBeenCalled();
});
