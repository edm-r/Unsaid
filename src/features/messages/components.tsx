import { Redirect, router, usePathname } from "expo-router";
import { type PropsWithChildren, type ComponentProps } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";
import { Button, Copy, Icon, Screen, Signature } from "@/components/unsaid/ui";
import { useOnboarding } from "@/features/onboarding/provider";
import { shadows, useUnsaidTheme } from "@/theme";
import { useMessages } from "./provider";
import { type Plan } from "./model";
import { moment } from "./date";

export function MessagesGate({ children }: PropsWithChildren) {
  const { session } = useOnboarding();
  const { data, error, refresh } = useMessages();
  const { colors } = useUnsaidTheme();
  if (!session?.partner)
    return (
      <Redirect href={session?.name ? "/link" : session ? "/account" : "/"} />
    );
  if (!data || error)
    return (
      <Screen header={<Signature />}>
        <Copy variant="h2">Retrouvons tes mots.</Copy>
        {error ? (
          <>
            <Copy>{error}</Copy>
            <Button onPress={() => void refresh().catch(() => undefined)}>
              Réessayer
            </Button>
          </>
        ) : (
          <ActivityIndicator color={colors.primary} />
        )}
      </Screen>
    );
  return children;
}
export function Card({
  children,
  blush = false,
  soft = false,
  onPress,
  label,
  padding = 24,
  centered = false,
  gap = 16,
  minHeight,
}: PropsWithChildren<{
  blush?: boolean;
  soft?: boolean;
  onPress?: () => void;
  label?: string;
  padding?: number;
  centered?: boolean;
  gap?: number;
  minHeight?: number;
}>) {
  const { colors } = useUnsaidTheme();
  const style = {
    padding,
    borderRadius: centered ? 28 : 24,
    gap,
    minHeight,
    alignItems: centered ? ("center" as const) : undefined,
    backgroundColor: blush ? colors.blush : soft ? colors.soft : colors.surface,
    boxShadow: shadows.card,
  };
  return onPress ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [style, { opacity: pressed ? 0.8 : 1 }]}
    >
      {children}
    </Pressable>
  ) : (
    <View style={style}>{children}</View>
  );
}
export function MessagesToast() {
  const { toast, setToast } = useMessages();
  const { colors } = useUnsaidTheme();
  const pathname = usePathname();
  if (!toast || pathname === "/message-dialog") return null;
  return (
    <View
      pointerEvents="box-none"
      style={{
        position: "absolute",
        bottom: 112,
        left: 24,
        right: 24,
        alignItems: "center",
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={toast}
        accessibilityLiveRegion="polite"
        onPress={() => setToast("")}
        style={{
          width: "100%",
          maxWidth: 512,
          padding: 24,
          borderRadius: 32,
          backgroundColor: colors.surface,
          boxShadow: shadows.card,
        }}
      >
        <Copy variant="h3" style={{ textAlign: "center" }}>
          {toast}
        </Copy>
      </Pressable>
    </View>
  );
}
export function Badge({ children }: PropsWithChildren) {
  const { colors } = useUnsaidTheme();
  return (
    <View
      style={{
        alignSelf: "flex-start",
        borderRadius: 999,
        paddingHorizontal: 12,
        paddingVertical: 5,
        backgroundColor: colors.blush,
      }}
    >
      <Copy variant="label" style={{ color: colors.primary }}>
        {children}
      </Copy>
    </View>
  );
}
export function Choice({
  title,
  subtitle,
  icon = "clock",
  selected = false,
  onPress,
  disabled = false,
  danger = false,
}: {
  title: string;
  subtitle: string;
  icon?: ComponentProps<typeof Icon>["name"];
  selected?: boolean;
  onPress?: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  const { colors } = useUnsaidTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress || disabled}
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityState={{ selected, disabled }}
      style={{
        backgroundColor: selected ? colors.blush : colors.surface,
        minHeight: 88,
        padding: 16,
        borderRadius: 20,
        flexDirection: "row",
        gap: 12,
        alignItems: "center",
        opacity: disabled ? 0.45 : 1,
      }}
    >
      <Icon name={icon} size={24} />
      <View style={{ flex: 1, gap: 4 }}>
        <Copy variant="h3" style={danger ? { color: colors.error } : undefined}>
          {title}
        </Copy>
        <Copy variant="small" muted>
          {subtitle}
        </Copy>
      </View>
    </Pressable>
  );
}
export function Hint({
  children,
  icon = "lock",
}: PropsWithChildren<{ icon?: ComponentProps<typeof Icon>["name"] }>) {
  const { colors } = useUnsaidTheme();
  return (
    <View style={{ flexDirection: "row", gap: 8 }}>
      <Icon name={icon} size={18} color={colors.muted} />
      <Copy variant="small" muted style={{ flex: 1 }}>
        {children}
      </Copy>
    </View>
  );
}
export const planText = (plan: Plan) =>
  plan.kind === "manual"
    ? "Je choisirai quand partager."
    : `${moment(plan.at, plan.zone)} · ${plan.zone}`;
export function openDialog(kind: string, id?: string) {
  router.push({
    pathname: "/message-dialog",
    params: { kind, ...(id ? { id } : {}) },
  });
}
export function goMessages() {
  router.dismissAll();
  router.replace("/space");
}
export function goMessage(id: string) {
  router.dismissAll();
  router.replace({ pathname: "/message/[id]", params: { id } });
}
export function BottomTabs({
  active = "Messages",
}: {
  active?: "Messages" | "Journal" | "Souvenirs";
}) {
  const { colors } = useUnsaidTheme();
  return (
    <View
      style={{
        flexDirection: "row",
        gap: 4,
        padding: 6,
        borderRadius: 999,
        backgroundColor: colors.surface,
        boxShadow: shadows.floating,
      }}
    >
      {(
        [
          ["message", "Messages"],
          ["book", "Journal"],
          ["photo", "Souvenirs"],
        ] as const
      ).map(([icon, label], index) => (
        <Pressable
          key={label}
          accessibilityRole="tab"
          accessibilityState={{
            selected: label === active,
          }}
          onPress={() => {
            if (label !== active) {
              if (router.canDismiss()) router.dismissAll();
              router.replace(
                index === 0 ? "/space" : index === 1 ? "/journal" : "/memories",
              );
            }
          }}
          style={{
            flex: 1,
            minHeight: 64,
            gap: 4,
            alignItems: "center",
            justifyContent: "center",
            borderRadius: 999,
            backgroundColor: label === active ? colors.primary : "transparent",
          }}
        >
          <Icon
            name={icon}
            color={label === active ? colors.onPrimary : colors.muted}
          />
          <Copy
            variant="caption"
            style={{
              color: label === active ? colors.onPrimary : colors.muted,
            }}
          >
            {label}
          </Copy>
        </Pressable>
      ))}
    </View>
  );
}
