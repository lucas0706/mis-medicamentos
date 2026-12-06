import { useCallback, useRef, useState, type ComponentProps } from 'react';
import {
  ActivityIndicator,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import {
  Button,
  Dialog,
  HelperText,
  Portal,
  Snackbar,
  Surface,
  FAB,
  TextInput as PaperTextInput,
} from 'react-native-paper';

import { MedicationColorIndicator } from '@/components/MedicationColorIndicator';
import { SectionHeader } from '@/components/SectionHeader';
import { useAppTheme } from '@/components/AppThemeProvider';
import { fontFamilies } from '@/constants/theme';
import { MEDICATION_COLOR_OPTIONS } from '@/src/constants/medicationColors';
import {
  deleteMedication,
  getAllMedications,
  setManualReminderSuspension,
  setMedicationRemindersEnabled,
  updateMedicationStock,
  type Medication,
  type MedicationDeletionMode,
  type MedicationForm,
  type MedicationFrequency,
} from '@/src/database/medicationRepository';
import {
  getSchedulesForMedication,
  type MedicationSchedule,
} from '@/src/database/scheduleRepository';
import {
  chooseMedicationSound,
  getActiveMedicationSound,
  restoreDefaultMedicationSound,
  type MedicationSoundSelection,
} from '@/src/services/medicationSound';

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
  weekly: 'Semanal',
  monthly: 'Mensual',
  as_needed: 'A demanda (SOS)',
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
      ? `${FREQUENCY_LABELS.as_needed}${template.dose_amount !== null && template.dose_unit ? ` · ${formatQuantity(template.dose_amount)} ${template.dose_unit}` : ''} · ${formatQuantity(template.units_per_dose ?? 1)} unidades por toma`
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

  if (
    medication.frequency_type === 'specific_days' ||
    medication.frequency_type === 'weekly'
  ) {
    return activeSchedules
      .map((schedule) => {
        const day =
          schedule.weekday === null ? '?' : WEEKDAYS[schedule.weekday - 1];
        return `${day} ${formatTime(schedule)}`;
      })
      .join(' · ');
  }

  if (medication.frequency_type === 'monthly') {
    return activeSchedules
      .map(
        (schedule) =>
          `Día ${schedule.day_of_month ?? '?'} ${formatTime(schedule)}`
      )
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
  const [stockTarget, setStockTarget] = useState<Medication | null>(null);
  const [stockAmount, setStockAmount] = useState('');
  const [stockError, setStockError] = useState('');
  const [savingStock, setSavingStock] = useState(false);
  const [savingReminderMedicationId, setSavingReminderMedicationId] =
    useState<string | null>(null);
  const [deletionTarget, setDeletionTarget] = useState<Medication | null>(null);
  const [confirmDeleteHistory, setConfirmDeleteHistory] = useState(false);
  const [deletingMedicationId, setDeletingMedicationId] = useState<
    string | null
  >(null);
  const [deletionError, setDeletionError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [soundSelection, setSoundSelection] =
    useState<MedicationSoundSelection | null>(null);
  const [loadingSound, setLoadingSound] = useState(false);
  const [savingSound, setSavingSound] = useState(false);
  const [soundError, setSoundError] = useState('');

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

  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== 'android') return;

      let active = true;
      setLoadingSound(true);
      setSoundError('');

      void getActiveMedicationSound()
        .then((selection) => {
          if (active) setSoundSelection(selection);
        })
        .catch((error: unknown) => {
          if (active) {
            setSoundError(
              error instanceof Error
                ? error.message
                : 'No se pudo cargar el sonido de los recordatorios.'
            );
          }
        })
        .finally(() => {
          if (active) setLoadingSound(false);
        });

      return () => {
        active = false;
      };
    }, [])
  );

  async function selectReminderSound(): Promise<void> {
    if (savingSound) return;
    setSavingSound(true);
    setSoundError('');

    try {
      const selection = await chooseMedicationSound();
      if (selection) setSoundSelection(selection);
    } catch (error) {
      setSoundError(
        error instanceof Error
          ? error.message
          : 'No se pudo guardar el sonido seleccionado.'
      );
    } finally {
      setSavingSound(false);
    }
  }

  async function resetReminderSound(): Promise<void> {
    if (savingSound) return;
    setSavingSound(true);
    setSoundError('');

    try {
      const selection = await restoreDefaultMedicationSound();
      setSoundSelection(selection);
    } catch (error) {
      setSoundError(
        error instanceof Error
          ? error.message
          : 'No se pudo restaurar el sonido predeterminado.'
      );
    } finally {
      setSavingSound(false);
    }
  }

  function openNewMedication(): void {
    router.push('/medicamento/nuevo');
  }

  function openEditMedication(medicationId: string): void {
    router.push({
      pathname: '/medicamento/nuevo',
      params: { medicationId },
    });
  }

  function openAddStock(medication: Medication): void {
    setStockTarget(medication);
    setStockAmount('');
    setStockError('');
  }

  function closeAddStock(): void {
    if (savingStock) return;
    setStockTarget(null);
    setStockAmount('');
    setStockError('');
  }

  async function saveAdditionalStock(): Promise<void> {
    if (!stockTarget) return;

    const amount = Number(stockAmount.replace(',', '.'));
    if (!Number.isFinite(amount) || amount <= 0) {
      setStockError('Ingresa una cantidad mayor que cero.');
      return;
    }

    setSavingStock(true);
    setStockError('');
    try {
      const stockUpdate = await updateMedicationStock(stockTarget.id, amount);
      setMedications((current) =>
        current.map((item) =>
          item.medication.id === stockTarget.id
            ? {
                ...item,
                medication: {
                  ...item.medication,
                  stock_quantity: stockUpdate.stock_quantity,
                  reminder_suspension_reason:
                    stockUpdate.reminder_suspension_reason,
                },
              }
            : item
        )
      );
      setFeedback(
        stockTarget.reminder_suspension_reason === 'stock' &&
          stockUpdate.reminder_suspension_reason === 'none'
          ? stockTarget.reminders_enabled === 1
            ? 'Stock actualizado. Recordatorios reactivados.'
            : 'Stock actualizado. Los recordatorios siguen desactivados.'
          : 'Stock actualizado.'
      );
      setStockTarget(null);
      setStockAmount('');
    } catch (error) {
      setStockError(
        error instanceof Error
          ? error.message
          : 'No se pudo agregar stock.'
      );
    } finally {
      setSavingStock(false);
    }
  }

  async function changeManualReminderSuspension(
    medication: Medication,
    suspended: boolean
  ): Promise<void> {
    setSavingReminderMedicationId(medication.id);
    try {
      const reminderSuspensionReason = await setManualReminderSuspension(
        medication.id,
        suspended
      );
      setMedications((current) =>
        current.map((item) =>
          item.medication.id === medication.id
            ? {
                ...item,
                medication: {
                  ...item.medication,
                  reminder_suspension_reason: reminderSuspensionReason,
                },
              }
            : item
        )
      );
      setFeedback(
        reminderSuspensionReason === 'stock'
          ? 'El stock sigue agotado; los recordatorios permanecen suspendidos.'
          : suspended
            ? medication.reminders_enabled === 1
              ? 'Recordatorios suspendidos.'
              : 'Suspensión manual aplicada; los recordatorios siguen desactivados.'
            : medication.reminders_enabled === 1
              ? 'Recordatorios reactivados.'
              : 'Suspensión manual quitada; los recordatorios siguen desactivados.'
      );
    } catch (error) {
      setFeedback(
        error instanceof Error
          ? error.message
          : 'No se pudo actualizar el estado de los recordatorios.'
      );
    } finally {
      setSavingReminderMedicationId(null);
    }
  }

  async function changeMedicationRemindersEnabled(
    medication: Medication,
    enabled: boolean
  ): Promise<void> {
    setSavingReminderMedicationId(medication.id);
    try {
      const settings = await setMedicationRemindersEnabled(
        medication.id,
        enabled
      );
      setMedications((current) =>
        current.map((item) =>
          item.medication.id === medication.id
            ? {
                ...item,
                medication: {
                  ...item.medication,
                  reminders_enabled: settings.reminders_enabled,
                  reminders_enabled_since: settings.reminders_enabled_since,
                },
              }
            : item
        )
      );

      const remainsSuspended =
        medication.reminder_suspension_reason !== 'none';
      if (settings.synchronization_errors.length > 0) {
        setFeedback(
          `Configuración guardada, pero no se pudieron sincronizar todos los recordatorios: ${settings.synchronization_errors[0]}`
        );
      } else {
        setFeedback(
          enabled
            ? remainsSuspended
              ? 'Recordatorios activados, pero la suspensión actual sigue vigente.'
              : 'Recordatorios activados.'
            : 'Recordatorios desactivados.'
        );
      }
    } catch (error) {
      setFeedback(
        error instanceof Error
          ? error.message
          : 'No se pudo actualizar la configuración de recordatorios.'
      );
    } finally {
      setSavingReminderMedicationId(null);
    }
  }

  function requestDeleteMedication(medication: Medication): void {
    setDeletionTarget(medication);
    setConfirmDeleteHistory(false);
    setDeletionError('');
  }

  function closeDeleteMedication(): void {
    if (deletingMedicationId !== null) return;
    setDeletionTarget(null);
    setConfirmDeleteHistory(false);
    setDeletionError('');
  }

  async function removeMedication(mode: MedicationDeletionMode): Promise<void> {
    if (!deletionTarget) return;

    const target = deletionTarget;
    setDeletingMedicationId(target.id);
    setDeletionError('');
    try {
      const synchronizationErrors = await deleteMedication(target.id, mode);
      setMedications((current) =>
        current.filter((item) => item.medication.id !== target.id)
      );
      setDeletionTarget(null);
      setConfirmDeleteHistory(false);
      setFeedback(
        synchronizationErrors.length > 0
          ? `Medicamento eliminado; revisar sincronización: ${synchronizationErrors[0]}`
          : mode === 'preserve_history'
            ? 'Medicamento eliminado. Su historial se conservó.'
            : 'Medicamento y su historial eliminados.'
      );
    } catch (error) {
      setDeletionError(
        error instanceof Error
          ? error.message
          : 'No se pudo eliminar el medicamento.'
      );
    } finally {
      setDeletingMedicationId(null);
    }
  }

  const parsedStockAmount = Number(stockAmount.replace(',', '.'));
  const projectedStockTotal =
    stockTarget &&
    Number.isFinite(parsedStockAmount) &&
    parsedStockAmount > 0
      ? stockTarget.stock_quantity + parsedStockAmount
      : null;
  const stockUnitLabel =
    stockTarget?.form === 'drops' || stockTarget?.form === 'syrup'
      ? 'frascos'
      : 'unidades';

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
        {Platform.OS === 'android' ? (
          <Surface
            elevation={1}
            style={[
              styles.soundCard,
              { backgroundColor: palette.surfaceCard },
            ]}
          >
            <View style={styles.soundHeader}>
              <MaterialCommunityIcons
                name="music-note"
                size={24}
                color={palette.primary}
              />
              <View style={styles.soundDetails}>
                <Text
                  style={[
                    styles.soundTitle,
                    { color: palette.textPrimary },
                  ]}
                >
                  Sonido de recordatorios
                </Text>
                <Text
                  style={[
                    styles.soundName,
                    { color: palette.textSecondary },
                  ]}
                >
                  {loadingSound
                    ? 'Cargando sonido...'
                    : soundSelection?.name ?? 'No se pudo cargar el sonido'}
                </Text>
                {Number(Platform.Version) < 26 ? (
                  <Text
                    style={[
                      styles.soundHint,
                      { color: palette.textSecondary },
                    ]}
                  >
                    En Android 7, las notificaciones usarán el sonido
                    predeterminado; los tonos personalizados requieren Android
                    8 o posterior.
                  </Text>
                ) : null}
              </View>
            </View>
            <View style={styles.soundActions}>
              <Button
                compact
                mode="outlined"
                icon="music-note-plus"
                onPress={() => void selectReminderSound()}
                loading={savingSound}
                disabled={savingSound || loadingSound}
              >
                Elegir otro tono
              </Button>
              <Button
                compact
                mode="text"
                icon="restore"
                onPress={() => void resetReminderSound()}
                loading={savingSound}
                disabled={savingSound || loadingSound}
              >
                Usar predeterminado
              </Button>
            </View>
            {soundError ? (
              <HelperText type="error" visible>
                {soundError}
              </HelperText>
            ) : null}
          </Surface>
        ) : null}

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
            <FAB
              icon="plus"
              size="medium"
              accessibilityLabel="Agregar primer medicamento"
              color={palette.onPrimary}
              style={[
                styles.emptyAddButton,
                { backgroundColor: palette.primary },
              ]}
              onPress={openNewMedication}
            />
            <Text style={[styles.emptyTitle, { color: palette.textPrimary }]}>
              Todavía no agregaste medicamentos
            </Text>
            <Text style={[styles.emptyHint, { color: palette.textSecondary }]}>
              Toca el botón + para registrar tu primer medicamento.
            </Text>
          </View>
        ) : (
          <View style={styles.medicationList}>
            {medications.map(({ medication, schedules }) => {
              const stockTracked = medication.track_stock === 1;
              const lowStock =
                stockTracked &&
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
                    <View style={styles.medicationIconStack}>
                      <View
                        style={[
                          styles.iconContainer,
                          { backgroundColor: palette.surfaceContainer },
                        ]}
                      >
                        <MaterialCommunityIcons
                          name={FORM_ICONS[medication.form]}
                          size={24}
                          color={MEDICATION_COLOR_OPTIONS[medication.color].hex}
                        />
                      </View>
                      <MedicationColorIndicator
                        color={medication.color}
                        secondaryColor={medication.secondary_color}
                        size={18}
                        style={styles.colorBadge}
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
                        {medication.dosage || 'Dosis no especificada'}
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
                  <Text
                    style={[
                      styles.reminderStatus,
                      { color: palette.textSecondary },
                    ]}
                  >
                    {medication.reminders_enabled === 1
                      ? 'Recordatorios activados'
                      : 'Recordatorios desactivados'}
                  </Text>
                  {medication.reminder_suspension_reason !== 'none' ? (
                    <Text
                      style={[
                        styles.reminderStatus,
                        {
                          color:
                            medication.reminder_suspension_reason === 'stock'
                              ? palette.warningText
                              : palette.textSecondary,
                        },
                      ]}
                    >
                      {medication.reminder_suspension_reason === 'stock'
                        ? 'Suspendido por falta de stock'
                        : 'Suspendido manualmente'}
                    </Text>
                  ) : null}
                  <View
                    style={[
                      styles.stockBadge,
                      {
                        backgroundColor:
                          stockTracked && lowStock
                            ? palette.warningBackground
                            : palette.surfaceContainer,
                      },
                    ]}
                  >
                    <MaterialCommunityIcons
                      name={
                        stockTracked && lowStock
                          ? 'alert-circle-outline'
                          : 'package-variant'
                      }
                      size={16}
                      color={
                        stockTracked && lowStock
                          ? palette.warningText
                          : palette.textSecondary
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
                      {stockTracked
                        ? `${formatQuantity(medication.stock_quantity)} unidades${
                            lowStock ? ' · Stock bajo' : ' disponibles'
                          }`
                        : 'Stock no controlado'}
                    </Text>
                  </View>
                  <View style={styles.cardActions}>
                    <Button
                      compact
                      mode="text"
                      icon={
                        medication.reminders_enabled === 1
                          ? 'bell-off-outline'
                          : 'bell-check-outline'
                      }
                      onPress={() =>
                        void changeMedicationRemindersEnabled(
                          medication,
                          medication.reminders_enabled !== 1
                        )
                      }
                      loading={
                        savingReminderMedicationId === medication.id
                      }
                      disabled={savingReminderMedicationId !== null}
                      style={styles.cardAction}
                    >
                      {medication.reminders_enabled === 1
                        ? 'Desactivar recordatorios'
                        : 'Activar recordatorios'}
                    </Button>
                    <Button
                      compact
                      mode="outlined"
                      icon="pencil-outline"
                      onPress={() => openEditMedication(medication.id)}
                      style={styles.cardAction}
                    >
                      Editar medicamento
                    </Button>
                    {stockTracked ? (
                      <Button
                        compact
                        mode="text"
                        icon="plus"
                        onPress={() => openAddStock(medication)}
                        style={styles.cardAction}
                      >
                        Agregar stock
                      </Button>
                    ) : null}
                    {medication.reminder_suspension_reason === 'manual' ? (
                      <Button
                        compact
                        mode="text"
                        icon="bell-check-outline"
                        onPress={() =>
                          void changeManualReminderSuspension(
                            medication,
                            false
                          )
                        }
                        loading={
                          savingReminderMedicationId === medication.id
                        }
                        disabled={
                          savingReminderMedicationId !== null
                        }
                        style={styles.cardAction}
                      >
                        Quitar suspensión manual
                      </Button>
                    ) : medication.reminder_suspension_reason === 'none' ? (
                      <Button
                        compact
                        mode="text"
                        icon="bell-off-outline"
                        onPress={() =>
                          void changeManualReminderSuspension(
                            medication,
                            true
                          )
                        }
                        loading={
                          savingReminderMedicationId === medication.id
                        }
                        disabled={
                          savingReminderMedicationId !== null
                        }
                        style={styles.cardAction}
                      >
                        Suspender manualmente
                      </Button>
                    ) : null}
                    <Button
                      compact
                      mode="text"
                      icon="delete-outline"
                      textColor={palette.googleRed}
                      onPress={() => requestDeleteMedication(medication)}
                      style={styles.cardAction}
                    >
                      Eliminar medicamento
                    </Button>
                  </View>
                </Surface>
              );
            })}
          </View>
        )}
      </ScrollView>
      {medications.length > 0 && !loading && !loadError ? (
        <FAB
          icon="plus"
          label="Agregar medicamento"
          accessibilityLabel="Agregar medicamento"
          mode="elevated"
          color={palette.onPrimary}
          style={[
            styles.addMedicationFab,
            { backgroundColor: palette.primary },
          ]}
          onPress={openNewMedication}
        />
      ) : null}
      <Portal>
        <Dialog
          visible={deletionTarget !== null && !confirmDeleteHistory}
          onDismiss={closeDeleteMedication}
          dismissable={deletingMedicationId === null}
        >
          <Dialog.Title>
            Eliminar {deletionTarget?.name ?? 'medicamento'}
          </Dialog.Title>
          <Dialog.Content>
            <View style={styles.deletionOptions}>
              <Text
                style={[
                  styles.deletionOptionTitle,
                  { color: palette.textPrimary },
                ]}
              >
                Opción A: conservar el historial
              </Text>
              <Text
                style={[
                  styles.deletionDialogText,
                  { color: palette.textSecondary },
                ]}
              >
                El medicamento desaparece del Botiquín. Sus tomas registradas
                y los datos históricos disponibles se conservan en Historial;
                no aparecerán como dosis pendientes en Hoy.
              </Text>
              <Button
                mode="outlined"
                icon="archive-outline"
                onPress={() => void removeMedication('preserve_history')}
                loading={deletingMedicationId === deletionTarget?.id}
                disabled={deletingMedicationId !== null}
              >
                Eliminar y conservar historial
              </Button>
              <Text
                style={[
                  styles.deletionOptionTitle,
                  { color: palette.googleRed },
                ]}
              >
                Opción B: eliminar también el historial
              </Text>
              <Text
                style={[
                  styles.deletionDialogText,
                  { color: palette.textSecondary },
                ]}
              >
                Elimina el medicamento y todas sus tomas guardadas. Esta
                alternativa es irreversible y requiere una confirmación más.
              </Text>
              <Button
                mode="contained"
                buttonColor={palette.googleRed}
                icon="delete-forever-outline"
                onPress={() => setConfirmDeleteHistory(true)}
                disabled={deletingMedicationId !== null}
              >
                Eliminar medicamento e historial
              </Button>
              {deletionError ? (
                <HelperText type="error" visible>
                  {deletionError}
                </HelperText>
              ) : null}
            </View>
          </Dialog.Content>
          <Dialog.Actions>
            <Button
              onPress={closeDeleteMedication}
              disabled={deletingMedicationId !== null}
            >
              Cancelar
            </Button>
          </Dialog.Actions>
        </Dialog>
        <Dialog
          visible={deletionTarget !== null && confirmDeleteHistory}
          onDismiss={() => {
            if (deletingMedicationId === null) {
              setConfirmDeleteHistory(false);
              setDeletionError('');
            }
          }}
          dismissable={deletingMedicationId === null}
        >
          <Dialog.Title>Confirmar eliminación irreversible</Dialog.Title>
          <Dialog.Content>
            <Text
              style={[
                styles.deletionDialogText,
                { color: palette.textPrimary },
              ]}
            >
              Se eliminarán permanentemente {deletionTarget?.name ?? 'el medicamento'}
              y todas sus tomas. Esta acción no se puede deshacer.
            </Text>
            {deletionError ? (
              <HelperText type="error" visible>
                {deletionError}
              </HelperText>
            ) : null}
          </Dialog.Content>
          <Dialog.Actions>
            <Button
              onPress={() => {
                setConfirmDeleteHistory(false);
                setDeletionError('');
              }}
              disabled={deletingMedicationId !== null}
            >
              Volver
            </Button>
            <Button
              mode="contained"
              buttonColor={palette.googleRed}
              onPress={() => void removeMedication('delete_history')}
              loading={deletingMedicationId === deletionTarget?.id}
              disabled={deletingMedicationId !== null}
            >
              Eliminar todo
            </Button>
          </Dialog.Actions>
        </Dialog>
        <Dialog
          visible={stockTarget !== null}
          onDismiss={closeAddStock}
          dismissable={!savingStock}
        >
          <Dialog.Title>Agregar stock</Dialog.Title>
          <Dialog.Content>
            <Text style={[styles.stockDialogText, { color: palette.textPrimary }]}>
              {stockTarget
                ? `Stock actual: ${formatQuantity(
                    stockTarget.stock_quantity
                  )} ${stockUnitLabel}`
                : ''}
            </Text>
            <PaperTextInput
              mode="outlined"
              label="Cantidad a agregar"
              value={stockAmount}
              onChangeText={(value) => {
                setStockAmount(value);
                setStockError('');
              }}
              keyboardType="decimal-pad"
              disabled={savingStock}
            />
            {stockTarget ? (
              <Text
                style={[
                  styles.stockDialogText,
                  { color: palette.textPrimary },
                ]}
              >
                Nuevo total:{' '}
                {projectedStockTotal !== null &&
                Number.isFinite(projectedStockTotal)
                  ? formatQuantity(projectedStockTotal)
                  : '—'}{' '}
                {stockUnitLabel}
              </Text>
            ) : null}
            {stockError ? (
              <HelperText type="error" visible>
                {stockError}
              </HelperText>
            ) : null}
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={closeAddStock} disabled={savingStock}>
              Cancelar
            </Button>
            <Button
              mode="contained"
              onPress={() => void saveAdditionalStock()}
              loading={savingStock}
              disabled={savingStock}
            >
              Confirmar
            </Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
      <Snackbar
        visible={Boolean(feedback)}
        onDismiss={() => setFeedback('')}
        duration={Snackbar.DURATION_SHORT}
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
    flexGrow: 1,
    paddingHorizontal: 20,
    paddingBottom: 96,
  },
  addMedicationFab: {
    position: 'absolute',
    right: 16,
    bottom: 16,
  },
  soundCard: {
    marginBottom: 16,
    padding: 16,
    borderRadius: 24,
    gap: 12,
  },
  soundHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  soundDetails: {
    flex: 1,
  },
  soundTitle: {
    fontFamily: fontFamilies.semiBold,
    fontSize: 15,
    lineHeight: 21,
  },
  soundName: {
    fontFamily: fontFamilies.regular,
    fontSize: 13,
    lineHeight: 19,
  },
  soundHint: {
    marginTop: 4,
    fontFamily: fontFamilies.regular,
    fontSize: 12,
    lineHeight: 17,
  },
  soundActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 4,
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
    flex: 1,
    minHeight: 360,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    paddingHorizontal: 24,
  },
  emptyAddButton: {
    marginBottom: 4,
  },
  emptyTitle: {
    fontFamily: fontFamilies.semiBold,
    fontSize: 16,
    textAlign: 'center',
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
  medicationIconStack: {
    position: 'relative',
  },
  colorBadge: {
    position: 'absolute',
    right: -4,
    bottom: -3,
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
  reminderStatus: {
    fontFamily: fontFamilies.semiBold,
    fontSize: 13,
  },
  cardActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 4,
  },
  cardAction: {
    marginLeft: -8,
  },
  stockDialogText: {
    marginBottom: 10,
    fontFamily: fontFamilies.medium,
    fontSize: 14,
  },
  deletionOptions: {
    gap: 10,
  },
  deletionOptionTitle: {
    fontFamily: fontFamilies.semiBold,
    fontSize: 14,
  },
  deletionDialogText: {
    fontFamily: fontFamilies.regular,
    fontSize: 13,
    lineHeight: 19,
  },
});
