import type { ComponentProps } from 'react';
import { StyleSheet, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';

import { fontFamilies } from '@/constants/theme';
import { useAppTheme } from '@/components/AppThemeProvider';

export default function TabLayout() {
  const { palette } = useAppTheme();

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: palette.textPrimary,
        tabBarInactiveTintColor: palette.textSecondary,
        tabBarStyle: {
          backgroundColor: palette.surfaceContainer,
          borderTopColor: palette.surfaceContainer,
          borderTopWidth: StyleSheet.hairlineWidth,
          elevation: 0,
          paddingTop: 6,
          paddingBottom: 6,
        },
        tabBarLabelStyle: {
          fontFamily: fontFamilies.semiBold,
          fontSize: 12,
          marginTop: 2,
        },
      }}>
      <Tabs.Screen
        name="index"
        options={{
          title: 'Hoy',
          tabBarIcon: ({ focused }) => (
            <TabIcon
              name="calendar-today"
              focused={focused}
              inactiveColor={palette.textSecondary}
              selectedColor={palette.onPrimaryContainer}
              selectedBackground={palette.primaryContainer}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="historial"
        options={{
          title: 'Historial',
          tabBarIcon: ({ focused }) => (
            <TabIcon
              name="calendar-month"
              focused={focused}
              inactiveColor={palette.textSecondary}
              selectedColor={palette.onPrimaryContainer}
              selectedBackground={palette.primaryContainer}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="botiquin"
        options={{
          title: 'Botiquín',
          tabBarIcon: ({ focused }) => (
            <TabIcon
              name="pill"
              focused={focused}
              inactiveColor={palette.textSecondary}
              selectedColor={palette.onPrimaryContainer}
              selectedBackground={palette.primaryContainer}
            />
          ),
        }}
      />
    </Tabs>
  );
}

type TabIconProps = {
  name: ComponentProps<typeof MaterialCommunityIcons>['name'];
  focused: boolean;
  inactiveColor: string;
  selectedColor: string;
  selectedBackground: string;
};

function TabIcon({
  name,
  focused,
  inactiveColor,
  selectedColor,
  selectedBackground,
}: TabIconProps) {
  return (
    <View
      style={[
        styles.iconPill,
        focused && { backgroundColor: selectedBackground },
      ]}
    >
      <MaterialCommunityIcons
        name={name}
        size={24}
        color={focused ? selectedColor : inactiveColor}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  iconPill: {
    width: 64,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
