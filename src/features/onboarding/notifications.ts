import {
  AndroidImportance,
  AndroidNotificationVisibility,
  IosAuthorizationStatus,
  getPermissionsAsync,
  requestPermissionsAsync,
  setNotificationChannelAsync,
} from "expo-notifications";
import { Platform } from "react-native";

function choice(
  permission: Awaited<ReturnType<typeof getPermissionsAsync>>,
): "granted" | "denied" {
  return permission.granted ||
    permission.ios?.status === IosAuthorizationStatus.PROVISIONAL
    ? "granted"
    : "denied";
}

export async function readNotificationPermission(): Promise<
  "granted" | "denied"
> {
  return choice(await getPermissionsAsync());
}

export async function requestNotificationPermission(): Promise<
  "granted" | "denied"
> {
  if (Platform.OS === "android") {
    await setNotificationChannelAsync("unsaid", {
      name: "Votre espace à deux",
      importance: AndroidImportance.DEFAULT,
      lockscreenVisibility: AndroidNotificationVisibility.PRIVATE,
    });
  }
  let permission = await getPermissionsAsync();
  if (!permission.granted && permission.canAskAgain) {
    permission = await requestPermissionsAsync({
      ios: { allowAlert: true, allowBadge: true, allowSound: true },
    });
  }
  return choice(permission);
}
