import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useFocusEffect } from "expo-router";
import {
  type PropsWithChildren,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  BackHandler,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  type TextInputProps,
  type StyleProp,
  type ViewStyle,
  type TextProps,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  halo,
  palette,
  radius,
  shadows,
  sizes,
  spacing,
  type,
  useUnsaidTheme,
} from "@/theme";

export function Copy({
  variant = "body",
  muted = false,
  style,
  ...props
}: TextProps & { variant?: keyof typeof type; muted?: boolean }) {
  const { colors } = useUnsaidTheme();
  return (
    <Text
      {...props}
      style={[
        type[variant],
        { color: muted ? colors.muted : colors.text },
        style,
      ]}
    />
  );
}

const icons = {
  heart: require("@/assets/icons/heart.svg"),
  book: require("@/assets/icons/book.svg"),
  photo: require("@/assets/icons/photo.svg"),
  plus: require("@/assets/icons/plus.svg"),
  calendar: require("@/assets/icons/calendar.svg"),
  settings: require("@/assets/icons/settings.svg"),
  edit: require("@/assets/icons/edit.svg"),
  back: require("@/assets/icons/back.svg"),
  close: require("@/assets/icons/close.svg"),
  lock: require("@/assets/icons/lock.svg"),
  bell: require("@/assets/icons/bell.svg"),
  clock: require("@/assets/icons/clock.svg"),
  users: require("@/assets/icons/users.svg"),
  message: require("@/assets/icons/message.svg"),
};
export function Icon({
  name,
  size = 22,
  color,
}: {
  name: keyof typeof icons;
  size?: number;
  color?: string;
}) {
  const { colors } = useUnsaidTheme();
  return (
    <Image
      source={icons[name]}
      style={{ width: size, height: size }}
      contentFit="contain"
      tintColor={color ?? colors.text}
      accessible={false}
    />
  );
}

export function Signature() {
  const { scheme, colors } = useUnsaidTheme();
  return (
    <Image
      source={require("@/assets/brand/signature.svg")}
      style={{ width: 140, height: 33.185 }}
      contentFit="contain"
      accessibilityLabel="Unsaid"
      {...(scheme === "dark" ? { tintColor: colors.text } : {})}
    />
  );
}

export function Button({
  children,
  onPress,
  neutral = false,
  busy = false,
  disabled = false,
  label,
  testID,
  compact = false,
  danger = false,
  style,
}: PropsWithChildren<{
  onPress: () => void;
  neutral?: boolean;
  busy?: boolean;
  disabled?: boolean;
  label?: string;
  testID?: string;
  compact?: boolean;
  danger?: boolean;
  style?: StyleProp<ViewStyle>;
}>) {
  const { colors } = useUnsaidTheme();
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled || busy, busy }}
      testID={testID}
      disabled={disabled || busy}
      onPress={onPress}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={({ pressed }) => [
        styles.button,
        compact && { minHeight: 48, paddingVertical: 12 },
        style,
        {
          backgroundColor: disabled
            ? colors.disabled
            : neutral
              ? colors.soft
              : pressed
                ? colors.hover
                : danger
                  ? colors.error
                  : colors.primary,
          boxShadow: neutral || disabled ? undefined : shadows.primary,
          outlineColor: focused ? colors.focus : "transparent",
          outlineWidth: focused ? 2 : 0,
          outlineOffset: 3,
        },
      ]}
    >
      {busy && (
        <ActivityIndicator color={neutral ? colors.text : colors.onPrimary} />
      )}
      <Copy
        variant="action"
        style={{
          textAlign: "center",
          flexShrink: 1,
          color: disabled
            ? colors.disabledText
            : neutral
              ? colors.text
              : colors.onPrimary,
        }}
      >
        {children}
      </Copy>
    </Pressable>
  );
}

export function IconButton({
  name,
  label,
  onPress,
  disabled = false,
  soft = false,
}: {
  name: keyof typeof icons;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  soft?: boolean;
}) {
  const { colors } = useUnsaidTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      accessibilityState={{ disabled }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.iconButton,
        {
          backgroundColor: soft ? colors.soft : colors.surface,
          opacity: pressed || disabled ? 0.6 : 1,
        },
      ]}
    >
      <Icon name={name} />
    </Pressable>
  );
}

export function Field({
  label,
  error,
  inputRef,
  soft = false,
  ...props
}: TextInputProps & {
  label: string;
  soft?: boolean;
  error?: string;
  inputRef?: React.RefObject<React.ComponentRef<typeof TextInput> | null>;
}) {
  const { colors } = useUnsaidTheme();
  const [focused, setFocused] = useState(false);
  const internalRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const fieldRef = inputRef ?? internalRef;
  return (
    <View style={{ gap: spacing[8] }}>
      <Pressable
        accessible={false}
        onPress={() => fieldRef.current?.focus()}
        style={[
          styles.field,
          {
            backgroundColor: soft ? colors.soft : colors.surface,
            borderColor: error
              ? colors.error
              : focused
                ? colors.focus
                : "transparent",
          },
        ]}
      >
        <Copy variant="label" muted>
          {label}
        </Copy>
        <TextInput
          {...props}
          ref={fieldRef}
          accessibilityLabel={label}
          accessibilityHint={error}
          aria-invalid={Boolean(error)}
          placeholderTextColor={colors.muted}
          selectionColor={colors.primary}
          underlineColorAndroid="transparent"
          onFocus={(event) => {
            setFocused(true);
            props.onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            props.onBlur?.(event);
          }}
          style={[styles.input, type.body, { color: colors.text }, props.style]}
        />
      </Pressable>
      {!!error && <Notice error>{error}</Notice>}
    </View>
  );
}

export function Notice({
  children,
  error = false,
}: PropsWithChildren<{ error?: boolean }>) {
  const { colors } = useUnsaidTheme();
  return (
    <View
      accessibilityLiveRegion="polite"
      style={[
        styles.notice,
        { backgroundColor: error ? colors.errorBg : colors.soft },
      ]}
    >
      <Copy
        variant="small"
        accessibilityRole={error ? "alert" : undefined}
        style={{ color: error ? colors.error : colors.muted }}
      >
        {children}
      </Copy>
    </View>
  );
}

export function Title({
  children,
  subtitle,
}: PropsWithChildren<{ subtitle: string }>) {
  return (
    <View style={{ gap: spacing[8] }}>
      <Copy variant="h1" accessibilityRole="header">
        {children}
      </Copy>
      <Copy variant="small" muted>
        {subtitle}
      </Copy>
    </View>
  );
}

export function Screen({
  children,
  header,
  actions,
  welcome = false,
  floating,
}: PropsWithChildren<{
  header: ReactNode;
  actions?: ReactNode;
  welcome?: boolean;
  floating?: ReactNode;
}>) {
  const { colors, scheme } = useUnsaidTheme();
  const insets = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView
      testID={`screen-${scheme}`}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      style={[styles.full, { backgroundColor: colors.bg }]}
    >
      <View
        style={[
          styles.frame,
          { paddingTop: insets.top || (Platform.OS === "web" ? 32 : 0) },
        ]}
      >
        <LinearGradient
          colors={
            scheme === "light"
              ? halo.colors
              : [colors.soft, colors.bg, colors.bg]
          }
          locations={halo.locations}
          style={[styles.halo, { height: welcome ? 640 : 360 }]}
          pointerEvents="none"
        />
        <View style={styles.header}>{header}</View>
        <View style={styles.full}>
          <ScrollView
            style={styles.full}
            contentContainerStyle={[
              styles.content,
              welcome && styles.welcomeContent,
              !!floating && { paddingBottom: 88 },
            ]}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
          >
            {children}
          </ScrollView>
          {floating && (
            <View
              pointerEvents="box-none"
              style={{ position: "absolute", bottom: 0, left: 0, right: 0 }}
            >
              {floating}
            </View>
          )}
        </View>
        {actions && (
          <View
            style={[
              styles.actions,
              {
                paddingBottom:
                  Math.max(insets.bottom, Platform.OS === "web" ? 24 : 8) +
                  (floating ? 8 : 0),
              },
            ]}
          >
            {actions}
          </View>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

export function BackHeader({
  label,
  onBack,
  disabled,
}: {
  label: string;
  onBack: () => void;
  disabled?: boolean;
}) {
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== "android") return;
      const subscription = BackHandler.addEventListener(
        "hardwareBackPress",
        () => {
          if (!disabled) onBack();
          return true;
        },
      );
      return () => subscription.remove();
    }, [disabled, onBack]),
  );
  return (
    <>
      <IconButton
        name="back"
        label="Revenir"
        onPress={onBack}
        disabled={disabled}
      />
      <Copy variant="small" muted style={{ flexShrink: 1, textAlign: "right" }}>
        {label}
      </Copy>
    </>
  );
}

export function Sheet({
  children,
  title,
  onClose,
  busy = false,
  centered = false,
  locked = false,
  gap = 16,
}: PropsWithChildren<{
  title: string;
  onClose: () => void;
  busy?: boolean;
  centered?: boolean;
  locked?: boolean;
  gap?: number;
}>) {
  const { colors, scheme } = useUnsaidTheme();
  const insets = useSafeAreaInsets();
  useEffect(() => {
    const handler = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!busy && !locked) onClose();
      return true;
    });
    return () => handler.remove();
  }, [busy, locked, onClose]);
  return (
    <KeyboardAvoidingView
      style={styles.full}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      <View
        style={[
          styles.overlay,
          centered && styles.centered,
          { paddingTop: insets.top + spacing[16] },
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Fermer le panneau"
          disabled={busy || locked}
          onPress={onClose}
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: palette.ink, opacity: 0.28 },
          ]}
        />
        <View
          testID={`sheet-${scheme}`}
          accessibilityViewIsModal
          style={[
            styles.sheet,
            centered && styles.dialog,
            {
              backgroundColor: colors.surface,
              paddingBottom: centered ? 24 : Math.max(24, insets.bottom),
              maxHeight: "100%",
            },
          ]}
        >
          <ScrollView
            keyboardShouldPersistTaps="handled"
            bounces={false}
            contentContainerStyle={[styles.sheetContent, { gap }]}
          >
            {!centered && (
              <View style={styles.handleArea}>
                <View
                  style={[styles.handle, { backgroundColor: colors.border }]}
                />
              </View>
            )}
            <View style={styles.sheetTitle}>
              <Copy variant="h2" accessibilityRole="header" style={styles.full}>
                {title}
              </Copy>
              {!locked && (
                <IconButton
                  name="close"
                  label="Fermer"
                  soft
                  onPress={onClose}
                  disabled={busy}
                />
              )}
            </View>
            {children}
          </ScrollView>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

export function Pair({
  name,
  partner = "Sam",
  compact = false,
  separate = false,
}: {
  name: string;
  partner?: string;
  compact?: boolean;
  separate?: boolean;
}) {
  const { colors } = useUnsaidTheme();
  const size = compact ? 36 : 64;
  return (
    <View
      style={{
        alignItems: "center",
        gap: separate ? spacing[16] : spacing[20],
      }}
    >
      <View
        style={{ flexDirection: "row", gap: compact ? 0 : separate ? 16 : 4 }}
        accessible
        accessibilityLabel={`${name} et ${partner}`}
      >
        {[name, partner].map((text, index) => (
          <View
            key={index}
            style={{
              width: size,
              height: size,
              borderRadius: radius.full,
              backgroundColor: index
                ? compact
                  ? colors.surface
                  : colors.primary
                : separate || compact
                  ? colors.blush
                  : colors.surface,
              alignItems: "center",
              justifyContent: "center",
              marginLeft: index && compact ? -12 : 0,
            }}
          >
            <Copy
              variant="h3"
              style={{
                color: index && !compact ? colors.onPrimary : colors.primary,
              }}
            >
              {text.slice(0, 1).toLocaleUpperCase("fr")}
            </Copy>
          </View>
        ))}
      </View>
      {!compact && (
        <Copy variant="h2" style={{ textAlign: "center" }}>
          {name} + {partner}
        </Copy>
      )}
    </View>
  );
}

export function CodeField({
  value,
  onChange,
  error,
  disabled,
}: {
  value: string;
  onChange: (value: string) => void;
  error?: string;
  disabled?: boolean;
}) {
  const { colors } = useUnsaidTheme();
  const ref = useRef<React.ComponentRef<typeof TextInput>>(null);
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ gap: spacing[8] }}>
      <Pressable
        accessible={false}
        onPress={() => ref.current?.focus()}
        style={{ minHeight: 64 }}
      >
        <View
          style={styles.digits}
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          {Array.from({ length: 6 }, (_, index) => (
            <View
              key={index}
              style={[
                styles.digit,
                {
                  backgroundColor: colors.soft,
                  borderColor: error
                    ? colors.error
                    : focused && Math.min(value.length, 5) === index
                      ? colors.focus
                      : "transparent",
                },
              ]}
            >
              <Copy variant="h2">{value[index] ?? ""}</Copy>
            </View>
          ))}
        </View>
        <TextInput
          ref={ref}
          accessibilityLabel="Code de connexion à 6 chiffres"
          accessibilityHint={error}
          aria-invalid={Boolean(error)}
          testID="auth-code"
          value={value}
          onChangeText={(text) => onChange(text.replace(/\D/g, "").slice(0, 6))}
          editable={!disabled}
          inputMode="numeric"
          autoComplete="one-time-code"
          textContentType="oneTimeCode"
          maxLength={6}
          caretHidden
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={[
            StyleSheet.absoluteFill,
            { opacity: 0.02, color: "transparent" },
          ]}
        />
      </Pressable>
      {!!error && <Notice error>{error}</Notice>}
    </View>
  );
}

export const styles = StyleSheet.create({
  full: { flex: 1 },
  frame: { flex: 1, width: "100%", maxWidth: 560, alignSelf: "center" },
  halo: { position: "absolute", top: 0, left: 0, right: 0 },
  header: {
    minHeight: 64,
    paddingHorizontal: 24,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  content: {
    paddingHorizontal: 24,
    paddingTop: 12,
    paddingBottom: 24,
    gap: 20,
  },
  welcomeContent: { paddingTop: 0, gap: 16, paddingBottom: 8 },
  actions: { paddingHorizontal: 24, paddingTop: 8, gap: 12 },
  button: {
    minHeight: sizes.button,
    borderRadius: radius.full,
    paddingHorizontal: 16,
    paddingVertical: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    width: "100%",
  },
  iconButton: {
    width: 48,
    height: 48,
    borderRadius: radius.full,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  field: {
    minHeight: 92,
    padding: 14,
    borderWidth: 2,
    gap: 6,
    borderRadius: radius[20],
    boxShadow: shadows.card,
  },
  input: { padding: 0, minHeight: 30, width: "100%" },
  notice: { padding: 16, borderRadius: radius[20] },
  overlay: { flex: 1, justifyContent: "flex-end", alignItems: "center" },
  centered: {
    justifyContent: "center",
    paddingHorizontal: 24,
    paddingBottom: 24,
  },
  sheet: {
    width: "100%",
    maxWidth: 560,
    paddingHorizontal: 24,
    paddingTop: 24,
    borderTopLeftRadius: 32,
    borderTopRightRadius: 32,
  },
  dialog: { borderRadius: 32, maxWidth: 390 },
  sheetContent: { gap: 16 },
  sheetTitle: { flexDirection: "row", alignItems: "center", gap: 12 },
  handleArea: { height: 8, alignItems: "center", justifyContent: "center" },
  handle: { height: 4, width: 40, borderRadius: 2 },
  digits: { flexDirection: "row", gap: 10 },
  digit: {
    flex: 1,
    height: 64,
    borderRadius: 12,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  heroCard: {
    borderRadius: 28,
    padding: 24,
    minHeight: 196,
    gap: 20,
    justifyContent: "center",
    alignItems: "center",
  },
});
