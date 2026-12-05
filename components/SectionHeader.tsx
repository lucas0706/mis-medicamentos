import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { fontFamilies } from '@/constants/theme';
import { useAppTheme } from './AppThemeProvider';

interface SectionHeaderProps {
  title: string;
  rightAccessory?: ReactNode;
}

export function SectionHeader({
  title,
  rightAccessory,
}: SectionHeaderProps) {
  const { palette } = useAppTheme();

  return (
    <View style={styles.container}>
      <Text
        style={[styles.title, { color: palette.textPrimary }]}
        accessibilityRole="header"
      >
        {title}
      </Text>
      {rightAccessory}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    minHeight: 64,
    paddingHorizontal: 24,
    paddingTop: 8,
    paddingBottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    flex: 1,
    fontFamily: fontFamilies.semiBold,
    fontSize: 22,
    letterSpacing: -0.3,
    lineHeight: 28,
  },
});
