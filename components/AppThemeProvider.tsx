import Storage from 'expo-sqlite/kv-store';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type PropsWithChildren,
} from 'react';
import { useColorScheme as useSystemColorScheme } from 'react-native';
import { ThemeProvider as RouterThemeProvider } from 'expo-router';
import { PaperProvider } from 'react-native-paper';

import Colors, { type AppColorScheme, type AppPalette } from '@/constants/Colors';
import {
  createPaperTheme,
  createRouterTheme,
} from '@/constants/theme';

export type ThemePreference = 'system' | 'light' | 'dark';

interface AppThemeContextValue {
  colorScheme: AppColorScheme;
  palette: AppPalette;
  preference: ThemePreference;
  setPreference: (preference: ThemePreference) => Promise<void>;
}

interface AppThemeProviderProps extends PropsWithChildren {
  onReady: () => void;
}

const THEME_PREFERENCE_KEY = 'mis-medicamentos.theme-preference';

const AppThemeContext = createContext<AppThemeContextValue | null>(null);

function isThemePreference(value: string | null): value is ThemePreference {
  return value === 'system' || value === 'light' || value === 'dark';
}

export function AppThemeProvider({
  children,
  onReady,
}: AppThemeProviderProps) {
  const systemColorScheme = useSystemColorScheme();
  const [preference, setPreferenceState] =
    useState<ThemePreference>('system');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let mounted = true;

    async function loadPreference() {
      try {
        const storedPreference = await Storage.getItem(THEME_PREFERENCE_KEY);

        if (!mounted) return;

        if (isThemePreference(storedPreference)) {
          setPreferenceState(storedPreference);
        } else if (storedPreference !== null) {
          console.warn(
            'La preferencia de tema guardada no es válida; se usará el tema del sistema.'
          );
        }
      } catch (error) {
        console.error('No se pudo cargar la preferencia de tema:', error);
      } finally {
        if (mounted) setReady(true);
      }
    }

    void loadPreference();

    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (ready) onReady();
  }, [onReady, ready]);

  const setPreference = useCallback(
    async (nextPreference: ThemePreference) => {
      await Storage.setItem(THEME_PREFERENCE_KEY, nextPreference);
      setPreferenceState(nextPreference);
    },
    []
  );

  const colorScheme =
    preference === 'system'
      ? systemColorScheme ?? 'light'
      : preference;
  const palette = Colors[colorScheme];

  const contextValue = useMemo(
    () => ({
      colorScheme,
      palette,
      preference,
      setPreference,
    }),
    [colorScheme, palette, preference, setPreference]
  );
  const paperTheme = useMemo(
    () => createPaperTheme(colorScheme),
    [colorScheme]
  );
  const routerTheme = useMemo(
    () => createRouterTheme(colorScheme),
    [colorScheme]
  );

  if (!ready) return null;

  return (
    <AppThemeContext.Provider value={contextValue}>
      <PaperProvider theme={paperTheme}>
        <RouterThemeProvider value={routerTheme}>
          {children}
        </RouterThemeProvider>
      </PaperProvider>
    </AppThemeContext.Provider>
  );
}

export function useAppTheme(): AppThemeContextValue {
  const context = useContext(AppThemeContext);

  if (!context) {
    throw new Error('useAppTheme debe usarse dentro de AppThemeProvider.');
  }

  return context;
}
