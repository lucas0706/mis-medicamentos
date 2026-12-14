import {
  useCallback,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from 'react';
import {
  AppState,
  Alert,
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Button, FAB, IconButton, Snackbar, Surface } from 'react-native-paper';

import { EmptyState } from '@/components/EmptyState';
import { MedicationColorIndicator } from '@/components/MedicationColorIndicator';
import { ProgressRing } from '@/components/ProgressRing';
import { SectionHeader } from '@/components/SectionHeader';
import { useAppTheme } from '@/components/AppThemeProvider';
import { ExactAlarmPermissionBanner } from '@/components/ExactAlarmPermission';
import { fontFamilies } from '@/constants/theme';
import { MEDICATION_COLOR_OPTIONS } from '@/src/constants/medicationColors';
import {
  getAllMedications,
  getActiveMedications,
  type Medication,
  type MedicationForm,
} from '@/src/database/medicationRepository';
import {
  getDoseLogsForRange,
  getDoseById,
  markDoseTaken,
  recordAsNeededDose,
  markDoseSkipped,
  restoreDoseToPending,
  undoDoseTaken,
  type DoseLog,
} from '@/src/database/doseRepository';
import {
  getAsNeededDoseTemplate,
  type MedicationSchedule,
} from '@/src/database/scheduleRepository';
import { generateDoseLogsForRange } from '@/src/services/scheduleEngine';
import {
  addLocalDays,
  formatLocalDate,
  startOfLocalDay,
  startOfLocalWeek,
} from '@/src/utils/localDate';
import { getVisibleScheduledDoses } from '@/src/utils/reminderVisibility';
import { addMedicationNotificationActionListener } from '@/src/services/notificationActions';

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

const WEEKDAY_NAMES = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];

interface AsNeededMedication {
  medication: Medication;
  doseTemplate: MedicationSchedule | null;
}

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

export default function TodayScreen() {
  const { palette } = useAppTheme();
  const [selectedDate, setSelectedDate] = useState(() =>
    startOfLocalDay(new Date())
  );
  const [doseLogs, setDoseLogs] = useState<DoseLog[]>([]);
  const [medications, setMedications] = useState<Medication[]>([]);
  const [activeAsNeeded, setActiveAsNeeded] = useState<AsNeededMedication[]>(
    []
  );
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const requestId = useRef(0);
  const [busyDoseId, setBusyDoseId] = useState<string | null>(null);
  const [busySosMedicationId, setBusySosMedicationId] = useState<string | null>(
    null
  );
  const [feedback, setFeedback] = useState('');

  const selectedDateKey = formatLocalDate(selectedDate);
  const todayKey = formatLocalDate(startOfLocalDay(new Date()));
  const weekStart = useMemo(
    () => startOfLocalWeek(selectedDate),
    [selectedDate]
  );
  const weekDays = useMemo(
    () => Array.from({ length: 7 }, (_, index) => addLocalDays(weekStart, index)),
    [weekStart]
  );

  const loadDay = useCallback(async (): Promise<void> => {
    const request = ++requestId.current;
    setLoading(true);
    setLoadError('');

    try {
      const weekEnd = addLocalDays(weekStart, 6);
      const currentDate = formatLocalDate(new Date());
      await generateDoseLogsForRange(weekStart, weekEnd, {
        updateExistingPending: false,
      });
      const [logs, allMedications, activeMedications] = await Promise.all([
        getDoseLogsForRange(weekStart, addLocalDays(weekEnd, 1)),
        getAllMedications(),
        getActiveMedications(),
      ]);
      const sosMedications = activeMedications.filter(
        (medication) =>
          medication.frequency_type === 'as_needed' &&
          (!medication.start_date || medication.start_date <= currentDate) &&
          (!medication.end_date || medication.end_date >= currentDate)
      );
      const templates = await Promise.all(
        sosMedications.map((medication) =>
          getAsNeededDoseTemplate(medication.id)
        )
      );

      if (request !== requestId.current) return;
      setDoseLogs(logs);
      setMedications(allMedications);
      setActiveAsNeeded(
        sosMedications.map((medication, index) => ({
          medication,
          doseTemplate: templates[index],
        }))
      );
    } catch (error) {
      if (request === requestId.current) {
        setLoadError(
          error instanceof Error
            ? error.message
            : 'No se pudieron cargar las tomas de este día.'
        );
      }
    } finally {
      if (request === requestId.current) setLoading(false);
    }
  }, [weekStart]);

  useFocusEffect(
    useCallback(() => {
      const appStateSubscription = AppState.addEventListener(
        'change',
        (state) => {
          if (state === 'active') void loadDay();
        }
      );
      const notificationActionSubscription =
        addMedicationNotificationActionListener(() => {
          void loadDay();
        });
      void loadDay();
      return () => {
        requestId.current += 1;
        appStateSubscription.remove();
        notificationActionSubscription();
      };
    }, [loadDay])
  );

  const medicationById = useMemo(
    () => new Map(medications.map((medication) => [medication.id, medication])),
    [medications]
  );
  const selectedDoseLogs = useMemo(
    () =>
      doseLogs.filter(
        (dose) =>
          formatLocalDate(new Date(dose.scheduled_at)) === selectedDateKey
      ),
    [doseLogs, selectedDateKey]
  );
  const scheduledDoses = useMemo(
    () => getVisibleScheduledDoses(selectedDoseLogs, medicationById),
    [selectedDoseLogs, medicationById]
  );
  const sosLogs = useMemo(
    () =>
      selectedDoseLogs.filter(
        (dose) =>
          dose.medication_id !== null &&
          medicationById.get(dose.medication_id)?.frequency_type === 'as_needed'
      ),
    [selectedDoseLogs, medicationById]
  );
  const completedScheduledDateKeys = useMemo(() => {
    const dailyStatus = new Map<string, { total: number; taken: number }>();
    const todayDateKey = formatLocalDate(new Date());

    for (const dose of getVisibleScheduledDoses(doseLogs, medicationById)) {
      const dateKey = formatLocalDate(new Date(dose.scheduled_at));
      if (dateKey > todayDateKey) continue;

      const status = dailyStatus.get(dateKey) ?? { total: 0, taken: 0 };
      status.total += 1;
      if (dose.status === 'taken') status.taken += 1;
      dailyStatus.set(dateKey, status);
    }

    return new Set(
      Array.from(dailyStatus, ([dateKey, status]) =>
        status.total > 0 && status.taken === status.total ? dateKey : null
      ).filter((dateKey): dateKey is string => dateKey !== null)
    );
  }, [doseLogs, medicationById]);
  const doseGroups = useMemo(() => {
    const groups = new Map<string, DoseLog[]>();

    for (const dose of scheduledDoses) {
      const time = formatTime(new Date(dose.scheduled_at));
      const group = groups.get(time) ?? [];
      group.push(dose);
      groups.set(time, group);
    }

    return Array.from(groups, ([time, doses]) => ({ time, doses }));
  }, [scheduledDoses]);

  const takenCount = scheduledDoses.filter(
    (dose) => dose.status === 'taken'
  ).length;
  const skippedCount = scheduledDoses.filter(
    (dose) => dose.status === 'skipped'
  ).length;
  const hasCurrentData = !loading && !loadError;
  const allScheduledRemindersDisabled =
    medications.some(
      (medication) =>
        medication.active === 1 &&
        medication.frequency_type !== 'as_needed' &&
        medication.frequency_type !== 'once'
    ) &&
    medications
      .filter(
        (medication) =>
          medication.active === 1 &&
          medication.frequency_type !== 'as_needed'
      )
      .every((medication) => medication.reminders_enabled !== 1);
  const progress =
    !hasCurrentData || scheduledDoses.length === 0
      ? null
      : takenCount / scheduledDoses.length;
  const progressTitle = loading
    ? 'Cargando tomas…'
    : loadError
      ? 'No se pudo cargar el progreso'
      : scheduledDoses.length === 0
        ? 'Sin dosis programadas'
        : takenCount === scheduledDoses.length
          ? 'Todas las dosis completadas'
          : `${takenCount} de ${scheduledDoses.length} tomadas`;
  const progressCaption = loading
    ? 'Consultando los registros guardados.'
    : loadError
      ? 'Reintenta para consultar los datos actuales.'
      : scheduledDoses.length === 0
        ? 'No hay tomas programadas para este día.'
        : `${Math.round((progress ?? 0) * 100)}% del día${
            skippedCount > 0 ? ` · ${skippedCount} omitidas` : ''
          }`;

  function updateDoseLog(updatedDose: DoseLog): void {
    setDoseLogs((current) => {
      const exists = current.some((dose) => dose.id === updatedDose.id);
      return exists
        ? current.map((dose) =>
            dose.id === updatedDose.id ? updatedDose : dose
          )
        : [...current, updatedDose];
    });
  }

  async function changeDoseStatus(dose: DoseLog): Promise<void> {
    setBusyDoseId(dose.id);

    if (dose.status === 'taken') {
      updateDoseLog({
        ...dose,
        status: 'pending',
        taken_at: null,
        stock_deducted: 0,
      });
    }

    try {
      if (dose.status === 'taken') {
        await undoDoseTaken(dose.id);
      } else {
        await markDoseTaken(dose.id);
      }
      const updatedDose = await getDoseById(dose.id);
      if (!updatedDose) {
        throw new Error('No se pudo recuperar el registro actualizado.');
      }
      updateDoseLog(updatedDose);
      setFeedback(
        updatedDose.status === 'taken'
          ? 'Toma registrada.'
          : 'Toma deshecha y stock restituido.'
      );
    } catch (error) {
      let updatedDose: DoseLog | null = null;
      let refreshErrorMessage: string | null = null;
      try {
        updatedDose = await getDoseById(dose.id);
        if (updatedDose) updateDoseLog(updatedDose);
      } catch (refreshError) {
        refreshErrorMessage =
          refreshError instanceof Error
            ? refreshError.message
            : 'Error desconocido.';
      }
      if (!updatedDose) updateDoseLog(dose);

      if (updatedDose?.status === 'taken' && dose.status !== 'taken') {
        setFeedback(
          'La toma quedó registrada, pero hubo un problema actualizando su recordatorio.'
        );
      } else if (updatedDose?.status === 'pending' && dose.status === 'taken') {
        setFeedback(
          'La toma se deshizo, pero hubo un problema actualizando su recordatorio.'
        );
      } else {
        setFeedback(
          refreshErrorMessage
            ? `No se pudo confirmar el estado actualizado: ${refreshErrorMessage}`
            : error instanceof Error
              ? error.message
              : 'No se pudo actualizar el estado de la toma.'
        );
      }
    }

    setBusyDoseId(null);
  }

  async function changeDoseSkipped(
    dose: DoseLog,
    restore: boolean
  ): Promise<void> {
    setBusyDoseId(dose.id);

    try {
      if (restore) {
        await restoreDoseToPending(dose.id);
      } else {
        await markDoseSkipped(dose.id);
      }

      const updatedDose = await getDoseById(dose.id);
      if (!updatedDose) {
        throw new Error('No se pudo recuperar el registro actualizado.');
      }

      updateDoseLog(updatedDose);
      setFeedback(
        restore
          ? 'Toma restaurada. Volvió a quedar pendiente.'
          : 'Toma omitida. Su recordatorio fue cancelado.'
      );
    } catch (error) {
      let updatedDose: DoseLog | null = null;
      try {
        updatedDose = await getDoseById(dose.id);
        if (updatedDose) updateDoseLog(updatedDose);
      } catch {
        // Se conserva el estado local si tampoco se puede consultar SQLite.
      }

      if (updatedDose?.status === (restore ? 'pending' : 'skipped')) {
        setFeedback(
          restore
            ? 'La toma quedó pendiente, pero hubo un problema al sincronizar su recordatorio.'
            : 'La toma quedó omitida, pero hubo un problema al cancelar su recordatorio.'
        );
      } else {
        setFeedback(
          error instanceof Error
            ? error.message
            : 'No se pudo actualizar el estado de la toma.'
        );
      }
    } finally {
      setBusyDoseId(null);
    }
  }

  function requestDoseSkipped(dose: DoseLog): void {
    Alert.alert(
      'Omitir toma',
      '¿Querés marcar esta dosis como omitida? Su recordatorio será cancelado.',
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Omitir toma',
          style: 'destructive',
          onPress: () => void changeDoseSkipped(dose, false),
        },
      ]
    );
  }

  function getStockWarning(
    medication: Medication,
    unitsRequired: number
  ): string | null {
    if (medication.track_stock !== 1) return null;

    const available = Math.max(medication.stock_quantity, 0);
    if (available === 0) {
      return 'El stock está agotado. Podés registrar la toma igualmente; no se descontarán unidades.';
    }
    if (available < unitsRequired) {
      return `Stock insuficiente: hay ${formatQuantity(
        available
      )} unidades y la toma requiere ${formatQuantity(
        unitsRequired
      )}. Si continuás, se descontarán solo las unidades disponibles.`;
    }

    return null;
  }

  function requestScheduledDoseTaken(dose: DoseLog): void {
    const medication = dose.medication_id
      ? medicationById.get(dose.medication_id)
      : undefined;
    if (!medication) return;
    const warning = getStockWarning(medication, dose.units_per_dose);

    if (!warning) {
      void changeDoseStatus(dose);
      return;
    }

    Alert.alert('Aviso de stock', warning, [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Registrar toma',
        onPress: () => void changeDoseStatus(dose),
      },
    ]);
  }

  async function registerAsNeededDose(
    medication: AsNeededMedication
  ): Promise<void> {
    if (selectedDateKey !== todayKey) {
      setFeedback('Las tomas de uso ocasional se registran en la fecha actual.');
      return;
    }

    const template = medication.doseTemplate;
    if (!template) {
      setFeedback('Este medicamento de uso ocasional no tiene una dosis configurada.');
      return;
    }

    setBusySosMedicationId(medication.medication.id);
    try {
      const doseId = await recordAsNeededDose(medication.medication.id, {
        dose_amount: template.dose_amount,
        dose_unit: template.dose_unit,
        units_per_dose: template.units_per_dose ?? 1,
      });
      const dose = await getDoseById(doseId);
      if (!dose) {
        throw new Error('La toma se guardó, pero no pudo recuperarse.');
      }
      updateDoseLog(dose);
      setFeedback('Toma ocasional registrada.');
    } catch (error) {
      setFeedback(
        error instanceof Error
          ? error.message
          : 'No se pudo registrar la toma ocasional.'
      );
    }

    setBusySosMedicationId(null);
  }

  function requestAsNeededDose(medication: AsNeededMedication): void {
    const template = medication.doseTemplate;
    const warning = template
      ? getStockWarning(
          medication.medication,
          template.units_per_dose
        )
      : null;

    if (!warning) {
      void registerAsNeededDose(medication);
      return;
    }

    Alert.alert('Aviso de stock', warning, [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Registrar toma',
        onPress: () => void registerAsNeededDose(medication),
      },
    ]);
  }

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: palette.background }]}
      edges={['top', 'left', 'right']}
    >
      <SectionHeader
        title={
          selectedDateKey === todayKey
            ? `Hoy, ${new Intl.DateTimeFormat('es', {
                day: 'numeric',
                month: 'long',
              }).format(selectedDate)}`
            : new Intl.DateTimeFormat('es', {
                weekday: 'short',
                day: 'numeric',
                month: 'short',
              }).format(selectedDate)
        }
        rightAccessory={
          <IconButton
            icon="cog-outline"
            accessibilityLabel="Abrir ajustes"
            onPress={() => router.push('/ajustes')}
          />
        }
      />
      <ExactAlarmPermissionBanner />
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.weekHeader}>
          <Text style={[styles.monthTitle, { color: palette.textPrimary }]}>
            {new Intl.DateTimeFormat('es', {
              month: 'long',
              year: 'numeric',
            }).format(selectedDate)}
          </Text>
          {selectedDateKey !== todayKey ? (
            <Button
              compact
              mode="text"
              onPress={() => setSelectedDate(startOfLocalDay(new Date()))}
            >
              Hoy
            </Button>
          ) : null}
        </View>
        <View style={styles.weekRow}>
          {weekDays.map((date) => {
            const dateKey = formatLocalDate(date);
            const selected = dateKey === selectedDateKey;
            const weekday = (date.getDay() + 6) % 7;
            const dayComplete =
              dateKey <= todayKey && completedScheduledDateKeys.has(dateKey);
            const accessibilityLabel = new Intl.DateTimeFormat('es', {
              weekday: 'long',
              day: 'numeric',
              month: 'long',
            }).format(date);

            return (
              <Pressable
                key={dateKey}
                accessibilityRole="button"
                accessibilityLabel={
                  dayComplete
                    ? `${accessibilityLabel}, todas las dosis tomadas`
                    : accessibilityLabel
                }
                accessibilityState={{ selected }}
                onPress={() => setSelectedDate(startOfLocalDay(date))}
                style={[
                  styles.dayButton,
                  {
                    backgroundColor: selected
                      ? palette.primaryContainer
                      : 'transparent',
                  },
                ]}
              >
                <Text
                  style={[
                    styles.weekdayLabel,
                    {
                      color: selected
                        ? palette.onPrimaryContainer
                        : palette.textSecondary,
                    },
                  ]}
                >
                  {WEEKDAY_NAMES[weekday]}
                </Text>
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
                {dayComplete ? (
                  <MaterialCommunityIcons
                    name="check-bold"
                    size={11}
                    color={palette.googleGreen}
                  />
                ) : null}
              </Pressable>
            );
          })}
        </View>

        <Surface
          elevation={1}
          style={[styles.progressCard, { backgroundColor: palette.surfaceCard }]}
        >
          <ProgressRing progress={progress} />
          <View style={styles.progressDescription}>
            <Text
              style={[
                styles.progressTitle,
                { color: palette.textPrimary },
              ]}
            >
              {progressTitle}
            </Text>
            <Text
              style={[
                styles.progressCaption,
                { color: palette.textSecondary },
              ]}
            >
              {progressCaption}
            </Text>
          </View>
        </Surface>

        <Text style={[styles.sectionTitle, { color: palette.textSecondary }]}>
          Tomas programadas
        </Text>
        {loading ? (
          <ActivityIndicator color={palette.primary} />
        ) : loadError ? (
          <View style={styles.messageContainer}>
            <Text style={[styles.message, { color: palette.textSecondary }]}>
              {loadError}
            </Text>
            <Button
              mode="outlined"
              onPress={() => void loadDay()}
            >
              Reintentar
            </Button>
          </View>
        ) : scheduledDoses.length === 0 ? (
          <EmptyState
            icon="calendar-blank-outline"
            title={
              allScheduledRemindersDisabled
                ? 'Sin recordatorios para este día'
                : 'No hay dosis programadas para este día.'
            }
          />
        ) : (
          <View style={styles.groups}>
            {doseGroups.map((group) => (
              <View key={group.time} style={styles.group}>
                <Text
                  style={[
                    styles.groupTitle,
                    { color: palette.textSecondary },
                  ]}
                >
                  {group.time}
                </Text>
                {group.doses.map((dose) => {
                  const medication = dose.medication_id
                    ? medicationById.get(dose.medication_id)
                    : undefined;
                  if (!medication) return null;

                  const isTaken = dose.status === 'taken';
                  const statusLabel =
                    isTaken
                      ? `Tomada${dose.taken_at ? ` · ${formatTime(new Date(dose.taken_at))}` : ''}`
                      : dose.status === 'skipped'
                        ? 'Omitida'
                        : 'Pendiente';

                  return (
                    <Surface
                      key={dose.id}
                      elevation={1}
                      style={[
                        styles.doseCard,
                        {
                          backgroundColor: isTaken
                            ? palette.surfaceContainer
                            : palette.surfaceCard,
                        },
                      ]}
                    >
                      <View style={styles.doseCardHeader}>
                        <View
                          style={[
                            styles.medicationIconStack,
                            { opacity: isTaken ? 0.4 : 1 },
                          ]}
                        >
                          <View
                            style={[
                              styles.doseIcon,
                              {
                                backgroundColor: isTaken
                                  ? palette.surfaceVariant
                                  : palette.surfaceContainer,
                              },
                            ]}
                          >
                            <MaterialCommunityIcons
                              name={FORM_ICONS[medication.form]}
                              size={22}
                              color={
                                isTaken
                                  ? palette.outline
                                  : MEDICATION_COLOR_OPTIONS[
                                      medication.color
                                    ].hex
                              }
                            />
                          </View>
                          <MedicationColorIndicator
                            color={medication.color}
                            secondaryColor={medication.secondary_color}
                            size={18}
                            style={styles.colorBadge}
                          />
                        </View>
                        <View style={styles.doseDetails}>
                          <Text
                            style={[
                              styles.medicationName,
                              {
                                color: isTaken
                                  ? palette.textSecondary
                                  : palette.textPrimary,
                              },
                              isTaken && styles.takenMedicationName,
                            ]}
                          >
                            {medication.name}
                          </Text>
                          <Text
                            style={[
                              styles.doseDescription,
                              {
                                color: isTaken
                                  ? palette.outline
                                  : palette.textSecondary,
                              },
                            ]}
                          >
                            {dose.dose_amount !== null && dose.dose_unit ? `${formatQuantity(dose.dose_amount)} ${dose.dose_unit} · ` : ''}{formatQuantity(dose.units_per_dose ?? 1)} unidades de inventario
                          </Text>
                          <Text
                            style={[
                              styles.doseDescription,
                              {
                                color: isTaken
                                  ? palette.outline
                                  : palette.textSecondary,
                              },
                            ]}
                          >
                            {FORM_LABELS[medication.form]} · {statusLabel}
                          </Text>
                        </View>
                      </View>
                      {dose.status === 'pending' ? (
                        <View style={styles.doseActions}>
                          <Button
                            mode="contained-tonal"
                            icon="check"
                            onPress={() => requestScheduledDoseTaken(dose)}
                            loading={busyDoseId === dose.id}
                            disabled={busyDoseId !== null}
                            style={styles.doseActionButton}
                            compact
                          >
                            Marcar tomada
                          </Button>
                          <Button
                            mode="outlined"
                            icon="skip-next"
                            onPress={() => requestDoseSkipped(dose)}
                            disabled={busyDoseId !== null}
                            style={styles.doseActionButton}
                            compact
                          >
                            Omitir
                          </Button>
                        </View>
                      ) : dose.status === 'taken' ? (
                        <Button
                          mode="text"
                          icon="undo"
                          onPress={() => void changeDoseStatus(dose)}
                          loading={busyDoseId === dose.id}
                          disabled={busyDoseId !== null}
                        >
                          Deshacer
                        </Button>
                      ) : (
                        <Button
                          mode="text"
                          icon="restore"
                          onPress={() => void changeDoseSkipped(dose, true)}
                          loading={busyDoseId === dose.id}
                          disabled={busyDoseId !== null}
                        >
                          Restaurar toma
                        </Button>
                      )}
                    </Surface>
                  );
                })}
              </View>
            ))}
          </View>
        )}

        {hasCurrentData && activeAsNeeded.length > 0 ? (
          <>
            <Text
              style={[styles.sectionTitle, { color: palette.textSecondary }]}
            >
              Medicamentos de uso ocasional
            </Text>
            <View style={styles.groups}>
              {activeAsNeeded.map((item) => {
                const latestLog = sosLogs
                  .filter(
                    (dose) => dose.medication_id === item.medication.id
                  )
                  .sort((a, b) =>
                    (b.taken_at ?? b.scheduled_at).localeCompare(
                      a.taken_at ?? a.scheduled_at
                    )
                  )[0];

                return (
                  <Surface
                    key={item.medication.id}
                    elevation={1}
                    style={[
                      styles.doseCard,
                      { backgroundColor: palette.surfaceCard },
                    ]}
                  >
                    <View style={styles.doseCardHeader}>
                      <View style={styles.medicationIconStack}>
                        <View
                          style={[
                            styles.doseIcon,
                            { backgroundColor: palette.surfaceContainer },
                          ]}
                        >
                          <MaterialCommunityIcons
                            name={FORM_ICONS[item.medication.form]}
                            size={22}
                            color={
                              MEDICATION_COLOR_OPTIONS[
                                item.medication.color
                              ].hex
                            }
                          />
                        </View>
                        <MedicationColorIndicator
                          color={item.medication.color}
                          secondaryColor={item.medication.secondary_color}
                          size={18}
                          style={styles.colorBadge}
                        />
                      </View>
                      <View style={styles.doseDetails}>
                        <Text
                          style={[
                            styles.medicationName,
                            { color: palette.textPrimary },
                          ]}
                        >
                          {item.medication.name}
                        </Text>
                        <Text
                          style={[
                            styles.doseDescription,
                            { color: palette.textSecondary },
                          ]}
                        >
                          {item.medication.dosage ? `${item.medication.dosage} · ` : ''}{FORM_LABELS[item.medication.form]}
                        </Text>
                        {item.doseTemplate ? (
                          <Text
                            style={[
                              styles.doseDescription,
                              { color: palette.textSecondary },
                            ]}
                          >
                            Dosis habitual: {item.doseTemplate.dose_amount !== null && item.doseTemplate.dose_unit
                              ? `${formatQuantity(item.doseTemplate.dose_amount)} ${item.doseTemplate.dose_unit} · `
                              : ''}{formatQuantity(item.doseTemplate.units_per_dose ?? 1)} unidades por toma
                          </Text>
                        ) : null}
                        <Text
                          style={[
                            styles.doseDescription,
                            { color: palette.textSecondary },
                          ]}
                        >
                          {latestLog?.taken_at
                            ? `Registrada a las ${formatTime(
                                new Date(latestLog.taken_at)
                              )}`
                            : item.doseTemplate
                              ? 'Sin tomas ocasionales registradas este día.'
                              : 'Falta configurar la dosis de uso ocasional.'}
                        </Text>
                      </View>
                    </View>
                    <Button
                      mode="contained-tonal"
                      icon="plus"
                      onPress={() => requestAsNeededDose(item)}
                      loading={busySosMedicationId === item.medication.id}
                      disabled={
                        busySosMedicationId !== null ||
                        busyDoseId !== null ||
                        !item.doseTemplate ||
                        selectedDateKey !== todayKey
                      }
                    >
                      Registrar toma
                    </Button>
                    {selectedDateKey !== todayKey ? (
                      <Text
                        style={[
                          styles.doseDescription,
                          { color: palette.textSecondary },
                        ]}
                      >
                        Las tomas ocasionales se registran en la fecha actual.
                      </Text>
                    ) : null}
                  </Surface>
                );
              })}
            </View>
          </>
        ) : null}
      </ScrollView>
      <FAB
        icon="plus"
        label="Agregar medicamento"
        accessibilityLabel="Agregar medicamento"
        mode="elevated"
        color={palette.onPrimary}
        style={[styles.addMedicationFab, { backgroundColor: palette.primary }]}
        onPress={() => router.push('/medicamento/nuevo')}
      />
      <Snackbar
        visible={Boolean(feedback)}
        onDismiss={() => setFeedback('')}
        duration={Snackbar.DURATION_LONG}
        action={{ label: 'Cerrar', onPress: () => setFeedback('') }}
      >
        {feedback}
      </Snackbar>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 20,
    paddingBottom: 96,
  },
  addMedicationFab: {
    position: 'absolute',
    right: 16,
    bottom: 16,
  },
  weekHeader: {
    minHeight: 38,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  monthTitle: {
    fontFamily: fontFamilies.semiBold,
    fontSize: 15,
    textTransform: 'capitalize',
  },
  weekRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 20,
  },
  dayButton: {
    minWidth: 40,
    height: 58,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 18,
    gap: 3,
  },
  weekdayLabel: {
    fontFamily: fontFamilies.medium,
    fontSize: 11,
  },
  dayNumber: {
    fontFamily: fontFamilies.semiBold,
    fontSize: 14,
  },
  progressCard: {
    minHeight: 132,
    borderRadius: 28,
    padding: 20,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 20,
    marginBottom: 20,
  },
  progressDescription: {
    flex: 1,
    gap: 4,
  },
  progressTitle: {
    fontFamily: fontFamilies.semiBold,
    fontSize: 16,
    lineHeight: 22,
  },
  progressCaption: {
    fontFamily: fontFamilies.regular,
    fontSize: 13,
    lineHeight: 18,
  },
  sectionTitle: {
    marginHorizontal: 4,
    marginBottom: 10,
    fontFamily: fontFamilies.bold,
    fontSize: 13,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  groups: {
    gap: 12,
    marginBottom: 20,
  },
  group: {
    gap: 8,
  },
  groupTitle: {
    marginHorizontal: 4,
    fontFamily: fontFamilies.bold,
    fontSize: 14,
  },
  doseCard: {
    padding: 14,
    borderRadius: 22,
    gap: 10,
  },
  doseActions: {
    flexDirection: 'row',
    gap: 8,
  },
  doseActionButton: {
    flex: 1,
  },
  doseCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  doseIcon: {
    width: 44,
    height: 44,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  medicationIconStack: {
    position: 'relative',
  },
  colorBadge: {
    position: 'absolute',
    right: -4,
    bottom: -3,
  },
  doseDetails: {
    flex: 1,
  },
  medicationName: {
    fontFamily: fontFamilies.semiBold,
    fontSize: 15,
    lineHeight: 21,
  },
  takenMedicationName: {
    textDecorationLine: 'line-through',
  },
  doseDescription: {
    fontFamily: fontFamilies.regular,
    fontSize: 12,
    lineHeight: 18,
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
});
