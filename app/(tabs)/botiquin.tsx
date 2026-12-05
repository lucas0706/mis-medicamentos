import { useCallback, useRef, useState, type ComponentProps } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Button, Surface } from 'react-native-paper';

import { EmptyState } from '@/components/EmptyState';
import { SectionHeader } from '@/components/SectionHeader';
import { useAppTheme } from '@/components/AppThemeProvider';
import { fontFamilies } from '@/constants/theme';
import {
  getAllMedications,
  type Medication,
  type MedicationColor,
  type MedicationForm,
  type MedicationFrequency,
} from '@/src/database/medicationRepository';
import {
  getSchedulesForMedication,
  type MedicationSchedule,
} from '@/src/database/scheduleRepository';

const FORM_LABELS: Record<MedicationForm, string> = {
  tablet: 'Comprimido',
  oval: 'Ovalado',
  capsule: 'Cápsula',
  drops: 'Gotas',
  syrup: 'Líquido',
  sachet: 'Sobre',
};

const FORM_ICONS: Record<
  MedicationForm,
  ComponentProps<typeof MaterialCommunityIcons>['name']
> = {
  tablet: 'pill',
  oval: 'pill',
  capsule: 'pill',
  drops: 'eyedropper',
  syrup: 'bottle-tonic-outline',
  sachet: 'package-variant-closed',
};

const FREQUENCY_LABELS: Record<MedicationFrequency, string> = {
  daily: 'Diaria',
  interval: 'Cada X horas',
  specific_days: 'Días específicos',
  as_needed: 'A demanda (SOS)',
};

const PILL_COLORS: Record<MedicationColor, string> = {
  white: '#FFFFFF',
  blue: '#A8C7FA',
  green: '#34A853',
  red: '#EA4335',
  yellow: '#FBBC05',
  purple: '#AF52DE',
};

const WEEKDAYS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];

interface MedicationCardData {
  medication: Medication;
  schedules: MedicationSchedule[];
}

function formatTime(schedule: MedicationSchedule): string {
  return `${String(schedule.hour).padStart(2, '0')}:${String(
    schedule.minute
  ).padStart(2, '0')}`;
}

function formatScheduleSummary(
  medication: Medication,
  schedules: MedicationSchedule[]
): string {
  if (medication.frequency_type === 'as_needed') {
    const template = schedules.find((schedule) => schedule.enabled === 0);
    return template
      ? `${FREQUENCY_LABELS.as_needed} · ${formatQuantity(
          template.dose_amount
        )} ${template.dose_unit} · ${formatQuantity(
          template.units_per_dose
        )} unidades por toma`
      : FREQUENCY_LABELS.as_needed;
  }

  const activeSchedules = schedules.filter(
    (schedule) => schedule.enabled === 1
  );
  if (activeSchedules.length === 0) return 'Sin horarios activos';

  if (medication.frequency_type === 'interval') {
    const interval =
      medication.interval_hours === null
        ? 'Intervalo sin configurar'
        : `Cada ${medication.interval_hours} h`;
    return `${interval} · desde ${formatTime(activeSchedules[0])}`;
  }

  if (medication.frequency_type === 'specific_days') {
    return activeSchedules
      .map((schedule) => {
        const day =
          schedule.weekday === null ? '?' : WEEKDAYS[schedule.weekday - 1];
        return `${day} ${formatTime(schedule)}`;
      })
      .join(' · ');
  }

  return `${FREQUENCY_LABELS.daily} · ${activeSchedules
    .map(formatTime)
    .join(', ')}`;
}

function formatQuantity(value: number): string {
  return new Intl.NumberFormat('es', {
    maximumFractionDigits: 2,
  }).format(value);
}

export default function MedicineCabinetScreen() {
  const { palette } = useAppTheme();
  const [medications, setMedications] = useState<MedicationCardData[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const requestId = useRef(0);

  const loadInventory = useCallback(async () => {
    const request = ++requestId.current;
    setLoading(true);
    setLoadError('');

    try {
      const records = await getAllMedications();
      const schedules = await Promise.all(
        records.map((medication) => getSchedulesForMedication(medication.id))
      );
      if (request === requestId.current) {
        setMedications(
          records.map((medication, index) => ({
            medication,
            schedules: schedules[index],
          }))
        );
      }
    } catch (error) {
      if (request === requestId.current) {
        setLoadError(
          error instanceof Error
            ? error.message
            : 'No se pudo cargar el botiquín.'
        );
      }
    } finally {
      if (request === requestId.current) setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadInventory();
      return () => {
        requestId.current += 1;
      };
    }, [loadInventory])
  );

  function openNewMedication(): void {
    router.push('/medicamento/nuevo');
  }

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: palette.background }]}
      edges={['top', 'left', 'right']}
    >
      <SectionHeader title="Botiquín" />
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <Button
          mode="contained"
          icon="plus"
          onPress={openNewMedication}
          style={styles.addButton}
          contentStyle={styles.addButtonContent}
        >
          Agregar medicamento
        </Button>

        {loading ? (
          <ActivityIndicator
            style={styles.loading}
            color={palette.primary}
            accessibilityLabel="Cargando botiquín"
          />
        ) : loadError ? (
          <View style={styles.messageContainer}>
            <Text style={[styles.message, { color: palette.textSecondary }]}>
              {loadError}
            </Text>
            <Button
              mode="outlined"
              onPress={() => void loadInventory()}
            >
              Reintentar
            </Button>
          </View>
        ) : medications.length === 0 ? (
          <View style={styles.emptyState}>
            <EmptyState
              icon="pill"
              title="Todavía no agregaste medicamentos."
            />
            <Text style={[styles.emptyHint, { color: palette.textSecondary }]}>
              Usa el botón para registrar tu primer medicamento.
            </Text>
          </View>
        ) : (
          <View style={styles.medicationList}>
            {medications.map(({ medication, schedules }) => {
              const lowStock =
                medication.stock_quantity <= medication.low_stock_threshold;

              return (
                <Surface
                  key={medication.id}
                  elevation={1}
                  style={[
                    styles.medicationCard,
                    { backgroundColor: palette.surfaceCard },
                  ]}
                >
                  <View style={styles.cardHeader}>
                    <View
                      style={[
                        styles.iconContainer,
                        { backgroundColor: palette.surfaceContainer },
                      ]}
                    >
                      <MaterialCommunityIcons
                        name={FORM_ICONS[medication.form]}
                        size={24}
                        color={PILL_COLORS[medication.color]}
                      />
                    </View>
                    <View style={styles.medicationDetails}>
                      <Text
                        style={[
                          styles.medicationName,
                          { color: palette.textPrimary },
                        ]}
                      >
                        {medication.name}
                      </Text>
                      <Text
                        style={[
                          styles.medicationDosage,
                          { color: palette.textSecondary },
                        ]}
                      >
                        {medication.dosage}
                      </Text>
                    </View>
                  </View>
                  <Text
                    style={[
                      styles.metadata,
                      { color: palette.textSecondary },
                    ]}
                  >
                    {FORM_LABELS[medication.form]} ·{' '}
                    {formatScheduleSummary(medication, schedules)}
                  </Text>
                  {medication.active === 0 ? (
                    <Text
                      style={[
                        styles.metadata,
                        { color: palette.textSecondary },
                      ]}
                    >
                      Inactivo
                    </Text>
                  ) : null}
                  <View
                    style={[
                      styles.stockBadge,
                      {
                        backgroundColor: lowStock
                          ? palette.warningBackground
                          : palette.surfaceContainer,
                      },
                    ]}
                  >
                    <MaterialCommunityIcons
                      name={
                        lowStock ? 'alert-circle-outline' : 'package-variant'
                      }
                      size={16}
                      color={
                        lowStock ? palette.warningText : palette.textSecondary
                      }
                    />
                    <Text
                      style={[
                        styles.stockText,
                        {
                          color: lowStock
                            ? palette.warningText
                            : palette.textSecondary,
                        },
                      ]}
                    >
                      {formatQuantity(medication.stock_quantity)} unidades
                      {lowStock ? ' · Stock bajo' : ' disponibles'}
                    </Text>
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
  addButton: {
    marginBottom: 16,
    borderRadius: 18,
  },
  addButtonContent: {
    minHeight: 48,
  },
  loading: {
    marginTop: 32,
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
  emptyState: {
    gap: 12,
    marginTop: 8,
  },
  emptyHint: {
    fontFamily: fontFamilies.regular,
    fontSize: 13,
    textAlign: 'center',
  },
  medicationList: {
    gap: 12,
  },
  medicationCard: {
    padding: 16,
    borderRadius: 24,
    gap: 10,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  iconContainer: {
    width: 48,
    height: 48,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  medicationDetails: {
    flex: 1,
  },
  medicationName: {
    fontFamily: fontFamilies.semiBold,
    fontSize: 16,
    lineHeight: 22,
  },
  medicationDosage: {
    fontFamily: fontFamilies.medium,
    fontSize: 13,
    lineHeight: 19,
  },
  metadata: {
    fontFamily: fontFamilies.regular,
    fontSize: 13,
    lineHeight: 19,
  },
  stockBadge: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
  },
  stockText: {
    fontFamily: fontFamilies.medium,
    fontSize: 12,
  },
});
