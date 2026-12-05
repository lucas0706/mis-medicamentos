import {
  DarkTheme as RouterDarkTheme,
  DefaultTheme as RouterDefaultTheme,
} from 'expo-router';
import {
  MD3DarkTheme,
  MD3LightTheme,
  type MD3Theme,
} from 'react-native-paper';

import Colors, { type AppColorScheme } from './Colors';

export const fontFamilies = {
  regular: 'PlusJakartaSans_400Regular',
  medium: 'PlusJakartaSans_500Medium',
  semiBold: 'PlusJakartaSans_600SemiBold',
  bold: 'PlusJakartaSans_700Bold',
} as const;

function fontFamilyForWeight(weight: string | undefined): string {
  switch (weight) {
    case '500':
      return fontFamilies.medium;
    case '600':
      return fontFamilies.semiBold;
    case '700':
      return fontFamilies.bold;
    default:
      return fontFamilies.regular;
  }
}

function createFontScale(fonts: MD3Theme['fonts']): MD3Theme['fonts'] {
  return {
    default: {
      ...fonts.default,
      fontFamily: fontFamilyForWeight(fonts.default.fontWeight),
    },
    displayLarge: {
      ...fonts.displayLarge,
      fontFamily: fontFamilyForWeight(fonts.displayLarge.fontWeight),
    },
    displayMedium: {
      ...fonts.displayMedium,
      fontFamily: fontFamilyForWeight(fonts.displayMedium.fontWeight),
    },
    displaySmall: {
      ...fonts.displaySmall,
      fontFamily: fontFamilyForWeight(fonts.displaySmall.fontWeight),
    },
    headlineLarge: {
      ...fonts.headlineLarge,
      fontFamily: fontFamilyForWeight(fonts.headlineLarge.fontWeight),
    },
    headlineMedium: {
      ...fonts.headlineMedium,
      fontFamily: fontFamilyForWeight(fonts.headlineMedium.fontWeight),
    },
    headlineSmall: {
      ...fonts.headlineSmall,
      fontFamily: fontFamilyForWeight(fonts.headlineSmall.fontWeight),
    },
    titleLarge: {
      ...fonts.titleLarge,
      fontFamily: fontFamilyForWeight(fonts.titleLarge.fontWeight),
    },
    titleMedium: {
      ...fonts.titleMedium,
      fontFamily: fontFamilyForWeight(fonts.titleMedium.fontWeight),
    },
    titleSmall: {
      ...fonts.titleSmall,
      fontFamily: fontFamilyForWeight(fonts.titleSmall.fontWeight),
    },
    labelLarge: {
      ...fonts.labelLarge,
      fontFamily: fontFamilyForWeight(fonts.labelLarge.fontWeight),
    },
    labelMedium: {
      ...fonts.labelMedium,
      fontFamily: fontFamilyForWeight(fonts.labelMedium.fontWeight),
    },
    labelSmall: {
      ...fonts.labelSmall,
      fontFamily: fontFamilyForWeight(fonts.labelSmall.fontWeight),
    },
    bodyLarge: {
      ...fonts.bodyLarge,
      fontFamily: fontFamilyForWeight(fonts.bodyLarge.fontWeight),
    },
    bodyMedium: {
      ...fonts.bodyMedium,
      fontFamily: fontFamilyForWeight(fonts.bodyMedium.fontWeight),
    },
    bodySmall: {
      ...fonts.bodySmall,
      fontFamily: fontFamilyForWeight(fonts.bodySmall.fontWeight),
    },
  };
}

export function createPaperTheme(colorScheme: AppColorScheme): MD3Theme {
  const baseTheme = colorScheme === 'dark' ? MD3DarkTheme : MD3LightTheme;
  const palette = Colors[colorScheme];

  return {
    ...baseTheme,
    colors: {
      ...baseTheme.colors,
      primary: palette.primary,
      onPrimary: palette.onPrimary,
      primaryContainer: palette.primaryContainer,
      onPrimaryContainer: palette.onPrimaryContainer,
      background: palette.background,
      onBackground: palette.textPrimary,
      surface: palette.surfaceCard,
      onSurface: palette.textPrimary,
      surfaceVariant: palette.surfaceVariant,
      onSurfaceVariant: palette.textSecondary,
      outline: palette.outline,
      outlineVariant: palette.outline,
      error: palette.googleRed,
    },
    fonts: createFontScale(baseTheme.fonts),
    roundness: 6,
  };
}

export function createRouterTheme(colorScheme: AppColorScheme) {
  const baseTheme =
    colorScheme === 'dark' ? RouterDarkTheme : RouterDefaultTheme;
  const palette = Colors[colorScheme];

  return {
    ...baseTheme,
    dark: colorScheme === 'dark',
    colors: {
      ...baseTheme.colors,
      primary: palette.primary,
      background: palette.background,
      card: palette.surfaceContainer,
      text: palette.textPrimary,
      border: palette.outline,
      notification: palette.googleRed,
    },
  };
}
