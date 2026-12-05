import { useState } from 'react';
import { Alert } from 'react-native';
import { IconButton, Menu } from 'react-native-paper';

import { useAppTheme, type ThemePreference } from './AppThemeProvider';

const THEME_LABELS: Record<ThemePreference, string> = {
  system: 'Automático',
  light: 'Claro',
  dark: 'Oscuro',
};

export function ThemeModeSelector() {
  const { preference, setPreference } = useAppTheme();
  const [visible, setVisible] = useState(false);

  async function selectPreference(nextPreference: ThemePreference) {
    setVisible(false);

    try {
      await setPreference(nextPreference);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Error desconocido';
      Alert.alert('No se pudo guardar el tema', message);
    }
  }

  return (
    <Menu
      visible={visible}
      onDismiss={() => setVisible(false)}
      anchor={
        <IconButton
          icon="theme-light-dark"
          accessibilityLabel={`Tema actual: ${THEME_LABELS[preference]}`}
          onPress={() => setVisible(true)}
        />
      }
    >
      {(['system', 'light', 'dark'] as const).map((themePreference) => (
        <Menu.Item
          key={themePreference}
          title={THEME_LABELS[themePreference]}
          trailingIcon={
            preference === themePreference ? 'check' : undefined
          }
          onPress={() => {
            void selectPreference(themePreference);
          }}
        />
      ))}
    </Menu>
  );
}
