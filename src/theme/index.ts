/**
 * Point d'entrée unique du design system Unsaid V2.
 * import { useUnsaidTheme, spacing, type } from '@/theme';
 */
import { useColorScheme } from 'react-native';

import { darkColors, lightColors, type UiColors } from './colors';

export * from './colors';
export * from './metrics';
export * from './typography';

export function useUnsaidTheme(): { colors: UiColors; scheme: 'light' | 'dark' } {
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  return { colors: scheme === 'dark' ? darkColors : lightColors, scheme };
}
