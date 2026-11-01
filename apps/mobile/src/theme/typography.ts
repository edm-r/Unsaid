/**
 * Unsaid V2 — typographie (Plus Jakarta Sans).
 * Source : text styles « Unsaid V2/* » du Figma.
 * Les familles correspondent à @expo-google-fonts/plus-jakarta-sans
 * (une police par graisse : ne pas utiliser fontWeight).
 */
import type { TextStyle } from 'react-native';

export const fontFamily = {
  regular: 'PlusJakartaSans_400Regular',
  medium: 'PlusJakartaSans_500Medium',
  semiBold: 'PlusJakartaSans_600SemiBold',
  bold: 'PlusJakartaSans_700Bold',
  extraBold: 'PlusJakartaSans_800ExtraBold',
} as const;

export const type = {
  brand: { fontFamily: fontFamily.bold, fontSize: 48, lineHeight: 56, letterSpacing: -2 },
  display: { fontFamily: fontFamily.extraBold, fontSize: 56, lineHeight: 64, letterSpacing: -2 },
  welcome: { fontFamily: fontFamily.bold, fontSize: 34, lineHeight: 42, letterSpacing: -1.2 },
  h1: { fontFamily: fontFamily.bold, fontSize: 28, lineHeight: 36, letterSpacing: -0.8 },
  h2: { fontFamily: fontFamily.bold, fontSize: 22, lineHeight: 30, letterSpacing: -0.5 },
  h3: { fontFamily: fontFamily.semiBold, fontSize: 18, lineHeight: 26, letterSpacing: -0.3 },
  body: { fontFamily: fontFamily.regular, fontSize: 16, lineHeight: 25 },
  reading: { fontFamily: fontFamily.regular, fontSize: 17, lineHeight: 28 },
  small: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 20 },
  label: { fontFamily: fontFamily.semiBold, fontSize: 12, lineHeight: 18, letterSpacing: 0.1 },
  action: { fontFamily: fontFamily.semiBold, fontSize: 16, lineHeight: 24 },
  caption: { fontFamily: fontFamily.medium, fontSize: 11, lineHeight: 16 },
} as const satisfies Record<string, TextStyle>;

export type TypeVariant = keyof typeof type;
