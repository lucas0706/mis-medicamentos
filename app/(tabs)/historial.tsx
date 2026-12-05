import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { EmptyState } from '@/components/EmptyState';
import { SectionHeader } from '@/components/SectionHeader';
import { useAppTheme } from '@/components/AppThemeProvider';

export default function HistoryScreen() {
  const { palette } = useAppTheme();

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: palette.background }]}
      edges={['top', 'left', 'right']}
    >
      <SectionHeader title="Historial" />
      <View style={styles.content}>
        <EmptyState
          icon="calendar-month-outline"
          title="Tu historial aparecerá aquí."
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 20,
    paddingBottom: 20,
  },
});
