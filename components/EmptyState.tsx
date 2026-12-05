import type { ComponentProps } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Surface } from 'react-native-paper';

import { fontFamilies } from '@/constants/theme';
import { useAppTheme } from './AppThemeProvider';

type IconName = ComponentProps<typeof MaterialCommunityIcons>['name'];

interface EmptyStateProps {
  icon: IconName;
  title: string;
}

export function EmptyState({ icon, title }: EmptyStateProps) {
  const { palette } = useAppTheme();

  return (
    <Surface
      elevation={0}
      style={[styles.container, { backgroundColor: palette.surfaceCard }]}
    >
      <View
        style={[
          styles.iconContainer,
          { backgroundColor: palette.surfaceContainer },
        ]}
      >
        <MaterialCommunityIcons
          name={icon}
          size={26}
          color={palette.primary}
        />
      </View>
      <Text style={[styles.title, { color: palette.textSecondary }]}>
        {title}
      </Text>
    </Surface>
  );
}

const styles = StyleSheet.create({
  container: {
    minHeight: 132,
    borderRadius: 24,
    padding: 20,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  iconContainer: {
    width: 48,
    height: 48,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontFamily: fontFamilies.medium,
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
});
