// Mobile permission is intentionally not represented as granted in the web preview.
export async function requestNotificationPermission(): Promise<
  "granted" | "denied"
> {
  return "denied";
}

export const readNotificationPermission = requestNotificationPermission;
