import {
  PlusJakartaSans_400Regular,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
} from '@expo-google-fonts/plus-jakarta-sans';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useCallback, useEffect, useState } from 'react';
import 'react-native-reanimated';
import '../src/services/notificationActions';

import { AppThemeProvider, useAppTheme } from '@/components/AppThemeProvider';
import { ExactAlarmPermissionProvider } from '@/components/ExactAlarmPermission';
import { SystemBars } from '@/components/SystemBars';
import { UpdatesManager } from '@/components/UpdatesManager';

export {
  // Catch any errors thrown by the Layout component.
  ErrorBoundary,
} from 'expo-router';

export const unstable_settings = {
  // Ensure that reloading on `/modal` keeps a back button present.
  anchor: '(tabs)',
};

// Prevent the splash screen from auto-hiding before asset loading is complete.
SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
    SpaceMono: require('../assets/fonts/SpaceMono-Regular.ttf'),
  });
  const [themeReady, setThemeReady] = useState(false);

  // Expo Router uses Error Boundaries to catch any errors thrown by the Layout component.
  useEffect(() => {
    if (fontError) throw fontError;
  }, [fontError]);

  const handleThemeReady = useCallback(() => {
    setThemeReady(true);
  }, []);

  useEffect(() => {
    if (fontsLoaded && themeReady) {
      SplashScreen.hideAsync();
    }
  }, [fontsLoaded, themeReady]);

  if (!fontsLoaded) {
    return null;
  }

  return (
    <AppThemeProvider onReady={handleThemeReady}>
      <RootLayoutNav />
    </AppThemeProvider>
  );
}

function RootLayoutNav() {
  const { palette } = useAppTheme();

  return (
    <>
      <SystemBars />
      <ExactAlarmPermissionProvider>
        <Stack
          screenOptions={{
            contentStyle: { backgroundColor: palette.background },
          }}
        >
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="modal" options={{ presentation: 'modal' }} />
          <Stack.Screen
            name="medicamento/nuevo"
            options={{ headerShown: false, presentation: 'modal' }}
          />
          <Stack.Screen
            name="ajustes"
            options={{ headerShown: false, presentation: 'modal' }}
          />
        </Stack>
        <UpdatesManager />
      </ExactAlarmPermissionProvider>
    </>
  );
}
