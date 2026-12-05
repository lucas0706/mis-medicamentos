import { useAppTheme } from './AppThemeProvider';

export const useColorScheme = () => useAppTheme().colorScheme;
