import { useRef, useState, type ComponentProps } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  Button,
  Chip,
  HelperText,
  IconButton,
  Snackbar,
  TextInput as PaperTextInput,
} from 'react-native-paper';

import type { AppColorScheme } from '@/constants/Colors';
import { fontFamilies } from '@/constants/theme';
import { useAppTheme } from '@/components/AppThemeProvider';
import { SectionHeader } from '@/components/SectionHeader';
import {
  createMedication,
  deleteMedication,
  type MedicationColor,
  type MedicationForm,
  type MedicationFrequency,
} from '@/src/database/medicationRepository';
import {
  replaceMedicationSchedules,
  type MedicationScheduleInput,
} from '@/src/database/scheduleRepository';
import { formatLocalDate, parseLocalDate } from '@/src/utils/localDate';

interface ScheduleDraft {
  key: number;
  weekday: number | null;
  time: string;
  doseAmount: string;
  doseUnit: string;
  unitsPerDose: string;
}

interface DoseDraft {
  doseAmount: string;
  doseUnit: string;
  unitsPerDose: string;
}

type FieldProps = Omit<
  ComponentProps<typeof PaperTextInput>,
  'error'
> & {
  fieldError?: string;
};

const FORM_OPTIONS: {
  value: MedicationForm;
  label: string;
  icon: string;
}[] = [
  { value: 'tablet', label: 'Comprimido', icon: 'circle-outline' },
  { value: 'oval', label: 'Ovalado', icon: 'pill' },
  { value: 'capsule', label: 'Cápsula', icon: 'pill' },
  { value: 'drops', label: 'Gotas', icon: 'eyedropper' },
  { value: 'syrup', label: 'Líquido', icon: 'bottle-tonic-outline' },
  { value: 'sachet', label: 'Sobre', icon: 'package-variant-closed' },
];

const COLOR_OPTIONS: {
  value: MedicationColor;
  color: string;
  label: string;
}[] = [
  { value: 'white', color: '#FFFFFF', label: 'Blanco' },
  { value: 'blue', color: '#A8C7FA', label: 'Azul' },
  { value: 'green', color: '#34A853', label: 'Verde' },
  { value: 'red', color: '#EA4335', label: 'Rojo' },
  { value: 'yellow', color: '#FBBC05', label: 'Amarillo' },
  { value: 'purple', color: '#AF52DE', label: 'Violeta' },
];

const FREQUENCY_OPTIONS: {
  value: MedicationFrequency;
  label: string;
}[] = [
  { value: 'daily', label: 'Diaria' },
  { value: 'interval', label: 'Cada X horas' },
  { value: 'specific_days', label: 'Días específicos' },
  { value: 'as_needed', label: 'A demanda (SOS)' },
];

const WEEKDAYS = [
  { value: 1, label: 'L' },
  { value: 2, label: 'M' },
  { value: 3, label: 'X' },
  { value: 4, label: 'J' },
  { value: 5, label: 'V' },
  { value: 6, label: 'S' },
  { value: 7, label: 'D' },
];

const FORM_LABELS: Record<MedicationForm, string> = {
  tablet: 'Comprimido',
  oval: 'Ovalado',
  capsule: 'Cápsula',
  drops: 'Gotas',
  syrup: 'Líquido',
  sachet: 'Sobre',
};

const FREQUENCY_LABELS: Record<MedicationFrequency, string> = {
  daily: 'Diaria',
  interval: 'Cada X horas',
  specific_days: 'Días específicos',
  as_needed: 'A demanda (SOS)',
};

function createEmptySchedule(key: number): ScheduleDraft {
  return {
    key,
    weekday: null,
    time: '',
    doseAmount: '',
    doseUnit: '',
    unitsPerDose: '',
  };
}

function parsePositiveNumber(value: string): number | null {
  if (!value.trim()) return null;
  const parsed = Number(value.replace(',', '.'));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function parseNonNegativeNumber(value: string): number | null {
  if (!value.trim()) return null;
  const parsed = Number(value.replace(',', '.'));
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function parseTime(value: string): { hour: number; minute: number } | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!match) return null;
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Error desconocido.';
}

function InputField({ fieldError, ...props }: FieldProps) {
  return (
    <View style={styles.field}>
      <PaperTextInput
        mode="outlined"
        dense
        error={Boolean(fieldError)}
        {...props}
      />
      {fieldError ? (
        <HelperText type="error" visible>
          {fieldError}
        </HelperText>
      ) : null}
    </View>
  );
}

export default function NewMedicationScreen() {
  const { palette, colorScheme } = useAppTheme();
  const stylesForTheme = getStyles(colorScheme);
  const nextScheduleKey = useRef(1);
  const [name, setName] = useState('');
  const [dosage, setDosage] = useState('');
  const [notes, setNotes] = useState('');
  const [form, setForm] = useState<MedicationForm>('tablet');
  const [color, setColor] = useState<MedicationColor>('white');
  const [stock, setStock] = useState('');
  const [threshold, setThreshold] = useState('5');
  const [startDate, setStartDate] = useState(() =>
    formatLocalDate(new Date())
  );
  const [endDate, setEndDate] = useState('');
  const [frequency, setFrequency] =
    useState<MedicationFrequency>('daily');
  const [intervalHours, setIntervalHours] = useState('');
  const [schedules, setSchedules] = useState<ScheduleDraft[]>([
    createEmptySchedule(0),
  ]);
  const [sosDose, setSosDose] = useState<DoseDraft>({
    doseAmount: '',
    doseUnit: '',
    unitsPerDose: '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);

  function updateSchedule(
    key: number,
    changes: Partial<ScheduleDraft>
  ): void {
    setSchedules((current) =>
      current.map((schedule) =>
        schedule.key === key ? { ...schedule, ...changes } : schedule
      )
    );
  }

  function addSchedule(): void {
    const key = nextScheduleKey.current++;
    setSchedules((current) => [...current, createEmptySchedule(key)]);
  }

  function removeSchedule(key: number): void {
    setSchedules((current) =>
      current.filter((schedule) => schedule.key !== key)
    );
    setErrors((current) => {
      const next = { ...current };
      for (const field of Object.keys(next)) {
        if (field.startsWith(`schedule-${key}-`)) delete next[field];
      }
      return next;
    });
  }

  function validate(): {
    medicationInput: {
      name: string;
      dosage: string;
      form: MedicationForm;
      color: MedicationColor;
      notes: string | null;
      stock_quantity: number;
      low_stock_threshold: number;
      start_date: string;
      end_date: string | null;
      frequency_type: MedicationFrequency;
      interval_hours: number | null;
    } | null;
    scheduleInputs: MedicationScheduleInput[] | null;
  } {
    const nextErrors: Record<string, string> = {};
    const parsedStart = parseLocalDate(startDate);
    const parsedEnd = endDate ? parseLocalDate(endDate) : null;
    const parsedStock = parseNonNegativeNumber(stock);
    const parsedThreshold = parseNonNegativeNumber(threshold);

    if (!name.trim()) nextErrors.name = 'Ingresa el nombre del medicamento.';
    if (!dosage.trim()) {
      nextErrors.dosage = 'Ingresa la concentración o dosis descriptiva.';
    }
    if (parsedStock === null) {
      nextErrors.stock = 'Ingresa un stock igual o mayor que cero.';
    }
    if (parsedThreshold === null) {
      nextErrors.threshold = 'Ingresa un umbral igual o mayor que cero.';
    }
    if (!parsedStart) {
      nextErrors.startDate = 'Usa una fecha válida con formato AAAA-MM-DD.';
    }
    if (endDate && !parsedEnd) {
      nextErrors.endDate = 'Usa una fecha válida con formato AAAA-MM-DD.';
    }
    if (parsedStart && parsedEnd && parsedEnd < parsedStart) {
      nextErrors.endDate =
        'La fecha final no puede ser anterior a la fecha inicial.';
    }

    let parsedInterval: number | null = null;
    if (frequency === 'interval') {
      const candidate = Number(intervalHours);
      if (!Number.isInteger(candidate) || candidate <= 0) {
        nextErrors.intervalHours =
          'Ingresa un intervalo entero mayor que cero.';
      } else {
        parsedInterval = candidate;
      }
      if (schedules.length !== 1) {
        nextErrors.scheduleCount =
          'Cada X horas requiere exactamente un horario de inicio.';
      }
    }

    const scheduleInputs: MedicationScheduleInput[] = [];
    if (frequency === 'as_needed') {
      const amount = parsePositiveNumber(sosDose.doseAmount);
      const units = parsePositiveNumber(sosDose.unitsPerDose);
      if (amount === null) {
        nextErrors.sosAmount = 'La cantidad farmacológica debe ser mayor que cero.';
      }
      if (!sosDose.doseUnit.trim()) {
        nextErrors.sosUnit = 'Ingresa la unidad farmacológica.';
      }
      if (units === null) {
        nextErrors.sosUnits = 'Las unidades por toma deben ser mayores que cero.';
      }
      if (amount !== null && units !== null && sosDose.doseUnit.trim()) {
        scheduleInputs.push({
          weekday: null,
          hour: 0,
          minute: 0,
          dose_amount: amount,
          dose_unit: sosDose.doseUnit.trim(),
          units_per_dose: units,
          enabled: false,
        });
      }
    } else {
      if (schedules.length === 0) {
        nextErrors.scheduleCount = 'Agrega al menos un horario.';
      }

      const seenScheduleKeys = new Set<string>();
      for (const schedule of schedules) {
        const prefix = `schedule-${schedule.key}`;
        const time = parseTime(schedule.time);
        const amount = parsePositiveNumber(schedule.doseAmount);
        const units = parsePositiveNumber(schedule.unitsPerDose);

        if (!time) nextErrors[`${prefix}-time`] = 'Usa una hora HH:mm válida.';
        if (amount === null) {
          nextErrors[`${prefix}-amount`] = 'Debe ser mayor que cero.';
        }
        if (!schedule.doseUnit.trim()) {
          nextErrors[`${prefix}-unit`] = 'Ingresa la unidad farmacológica.';
        }
        if (units === null) {
          nextErrors[`${prefix}-units`] = 'Debe ser mayor que cero.';
        }
        if (
          frequency === 'specific_days' &&
          schedule.weekday === null
        ) {
          nextErrors[`${prefix}-weekday`] = 'Selecciona un día.';
        }

        if (time) {
          const uniqueKey = `${schedule.weekday ?? 'daily'}-${schedule.time}`;
          if (seenScheduleKeys.has(uniqueKey)) {
            nextErrors[`${prefix}-time`] =
              'Ya existe un horario para ese día y hora.';
          }
          seenScheduleKeys.add(uniqueKey);
        }

        if (time && amount !== null && units !== null && schedule.doseUnit.trim()) {
          scheduleInputs.push({
            weekday:
              frequency === 'specific_days' ? schedule.weekday : null,
            hour: time.hour,
            minute: time.minute,
            dose_amount: amount,
            dose_unit: schedule.doseUnit.trim(),
            units_per_dose: units,
          });
        }
      }
    }

    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0 || !parsedStart) {
      return { medicationInput: null, scheduleInputs: null };
    }

    if (parsedStock === null || parsedThreshold === null) {
      return { medicationInput: null, scheduleInputs: null };
    }

    return {
      medicationInput: {
        name: name.trim(),
        dosage: dosage.trim(),
        form,
        color,
        notes: notes.trim() || null,
        stock_quantity: parsedStock,
        low_stock_threshold: parsedThreshold,
        start_date: formatLocalDate(parsedStart),
        end_date: parsedEnd ? formatLocalDate(parsedEnd) : null,
        frequency_type: frequency,
        interval_hours: parsedInterval,
      },
      scheduleInputs,
    };
  }

  async function saveMedication(): Promise<void> {
    const validated = validate();
    if (!validated.medicationInput || !validated.scheduleInputs) return;

    setSaving(true);
    setSaveError('');

    try {
      const medicationId = await createMedication(validated.medicationInput);

      try {
        await replaceMedicationSchedules(
          medicationId,
          validated.scheduleInputs
        );
      } catch (scheduleError) {
        try {
          await deleteMedication(medicationId);
        } catch (cleanupError) {
          throw new Error(
            `No se pudieron guardar los horarios y tampoco se pudo revertir el medicamento creado. Verifica Botiquín. Error de horarios: ${getErrorMessage(scheduleError)}. Error de reversión: ${getErrorMessage(cleanupError)}`
          );
        }

        throw new Error(
          `No se guardaron los horarios. El medicamento se revirtió para evitar un registro incompleto. ${getErrorMessage(scheduleError)}`
        );
      }

      router.back();
    } catch (error) {
      setSaveError(getErrorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <SafeAreaView
      style={[stylesForTheme.container, { backgroundColor: palette.background }]}
      edges={['top', 'left', 'right', 'bottom']}
    >
      <SectionHeader
        title="Nuevo medicamento"
        rightAccessory={
          <IconButton
            icon="close"
            accessibilityLabel="Cerrar formulario"
            onPress={() => router.back()}
            disabled={saving}
          />
        }
      />
      <KeyboardAvoidingView
        style={styles.keyboard}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          <Text style={stylesForTheme.sectionTitle}>Información básica</Text>
          <InputField
            label="Nombre del medicamento"
            value={name}
            onChangeText={setName}
            fieldError={errors.name}
            autoCapitalize="sentences"
          />
          <InputField
            label="Dosis o concentración descriptiva (ej. 500 mg)"
            value={dosage}
            onChangeText={setDosage}
            fieldError={errors.dosage}
          />
          <InputField
            label="Notas (opcional)"
            value={notes}
            onChangeText={setNotes}
            multiline
            numberOfLines={3}
          />

          <Text style={stylesForTheme.sectionTitle}>Presentación</Text>
          <View style={styles.optionRow}>
            {FORM_OPTIONS.map((option) => (
              <Chip
                key={option.value}
                selected={form === option.value}
                icon={option.icon}
                onPress={() => setForm(option.value)}
                accessibilityLabel={option.label}
              >
                {option.label}
              </Chip>
            ))}
          </View>

          <Text style={stylesForTheme.sectionTitle}>Color identificador</Text>
          <View style={styles.colorRow}>
            {COLOR_OPTIONS.map((option) => (
              <Pressable
                key={option.value}
                accessibilityRole="radio"
                accessibilityLabel={option.label}
                accessibilityState={{ checked: color === option.value }}
                onPress={() => setColor(option.value)}
                style={[
                  styles.colorOption,
                  color === option.value && {
                    borderColor: palette.primary,
                  },
                ]}
              >
                <View
                  style={[
                    styles.colorSwatch,
                    { backgroundColor: option.color },
                    option.value === 'white' && {
                      borderColor: palette.outline,
                    },
                  ]}
                />
              </Pressable>
            ))}
          </View>

          <Text style={stylesForTheme.sectionTitle}>Inventario</Text>
          <View style={styles.twoColumns}>
            <InputField
              label="Stock inicial"
              value={stock}
              onChangeText={setStock}
              fieldError={errors.stock}
              keyboardType="decimal-pad"
            />
            <InputField
              label="Avisar con"
              value={threshold}
              onChangeText={setThreshold}
              fieldError={errors.threshold}
              keyboardType="decimal-pad"
            />
          </View>
          <Text style={stylesForTheme.helperText}>
            Unidades de inventario disponibles y umbral para stock bajo.
          </Text>

          <Text style={stylesForTheme.sectionTitle}>Vigencia</Text>
          <InputField
            label="Fecha de inicio (AAAA-MM-DD)"
            value={startDate}
            onChangeText={setStartDate}
            fieldError={errors.startDate}
            placeholder="AAAA-MM-DD"
            keyboardType="numbers-and-punctuation"
          />
          <InputField
            label="Fecha de finalización (opcional)"
            value={endDate}
            onChangeText={setEndDate}
            fieldError={errors.endDate}
            placeholder="AAAA-MM-DD"
            keyboardType="numbers-and-punctuation"
          />

          <Text style={stylesForTheme.sectionTitle}>Frecuencia</Text>
          <View style={styles.optionRow}>
            {FREQUENCY_OPTIONS.map((option) => (
              <Chip
                key={option.value}
                selected={frequency === option.value}
                onPress={() => setFrequency(option.value)}
              >
                {option.label}
              </Chip>
            ))}
          </View>

          {frequency === 'interval' ? (
            <InputField
              label="Intervalo en horas"
              value={intervalHours}
              onChangeText={setIntervalHours}
              fieldError={errors.intervalHours}
              keyboardType="number-pad"
            />
          ) : null}

          {frequency === 'as_needed' ? (
            <View style={[styles.doseCard, stylesForTheme.doseCard]}>
              <Text style={stylesForTheme.cardTitle}>
                Dosis SOS (sin horario programado)
              </Text>
              <Text style={stylesForTheme.helperText}>
                Cantidad farmacológica y unidades de inventario que se
                descontarán por cada registro.
              </Text>
              <View style={styles.twoColumns}>
                <InputField
                  label="Cantidad farmacológica"
                  value={sosDose.doseAmount}
                  onChangeText={(doseAmount) =>
                    setSosDose((current) => ({ ...current, doseAmount }))
                  }
                  fieldError={errors.sosAmount}
                  keyboardType="decimal-pad"
                />
                <InputField
                  label="Unidad (mg, mcg, ml...)"
                  value={sosDose.doseUnit}
                  onChangeText={(doseUnit) =>
                    setSosDose((current) => ({ ...current, doseUnit }))
                  }
                  fieldError={errors.sosUnit}
                />
              </View>
              <InputField
                label="Unidades de inventario por toma"
                value={sosDose.unitsPerDose}
                onChangeText={(unitsPerDose) =>
                  setSosDose((current) => ({ ...current, unitsPerDose }))
                }
                fieldError={errors.sosUnits}
                keyboardType="decimal-pad"
              />
            </View>
          ) : (
            <View style={styles.scheduleSection}>
              {frequency === 'interval' ? (
                <Text style={stylesForTheme.helperText}>
                  El motor actual usa este único horario como ancla del
                  intervalo; configura también una fecha de inicio.
                </Text>
              ) : null}
              {schedules.map((schedule, index) => {
                const prefix = `schedule-${schedule.key}`;

                return (
                  <View
                    key={schedule.key}
                    style={[styles.doseCard, stylesForTheme.doseCard]}
                  >
                    <View style={styles.scheduleHeader}>
                      <Text style={stylesForTheme.cardTitle}>
                        Horario {index + 1}
                      </Text>
                      {schedules.length > 1 ? (
                        <IconButton
                          icon="delete-outline"
                          accessibilityLabel={`Eliminar horario ${index + 1}`}
                          onPress={() => removeSchedule(schedule.key)}
                          size={20}
                        />
                      ) : null}
                    </View>
                    {frequency === 'specific_days' ? (
                      <>
                        <View style={styles.weekdayRow}>
                          {WEEKDAYS.map((day) => (
                            <Chip
                              key={day.value}
                              compact
                              selected={schedule.weekday === day.value}
                              onPress={() =>
                                updateSchedule(schedule.key, {
                                  weekday: day.value,
                                })
                              }
                              accessibilityLabel={`Día ${day.value}`}
                            >
                              {day.label}
                            </Chip>
                          ))}
                        </View>
                        {errors[`${prefix}-weekday`] ? (
                          <HelperText type="error" visible>
                            {errors[`${prefix}-weekday`]}
                          </HelperText>
                        ) : null}
                      </>
                    ) : null}
                    <View style={styles.twoColumns}>
                      <InputField
                        label="Hora (HH:mm)"
                        value={schedule.time}
                        onChangeText={(time) =>
                          updateSchedule(schedule.key, { time })
                        }
                        fieldError={errors[`${prefix}-time`]}
                        placeholder="08:30"
                        keyboardType="numbers-and-punctuation"
                      />
                      <InputField
                        label="Cantidad farmacológica"
                        value={schedule.doseAmount}
                        onChangeText={(doseAmount) =>
                          updateSchedule(schedule.key, { doseAmount })
                        }
                        fieldError={errors[`${prefix}-amount`]}
                        keyboardType="decimal-pad"
                      />
                    </View>
                    <View style={styles.twoColumns}>
                      <InputField
                        label="Unidad (mg, mcg, ml...)"
                        value={schedule.doseUnit}
                        onChangeText={(doseUnit) =>
                          updateSchedule(schedule.key, { doseUnit })
                        }
                        fieldError={errors[`${prefix}-unit`]}
                      />
                      <InputField
                        label="Unidades de inventario"
                        value={schedule.unitsPerDose}
                        onChangeText={(unitsPerDose) =>
                          updateSchedule(schedule.key, { unitsPerDose })
                        }
                        fieldError={errors[`${prefix}-units`]}
                        keyboardType="decimal-pad"
                      />
                    </View>
                    <Text style={stylesForTheme.helperText}>
                      La dosis farmacológica no es el número de unidades que
                      se descuentan del inventario.
                    </Text>
                  </View>
                );
              })}
              {errors.scheduleCount ? (
                <HelperText type="error" visible>
                  {errors.scheduleCount}
                </HelperText>
              ) : null}
              {frequency !== 'interval' || schedules.length === 0 ? (
                <Button
                  mode="outlined"
                  icon="plus"
                  onPress={addSchedule}
                  style={styles.addScheduleButton}
                >
                  Agregar horario
                </Button>
              ) : null}
            </View>
          )}

          <Text style={stylesForTheme.helperText}>
            Presentación: {FORM_LABELS[form]} · Frecuencia:{' '}
            {FREQUENCY_LABELS[frequency]}
          </Text>
          <Button
            mode="contained"
            icon="content-save"
            onPress={() => void saveMedication()}
            loading={saving}
            disabled={saving}
            style={styles.saveButton}
            contentStyle={styles.saveButtonContent}
          >
            Guardar medicamento
          </Button>
        </ScrollView>
      </KeyboardAvoidingView>
      <Snackbar
        visible={Boolean(saveError)}
        onDismiss={() => setSaveError('')}
        duration={Snackbar.DURATION_LONG}
        action={{ label: 'Cerrar', onPress: () => setSaveError('') }}
      >
        {saveError}
      </Snackbar>
    </SafeAreaView>
  );
}

function getStyles(colorScheme: AppColorScheme) {
  const palette =
    colorScheme === 'dark'
      ? {
          text: '#E3E3E3',
          secondary: '#C4C7C5',
          surface: '#1E2025',
          outline: '#444746',
        }
      : {
          text: '#1F1F1F',
          secondary: '#444746',
          surface: '#FFFFFF',
          outline: '#C4C7C5',
        };

  return StyleSheet.create({
    container: {
      flex: 1,
    },
    sectionTitle: {
      marginTop: 16,
      marginBottom: 8,
      color: palette.text,
      fontFamily: fontFamilies.semiBold,
      fontSize: 16,
    },
    cardTitle: {
      color: palette.text,
      fontFamily: fontFamilies.semiBold,
      fontSize: 15,
    },
    helperText: {
      marginBottom: 10,
      color: palette.secondary,
      fontFamily: fontFamilies.regular,
      fontSize: 12,
      lineHeight: 18,
    },
    doseCard: {
      backgroundColor: palette.surface,
    },
  });
}

const styles = StyleSheet.create({
  keyboard: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 20,
    paddingBottom: 32,
  },
  field: {
    flex: 1,
    marginBottom: 8,
  },
  optionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 8,
  },
  colorRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 8,
  },
  colorOption: {
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 2,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  colorSwatch: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'transparent',
  },
  twoColumns: {
    flexDirection: 'row',
    gap: 10,
  },
  doseCard: {
    marginTop: 8,
    marginBottom: 12,
    padding: 14,
    borderRadius: 20,
  },
  scheduleSection: {
    marginTop: 8,
  },
  scheduleHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  weekdayRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
    marginBottom: 8,
  },
  addScheduleButton: {
    marginBottom: 12,
  },
  saveButton: {
    marginTop: 14,
    borderRadius: 18,
  },
  saveButtonContent: {
    minHeight: 50,
  },
});
