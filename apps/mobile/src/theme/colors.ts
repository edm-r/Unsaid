/**
 * Unsaid V2 — couleurs.
 * Source : Figma « Unsaid — Identité visuelle », collections
 * « Unsaid V2 · Palette » et « Unsaid V2 · Interface » (modes Clair / Sombre).
 * Ne pas écrire de hex ailleurs que dans ce fichier.
 */

export const palette = {
  rose: '#D91A62', // Framboise : signature, action principale
  fuchsia: '#F72585', // Ponctuation visuelle uniquement (pas de texte blanc dessus)
  blush: '#FFD5E1',
  lilac: '#F0DCFF',
  canvas: '#FFF7FB',
  white: '#FFFFFF',
  soft: '#F6EFF5',
  ink: '#291928', // Prune
  muted: '#76606F',
  line: '#E9DCE6',
  focus: '#85204E',
  error: '#A32346',
  errorBg: '#FFE9EF',
  warning: '#87511D',
  warningBg: '#FFF2DC',
  success: '#2A7059',
  successBg: '#E1F3E9',
  hover: '#BB1553',
  disabled: '#E9CEDB',
  disabledText: '#967E8C',
  night: '#1D121D',
  nightSurface: '#2B1C2A',
  nightSoft: '#3A2637',
  nightText: '#FFF6FB',
  nightMuted: '#CDB7C7',
  nightPrimary: '#FF8CBA',
  nightBorder: '#9A7C8F',
  nightLine: '#493445',
  nightFocus: '#FFB2D0',
  nightActive: '#5D1A3A',
  nightError: '#FFA4BD',
  nightSuccess: '#A2D8BB',
} as const;

/** Rôles d'interface (variables ui/* du Figma). */
export type UiColors = {
  bg: string;
  surface: string;
  soft: string;
  text: string;
  muted: string;
  primary: string;
  onPrimary: string;
  hover: string;
  accent: string;
  blush: string;
  lilac: string;
  border: string;
  controlBorder: string;
  focus: string;
  error: string;
  errorBg: string;
  warning: string;
  warningBg: string;
  success: string;
  successBg: string;
  disabled: string;
  disabledText: string;
};

export const lightColors: UiColors = {
  bg: palette.canvas,
  surface: palette.white,
  soft: palette.soft,
  text: palette.ink,
  muted: palette.muted,
  primary: palette.rose,
  onPrimary: palette.white,
  hover: palette.hover,
  accent: palette.fuchsia,
  blush: palette.blush,
  lilac: palette.lilac,
  border: palette.line,
  controlBorder: palette.muted,
  focus: palette.focus,
  error: palette.error,
  errorBg: palette.errorBg,
  warning: palette.warning,
  warningBg: palette.warningBg,
  success: palette.success,
  successBg: palette.successBg,
  disabled: palette.disabled,
  disabledText: palette.disabledText,
};

export const darkColors: UiColors = {
  bg: palette.night,
  surface: palette.nightSurface,
  soft: palette.nightSoft,
  text: palette.nightText,
  muted: palette.nightMuted,
  primary: palette.nightPrimary,
  onPrimary: palette.ink,
  hover: palette.nightActive,
  accent: palette.nightPrimary,
  blush: palette.nightActive,
  lilac: palette.nightSoft,
  border: palette.nightLine,
  controlBorder: palette.nightBorder,
  focus: palette.nightFocus,
  error: palette.nightError,
  errorBg: palette.nightSoft,
  warning: palette.nightPrimary,
  warningBg: palette.nightSoft,
  success: palette.nightSuccess,
  successBg: palette.nightSoft,
  disabled: palette.nightSoft,
  disabledText: palette.nightBorder,
};

/** Style « Unsaid V2/Halo » : dégradé linéaire vertical des zones d'accueil. */
export const halo = {
  colors: [palette.lilac, palette.blush, palette.canvas] as const,
  locations: [0, 0.42, 1] as const,
};
