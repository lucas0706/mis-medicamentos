import { Platform } from 'react-native';
import { NavigationBar } from 'expo-navigation-bar';
import { StatusBar } from 'expo-status-bar';

import { useAppTheme } from './AppThemeProvider';

export function SystemBars() {
  const { colorScheme } = useAppTheme();
  const statusBarStyle = colorScheme === 'dark' ? 'light' : 'dark';
  const navigationBarStyle = colorScheme === 'dark' ? 'light' : 'dark';

  return (
    <>
      <StatusBar style={statusBarStyle} animated />
      {Platform.OS === 'android' && (
        <NavigationBar style={navigationBarStyle} />
      )}
    </>
  );
}
