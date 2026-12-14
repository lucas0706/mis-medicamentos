import { useCallback, useMemo, useRef, useState } from 'react';
import {
  AppState,
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Button, Surface } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';

import { EmptyState } from '@/components/EmptyState';
import { MedicationColorIndicator } from '@/components/MedicationColorIndicator';
import { SectionHeader } from '@/components/SectionHeader';
import { useAppTheme } from '@/components/AppThemeProvider';
import { fontFamilies } from '@/constants/theme';
import {
  getDoseHistory,
  type DoseHistoryEntry,
} from '@/src/database/doseRepository';
import { isMedicationColor } from '@/src/constants/medicationColors';
import { formatLocalDate, startOfLocalDay } from '@/src/utils/localDate';

const WEEKDAY_NAMES = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];

function formatTime(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(
    date.getMinutes()
  ).padStart(2, '0')}`;
}

function formatQuantity(value: number): string {
  return new Intl.NumberFormat('es', {
    maximumFractionDigits: 2,
  }).format(value);
}

export default function HistoryScreen() {
  const { palette } = useAppTheme();
  const [month, setMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [selectedDate, setSelectedDate] = useState(() =>
    startOfLocalDay(new Date())
  );
  const [historyLogs, setHistoryLogs] = useState<DoseHistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const requestId = useRef(0);

  const monthStart = useMemo(
    () => new Date(month.getFullYear(), month.getMonth(), 1),
    [month]
  );
  const nextMonthStart = useMemo(
    () => new Date(month.getFullYear(), month.getMonth() + 1, 1),
    [month]
  );
  const monthKey = formatLocalDate(monthStart).slice(0, 7);
  const selectedDateKey = formatLocalDate(selectedDate);

  const loadMonth = useCallback(async (): Promise<void> => {
    const request = ++requestId.current;
    setLoading(true);
    setLoadError('');

    try {
      const logs = await getDoseHistory(monthStart, nextMonthStart);
      if (request === requestId.current) setHistoryLogs(logs);
    } catch (error) {
      if (request === requestId.current) {
        setHistoryLogs([]);
        setLoadError(
          error instanceof Error
            ? error.message
            : 'No se pudo cargar el historial.'
        );
      }
    } finally {
      if (request === requestId.current) setLoading(false);
    }
  }, [monthStart, nextMonthStart]);

  useFocusEffect(
    useCallback(() => {
      const appStateSubscription = AppState.addEventListener(
        'change',
        (state) => {
          if (state === 'active') void loadMonth();
        }
      );
      void loadMonth();
      return () => {
        requestId.current += 1;
        appStateSubscription.remove();
      };
    }, [loadMonth])
  );

  const currentMonthLogs = useMemo(
    () =>
      historyLogs.filter(
        (dose) =>
          formatLocalDate(new Date(dose.scheduled_at)).slice(0, 7) === monthKey
      ),
    [historyLogs, monthKey]
  );
  const activityDateKeys = useMemo(
    () =>
      new Set(
        currentMonthLogs.map((dose) =>
          formatLocalDate(new Date(dose.scheduled_at))
        )
      ),
    [currentMonthLogs]
  );
  const selectedDateLogs = useMemo(
    () =>
      currentMonthLogs.filter(
        (dose) =>
          formatLocalDate(new Date(dose.scheduled_at)) === selectedDateKey
      ),
    [currentMonthLogs, selectedDateKey]
  );
  const calendarCells = useMemo(() => {
    const daysInMonth = new Date(
      month.getFullYear(),
      month.getMonth() + 1,
      0
    ).getDate();
    const firstWeekday = (monthStart.getDay() + 6) % 7;

    return [
      ...Array.from({ length: firstWeekday }, () => null),
      ...Array.from(
        { length: daysInMonth },
        (_, index) =>
          new Date(month.getFullYear(), month.getMonth(), index + 1)
      ),
    ];
  }, [month, monthStart]);

  function changeMonth(amount: number): void {
    const next = new Date(
      month.getFullYear(),
      month.getMonth() + amount,
      1
    );
    setMonth(next);
    setSelectedDate(next);
  }

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: palette.background }]}
      edges={['top', 'left', 'right']}
    >
      <SectionHeader title="Historial" />
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <Surface
          elevation={1}
          style={[styles.calendarCard, { backgroundColor: palette.surfaceCard }]}
        >
          <View style={styles.monthNavigation}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Mes anterior"
              onPress={() => changeMonth(-1)}
              style={styles.monthButton}
            >
              <MaterialCommunityIcons
                name="chevron-left"
                size={24}
                color={palette.textPrimary}
              />
            </Pressable>
            <Text style={[styles.monthTitle, { color: palette.textPrimary }]}>
              {new Intl.DateTimeFormat('es', {
                month: 'long',
                year: 'numeric',
              }).format(month)}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Mes siguiente"
              onPress={() => changeMonth(1)}
              style={styles.monthButton}
            >
              <MaterialCommunityIcons
                name="chevron-right"
                size={24}
                color={palette.textPrimary}
              />
            </Pressable>
          </View>
          <View style={styles.calendarGrid}>
            {WEEKDAY_NAMES.map((day, index) => (
              <Text
                key={`${day}-${index}`}
                style={[styles.weekdayLabel, { color: palette.textSecondary }]}
              >
                {day}
              </Text>
            ))}
            {calendarCells.map((date, index) => {
              if (!date) {
                return <View key={`empty-${index}`} style={styles.calendarDay} />;
              }

              const dateKey = formatLocalDate(date);
              const selected = dateKey === selectedDateKey;
              const hasActivity = activityDateKeys.has(dateKey);

              return (
                <Pressable
                  key={dateKey}
                  accessibilityRole="button"
                  accessibilityLabel={`${new Intl.DateTimeFormat('es', {
                    weekday: 'long',
                    day: 'numeric',
                    month: 'long',
                  }).format(date)}${hasActivity ? ', con tomas registradas' : ''}`}
                  accessibilityState={{ selected }}
                  onPress={() => setSelectedDate(startOfLocalDay(date))}
                  style={[
                    styles.calendarDay,
                    {
                      backgroundColor: selected
                        ? palette.primaryContainer
                        : 'transparent',
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.dayNumber,
                      {
                        color: selected
                          ? palette.onPrimaryContainer
                          : palette.textPrimary,
                      },
                    ]}
                  >
                    {date.getDate()}
                  </Text>
                  {hasActivity ? (
                    <View
                      style={[
                        styles.activityDot,
                        { backgroundColor: palette.googleGreen },
                      ]}
                    />
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        </Surface>

        <Text style={[styles.selectedDateTitle, { color: palette.textPrimary }]}>
          {new Intl.DateTimeFormat('es', {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
            year: 'numeric',
          }).format(selectedDate)}
        </Text>

        {loading ? (
          <ActivityIndicator
            color={palette.primary}
            style={styles.loadingIndicator}
          />
        ) : loadError ? (
          <View style={styles.messageContainer}>
            <Text style={[styles.message, { color: palette.textSecondary }]}>
              {loadError}
            </Text>
            <Button mode="outlined" onPress={() => void loadMonth()}>
              Reintentar
            </Button>
          </View>
        ) : selectedDateLogs.length === 0 ? (
          <EmptyState
            icon="calendar-blank-outline"
            title="No hay tomas registradas para este día."
          />
        ) : (
          <View style={styles.historyList}>
            {selectedDateLogs.map((dose) => {
              const storedColor = dose.medication_color_snapshot;
              const color =
                storedColor && isMedicationColor(storedColor)
                  ? storedColor
                  : null;
              const secondaryColor =
                dose.secondary_color_snapshot &&
                isMedicationColor(dose.secondary_color_snapshot)
                  ? dose.secondary_color_snapshot
                  : null;

              return (
                <Surface
                  key={dose.id}
                  elevation={1}
                  style={[
                    styles.historyCard,
                    { backgroundColor: palette.surfaceCard },
                  ]}
                >
                  {color ? (
                    <MedicationColorIndicator
                      color={color}
                      secondaryColor={secondaryColor}
                      size={22}
                    />
                  ) : (
                    <View
                      accessible
                      accessibilityLabel="Color del medicamento no disponible"
                      style={[
                        styles.missingColor,
                        { borderColor: palette.outline },
                      ]}
                    />
                  )}
                  <View style={styles.doseDetails}>
                    <Text
                      style={[
                        styles.medicationName,
                        { color: palette.textPrimary },
                      ]}
                    >
                      {dose.medication_name_snapshot ??
                        'Medicamento no disponible'}
                    </Text>
                    <Text
                      style={[
                        styles.doseDescription,
                        { color: palette.textSecondary },
                      ]}
                    >
                      {formatTime(new Date(dose.taken_at))}{dose.dose_amount !== null && dose.dose_unit ? ` · ${formatQuantity(dose.dose_amount)} ${dose.dose_unit}` : ''}
                    </Text>
                    {dose.dose_type ? (
                      <Text
                        style={[
                          styles.doseDescription,
                          { color: palette.textSecondary },
                        ]}
                      >
                        {dose.dose_type === 'as_needed'
                          ? 'SOS · A demanda'
                          : 'Dosis programada'}
                      </Text>
                    ) : null}
                  </View>
                </Surface>
              );
            })}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 20,
    paddingBottom: 24,
  },
  calendarCard: {
    borderRadius: 24,
    padding: 14,
    marginBottom: 22,
  },
  monthNavigation: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  monthButton: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 20,
  },
  monthTitle: {
    fontFamily: fontFamilies.semiBold,
    fontSize: 16,
    textTransform: 'capitalize',
  },
  calendarGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  weekdayLabel: {
    width: '14.2857%',
    height: 32,
    textAlign: 'center',
    textAlignVertical: 'center',
    fontFamily: fontFamilies.medium,
    fontSize: 12,
  },
  calendarDay: {
    width: '14.2857%',
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 16,
    gap: 2,
  },
  dayNumber: {
    fontFamily: fontFamilies.medium,
    fontSize: 13,
  },
  activityDot: {
    width: 4,
    height: 4,
    borderRadius: 2,
  },
  selectedDateTitle: {
    marginHorizontal: 4,
    marginBottom: 12,
    fontFamily: fontFamilies.semiBold,
    fontSize: 17,
    textTransform: 'capitalize',
  },
  loadingIndicator: {
    marginTop: 16,
  },
  messageContainer: {
    alignItems: 'center',
    gap: 12,
    padding: 20,
  },
  message: {
    fontFamily: fontFamilies.medium,
    fontSize: 14,
    textAlign: 'center',
  },
  historyList: {
    gap: 10,
  },
  historyCard: {
    minHeight: 76,
    borderRadius: 20,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  missingColor: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1,
  },
  doseDetails: {
    flex: 1,
  },
  medicationName: {
    fontFamily: fontFamilies.semiBold,
    fontSize: 15,
    lineHeight: 21,
  },
  doseDescription: {
    fontFamily: fontFamilies.regular,
    fontSize: 12,
    lineHeight: 18,
  },
});
