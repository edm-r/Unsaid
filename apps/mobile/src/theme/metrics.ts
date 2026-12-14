/**
 * Unsaid V2 — mesures, ombres et mouvement.
 * Source : Figma « Unsaid V2 · Mesures », effect styles « Unsaid V2/* »
 * et collection « Unsaid / Mesures » (tactile, focus, mouvement).
 */

export const spacing = {
  4: 4,
  8: 8,
  12: 12,
  16: 16,
  20: 20,
  24: 24,
  32: 32,
  40: 40,
  48: 48,
  64: 64,
} as const;

export const radius = {
  12: 12,
  20: 20, // champs, lignes de choix, photo dans une carte
  24: 24, // cartes Messages / Journal
  28: 28, // cartes Souvenirs, icône d'app
  32: 32,
  full: 999, // boutons, onglets, navigation, réactions
} as const;

export const sizes = {
  touch: 48, // cible tactile minimale
  button: 56,
  navigation: 76,
  tabs: 48,
  reaction: 52,
  icon: 24,
  focusStroke: 2,
} as const;

/** boxShadow (teinte prune #731F4A). */
export const shadows = {
  card: '0 4px 20px rgba(115, 31, 74, 0.043)',
  floating: '0 8px 28px rgba(115, 31, 74, 0.122)',
  primary: '0 8px 20px rgba(115, 31, 74, 0.2)',
} as const;

/** Durées en ms. Utiliser `reduced` quand « Réduire les animations » est actif. */
export const motion = {
  feedback: 140,
  surface: 220,
  reduced: 0,
} as const;
