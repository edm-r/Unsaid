/**
 * Point d'entrée unique du design system Unsaid V2.
 * import { useUnsaidTheme, spacing, type } from '@/theme';
 */
import { useColorScheme } from "react-native";
import { createContext, useContext } from "react";

import { darkColors, lightColors, type UiColors } from "./colors";

export * from "./colors";
export * from "./metrics";
export * from "./typography";

export type AppearanceChoice = "system" | "light" | "dark";
export const AppearanceContext = createContext<AppearanceChoice>("system");

export function useUnsaidTheme(): {
  colors: UiColors;
  scheme: "light" | "dark";
} {
  const system = useColorScheme() === "dark" ? "dark" : "light";
  const preference = useContext(AppearanceContext);
  const scheme = preference === "system" ? system : preference;
  return { colors: scheme === "dark" ? darkColors : lightColors, scheme };
}
