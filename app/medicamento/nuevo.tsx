import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
} from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ScrollViewInstance,
  type ViewInstance,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  Button,
  Chip,
  HelperText,
  IconButton,
  Menu,
  Snackbar,
  Switch as PaperSwitch,
  TextInput as PaperTextInput,
} from 'react-native-paper';

import type { AppColorScheme } from '@/constants/Colors';
import { fontFamilies } from '@/constants/theme';
import { MedicationColorIndicator } from '@/components/MedicationColorIndicator';
import { useAppTheme } from '@/components/AppThemeProvider';
import { SectionHeader } from '@/components/SectionHeader';
import {
  MEDICATION_COLOR_CHOICES,
  MEDICATION_COLOR_OPTIONS,
} from '@/src/constants/medicationColors';
import {
  createMedication,
  deleteMedication,
  getMedicationById,
  updateMedication,
  type MedicationColor,
  type MedicationForm,
  type MedicationFrequency,
} from '@/src/database/medicationRepository';
import {
  getSchedulesForMedication,
  replaceMedicationSchedules,
  type MedicationScheduleInput,
} from '@/src/database/scheduleRepository';
import { formatLocalDate, parseLocalDate } from '@/src/utils/localDate';
import { createDoseLog, markDoseTaken } from '@/src/database/doseRepository';

interface ScheduleDraft {
  key: number;
  weekday: number | null;
  dayOfMonth: number | null;
  time: string;
  doseAmount: string;
  doseUnit: string;
  doseUnitCustom: boolean;
  unitsPerDose: string;
}

interface DoseDraft {
  doseAmount: string;
  doseUnit: string;
  doseUnitCustom: boolean;
  unitsPerDose: string;
}

type FieldProps = Omit<
  ComponentProps<typeof PaperTextInput>,
  'error'
> & {
  fieldError?: string;
  fieldKey: string;
  onInputRef: (field: string, instance: InputRef | null) => void;
  onContainerRef: (field: string, instance: ContainerRef | null) => void;
};

type InputRef = { focus: unknown };
type ContainerRef = ViewInstance;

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

const FREQUENCY_OPTIONS: {
  value: MedicationFrequency;
  label: string;
  description: string;
}[] = [
  {
    value: 'daily',
    label: 'Todos los días',
    description: 'Repetir la toma cada día.',
  },
  {
    value: 'interval',
    label: 'Cada X horas',
    description: 'Definir un intervalo desde una hora inicial.',
  },
  {
    value: 'specific_days',
    label: 'Días específicos',
    description: 'Elegir los días y horarios de cada toma.',
  },
  {
    value: 'weekly',
    label: 'Semanal',
    description: 'Repetir en días elegidos de cada semana.',
  },
  {
    value: 'monthly',
    label: 'Mensual',
    description: 'Repetir en días elegidos de cada mes.',
  },
  {
    value: 'once',
    label: 'Una sola vez',
    description: 'Registrar ahora o programar una única toma.',
  },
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

const MONTH_DAYS = Array.from({ length: 31 }, (_, index) => index + 1);

const DOSE_UNIT_OPTIONS = [
  'mg',
  'g',
  'mcg',
  'ml',
  'gotas',
  'UI',
  'unidades',
  'mEq',
  '%',
  'mg/ml',
  'mcg/ml',
  'UI/ml',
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
  weekly: 'Semanal',
  monthly: 'Mensual',
  as_needed: 'A demanda (registro anterior)',
  once: 'Una sola vez',
};

function createEmptySchedule(key: number): ScheduleDraft {
  return {
    key,
    weekday: null,
    dayOfMonth: null,
    time: '',
    doseAmount: '',
    doseUnit: '',
    doseUnitCustom: false,
    unitsPerDose: '1',
  };
}

function isLiquidForm(form: MedicationForm): boolean {
  return form === 'drops' || form === 'syrup';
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

function formatArgentineDate(date: Date): string {
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = String(date.getFullYear()).padStart(4, '0');
  return `${day}/${month}/${year}`;
}

function formatArgentineDateInput(value: string): string {
  const digits = value.replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

function parseArgentineDate(value: string): Date | null {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  if (!match) return null;

  const [, day, month, year] = match;
  return parseLocalDate(`${year}-${month}-${day}`);
}

function formatStoredDate(value: string | null): string {
  if (!value) return '';
  const parsed = parseLocalDate(value);
  return parsed ? formatArgentineDate(parsed) : '';
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Error desconocido.';
}

function InputField({
  fieldError,
  fieldKey,
  onInputRef,
  onContainerRef,
  ...inputProps
}: FieldProps) {
  const inputRef = useCallback(
    (instance: InputRef | null) => onInputRef(fieldKey, instance),
    [fieldKey, onInputRef]
  );
  const containerRef = useCallback(
    (instance: ContainerRef | null) => onContainerRef(fieldKey, instance),
    [fieldKey, onContainerRef]
  );

  return (
    <View ref={containerRef} style={styles.field}>
      <PaperTextInput
        mode="outlined"
        dense
        error={Boolean(fieldError)}
        ref={inputRef}
        {...inputProps}
      />
      {fieldError ? (
        <HelperText type="error" visible>
          {fieldError}
        </HelperText>
      ) : null}
    </View>
  );
}

interface DoseUnitSelectorProps {
  value: string;
  custom: boolean;
  fieldError?: string;
  onSelect: (unit: string, custom: boolean) => void;
}

function DoseUnitSelector({
  value,
  custom,
  fieldError,
  onSelect,
}: DoseUnitSelectorProps) {
  const [visible, setVisible] = useState(false);

  return (
    <View style={[styles.field, styles.unitSelector]}>
      <Menu
        visible={visible}
        onDismiss={() => setVisible(false)}
        anchor={
          <Button
            mode="outlined"
            icon="menu-down"
            accessibilityLabel="Seleccionar unidad farmacológica"
            style={styles.unitSelectorButton}
            onPress={() => setVisible(true)}
          >
            {custom ? 'Personalizada' : value || 'Elegir unidad'}
          </Button>
        }
      >
        {DOSE_UNIT_OPTIONS.map((unit) => (
          <Menu.Item
            key={unit}
            title={unit}
            onPress={() => {
              setVisible(false);
              onSelect(unit, false);
            }}
          />
        ))}
        <Menu.Item
          title="Otra unidad"
          onPress={() => {
            setVisible(false);
            onSelect('', true);
          }}
        />
      </Menu>
      {!custom && fieldError ? (
        <HelperText type="error" visible>
          {fieldError}
        </HelperText>
      ) : null}
    </View>
  );
}

function TimeSelector({
  value,
  onSelect,
  error,
}: {
  value: string;
  onSelect: (time: string) => void;
  error?: string;
}) {
  const [hourMenuVisible, setHourMenuVisible] = useState(false);
  const [minuteMenuVisible, setMinuteMenuVisible] = useState(false);
  const [currentHour, currentMinute] = value ? value.split(':') : ['', ''];
  const hours = Array.from({ length: 24 }, (_, index) =>
    String(index).padStart(2, '0')
  );
  const minutes = Array.from({ length: 60 }, (_, index) =>
    String(index).padStart(2, '0')
  );

  function updateTime(hour: string, minute: string): void {
    if (hour && minute) onSelect(`${hour}:${minute}`);
  }

  return (
    <View style={styles.field}>
      <View style={styles.timeSelectorRow}>
        <View style={styles.timeSelectorPart}>
          <Menu
            visible={hourMenuVisible}
            onDismiss={() => setHourMenuVisible(false)}
            anchor={
              <Button
                mode="outlined"
                icon="clock-outline"
                style={styles.unitSelectorButton}
                accessibilityLabel="Seleccionar hora"
                onPress={() => setHourMenuVisible(true)}
              >
                {currentHour || 'Hora'}
              </Button>
            }
          >
            <ScrollView style={styles.timeMenu}>
              {hours.map((hour) => (
                <Menu.Item
                  key={hour}
                  title={hour}
                  onPress={() => {
                    setHourMenuVisible(false);
                    updateTime(hour, currentMinute || '00');
                  }}
                />
              ))}
            </ScrollView>
          </Menu>
        </View>
        <Text style={styles.timeSeparator}>:</Text>
        <View style={styles.timeSelectorPart}>
          <Menu
            visible={minuteMenuVisible}
            onDismiss={() => setMinuteMenuVisible(false)}
            anchor={
              <Button
                mode="outlined"
                style={styles.unitSelectorButton}
                accessibilityLabel="Seleccionar minutos"
                onPress={() => setMinuteMenuVisible(true)}
              >
                {currentMinute || 'Min'}
              </Button>
            }
          >
            <ScrollView style={styles.timeMenu}>
              {minutes.map((minute) => (
                <Menu.Item
                  key={minute}
                  title={minute}
                  onPress={() => {
                    setMinuteMenuVisible(false);
                    updateTime(currentHour || '00', minute);
                  }}
                />
              ))}
            </ScrollView>
          </Menu>
        </View>
      </View>
      {error ? <HelperText type="error" visible>{error}</HelperText> : null}
    </View>
  );
}

export default function NewMedicationScreen() {
  const { palette, colorScheme } = useAppTheme();
  const { medicationId: medicationIdParam } =
    useLocalSearchParams<{ medicationId?: string }>();
  const medicationId =
    typeof medicationIdParam === 'string' ? medicationIdParam : undefined;
  const stylesForTheme = getStyles(colorScheme);
  const nextScheduleKey = useRef(1);
  const scrollViewRef = useRef<ScrollViewInstance>(null);
  const inputRefs = useRef(new Map<string, InputRef>());
  const containerRefs = useRef(new Map<string, ContainerRef>());
  const [name, setName] = useState('');
  const [doseAmount, setDoseAmount] = useState('');
  const [doseUnit, setDoseUnit] = useState('');
  const [doseUnitCustom, setDoseUnitCustom] = useState(false);
  const [legacyDosage, setLegacyDosage] = useState('');
  const [notes, setNotes] = useState('');
  const [form, setForm] = useState<MedicationForm>('tablet');
  const [color, setColor] = useState<MedicationColor>('white');
  const [secondaryColor, setSecondaryColor] =
    useState<MedicationColor | null>(null);
  const [selectingSecondaryColor, setSelectingSecondaryColor] =
    useState(false);
  const [trackStock, setTrackStock] = useState(true);
  const [suspendRemindersOnEmptyStock, setSuspendRemindersOnEmptyStock] =
    useState(false);
  const [stock, setStock] = useState('');
  const [threshold, setThreshold] = useState('5');
  const [startDate, setStartDate] = useState(() =>
    formatArgentineDate(new Date())
  );
  const [endDate, setEndDate] = useState('');
  const [frequency, setFrequency] =
    useState<MedicationFrequency>('daily');
  const [intervalHours, setIntervalHours] = useState('');
  const [oneTimeAction, setOneTimeAction] = useState<'taken' | 'scheduled'>('taken');
  const [oneTimeDate, setOneTimeDate] = useState(() => formatArgentineDate(new Date()));
  const [oneTimeTime, setOneTimeTime] = useState(() => `${String(new Date().getHours()).padStart(2, '0')}:${String(new Date().getMinutes()).padStart(2, '0')}`);
  const [oneTimeUnitsPerDose, setOneTimeUnitsPerDose] = useState('1');
  const [schedules, setSchedules] = useState<ScheduleDraft[]>([
    createEmptySchedule(0),
  ]);
  const [sosDose, setSosDose] = useState<DoseDraft>({
    doseAmount: '',
    doseUnit: '',
    doseUnitCustom: false,
    unitsPerDose: '1',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const [loadingMedication, setLoadingMedication] = useState(
    Boolean(medicationId)
  );
  const [loadError, setLoadError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    if (!medicationId) {      return;
    }

    const id = medicationId;
    let active = true;
    async function loadMedication(): Promise<void> {
      setLoadingMedication(true);
      setLoadError('');

      try {
        const [medication, existingSchedules] = await Promise.all([
          getMedicationById(id),
          getSchedulesForMedication(id),
        ]);
        if (!medication) {
          throw new Error('No se encontró el medicamento para editar.');
        }
        if (!active) return;

        setName(medication.name);
        const storedDose = /^(\d+(?:[.,]\d+)?)\s*(.+)$/.exec(medication.dosage.trim());
        setDoseAmount(storedDose?.[1] ?? '');
        setLegacyDosage(storedDose ? '' : medication.dosage);
        const storedUnit = storedDose?.[2] ?? '';
        setDoseUnit(storedUnit);
        setDoseUnitCustom(Boolean(storedUnit) && !DOSE_UNIT_OPTIONS.includes(storedUnit));
        setNotes(medication.notes ?? '');
        setForm(medication.form);
        setColor(medication.color);
        setSecondaryColor(medication.secondary_color ?? null);
        setTrackStock(medication.track_stock === 1);
        setSuspendRemindersOnEmptyStock(
          medication.suspend_reminders_on_empty_stock === 1
        );
        setStock(
          medication.track_stock === 1
            ? String(medication.stock_quantity)
            : ''
        );
        setThreshold(String(medication.low_stock_threshold));
        setStartDate(formatStoredDate(medication.start_date));
        setEndDate(formatStoredDate(medication.end_date));
        setFrequency(medication.frequency_type);
        setIntervalHours(
          medication.interval_hours === null
            ? ''
            : String(medication.interval_hours)
        );

        const activeSchedules = existingSchedules
          .filter((schedule) => schedule.enabled === 1)
          .map((schedule, index): ScheduleDraft => ({
            key: index,
            weekday: schedule.weekday,
            dayOfMonth: schedule.day_of_month,
            time: `${String(schedule.hour).padStart(2, '0')}:${String(
              schedule.minute
            ).padStart(2, '0')}`,
            doseAmount: '',
            doseUnit: '',
            doseUnitCustom: false,
            unitsPerDose: String(schedule.units_per_dose ?? 1),
          }));

        if (medication.frequency_type === 'once') {
          const template = existingSchedules.find(
            (schedule) => schedule.enabled === 0
          );
          if (template) {
            setOneTimeUnitsPerDose(String(template.units_per_dose ?? 1));
          }
          setSchedules([createEmptySchedule(0)]);
          nextScheduleKey.current = 1;
        } else if (medication.frequency_type === 'as_needed') {
          const template = existingSchedules.find(
            (schedule) => schedule.enabled === 0
          );
          if (template) {
            setSosDose({
              doseAmount: '',
              doseUnit: '',
              doseUnitCustom: false,
              unitsPerDose: String(template.units_per_dose ?? 1),
            });
          }
          setSchedules([createEmptySchedule(0)]);
          nextScheduleKey.current = 1;
        } else {
          const loadedSchedules =
            activeSchedules.length > 0
              ? activeSchedules
              : [createEmptySchedule(0)];
          setSchedules(loadedSchedules);
          nextScheduleKey.current =
            Math.max(...loadedSchedules.map((schedule) => schedule.key)) + 1;
        }
        setErrors({});
      } catch (error) {
        if (active) setLoadError(getErrorMessage(error));
      } finally {
        if (active) setLoadingMedication(false);
      }
    }

    void loadMedication();
    return () => {
      active = false;
    };
  }, [medicationId, loadAttempt]);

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
    clearFieldError('scheduleCount');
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

  function clearFieldError(field: string): void {
    setErrors((current) => {
      if (!(field in current)) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  }

  const registerInputRef = useCallback(
    (field: string, instance: InputRef | null) => {
      if (instance) inputRefs.current.set(field, instance);
      else inputRefs.current.delete(field);
    },
    []
  );

  const registerContainerRef = useCallback(
    (field: string, instance: ContainerRef | null) => {
      if (instance) containerRefs.current.set(field, instance);
      else containerRefs.current.delete(field);
    },
    []
  );

  function getFocusableFieldKeys(): string[] {
    const fields = ['name', 'doseAmount'];
    if (doseUnitCustom) fields.push('doseUnitCustom');
    fields.push('notes');
    if (trackStock) fields.push('stock', 'threshold');
    fields.push('startDate', 'endDate');

    if (frequency === 'interval') fields.push('intervalHours');
    if (frequency === 'once') fields.push('oneTimeUnits', 'oneTimeDate', 'oneTimeTime');
    if (frequency === 'as_needed') {
      fields.push('sosUnits');
    } else if (frequency !== 'once') {
      for (const schedule of schedules) {
        const prefix = `schedule-${schedule.key}`;
        fields.push(`${prefix}-time`, `${prefix}-units`);
      }
    }

    return fields;
  }

  function isFieldValueValid(field: string): boolean {
    if (field === 'name') return Boolean(name.trim());
    if (field === 'doseAmount') return !doseAmount.trim() || parsePositiveNumber(doseAmount) !== null;
    if (field === 'stock') return parseNonNegativeNumber(stock) !== null;
    if (field === 'threshold') {
      return parseNonNegativeNumber(threshold) !== null;
    }
    if (field === 'startDate') {
      const start = parseArgentineDate(startDate);
      const end = endDate.trim() ? parseArgentineDate(endDate) : null;
      return Boolean(start && (!end || end >= start));
    }
    if (field === 'endDate') {
      const end = endDate.trim() ? parseArgentineDate(endDate) : null;
      const start = parseArgentineDate(startDate);
      return !endDate.trim() || Boolean(end && start && end >= start);
    }
    if (field === 'oneTimeUnits') return parsePositiveNumber(oneTimeUnitsPerDose) !== null;
    if (field === 'oneTimeDate') return Boolean(parseArgentineDate(oneTimeDate));
    if (field === 'oneTimeTime') return Boolean(parseTime(oneTimeTime));
    if (field === 'intervalHours') {
      const interval = Number(intervalHours);
      return Number.isInteger(interval) && interval > 0;
    }
     if (field === 'sosUnits') {
      return parsePositiveNumber(sosDose.unitsPerDose) !== null;
    }

    const scheduleField =
      /^schedule-(\d+)-(time|amount|unit|units|weekday|month-day)$/.exec(
        field
      );
    if (!scheduleField) return true;

    const scheduleKey = Number(scheduleField[1]);
    const schedule = schedules.find((item) => item.key === scheduleKey);
    if (!schedule) return true;

    switch (scheduleField[2]) {
      case 'time': {
        if (!parseTime(schedule.time)) return false;
        const scheduleDay =
          frequency === 'monthly'
            ? schedule.dayOfMonth
            : frequency === 'weekly' || frequency === 'specific_days'
              ? schedule.weekday
              : null;
        return !schedules.some(
          (item) =>
            item.key !== schedule.key &&
            (frequency === 'monthly'
              ? item.dayOfMonth === scheduleDay
              : item.weekday === scheduleDay) &&
            item.time === schedule.time
        );
      }
       case 'units':
        return parsePositiveNumber(schedule.unitsPerDose) !== null;
      case 'weekday':
        return (
          (frequency !== 'specific_days' && frequency !== 'weekly') ||
          schedule.weekday !== null
        );
      case 'month-day':
        return frequency !== 'monthly' || schedule.dayOfMonth !== null;
      default:
        return true;
    }
  }

  function getKeyboardProps(field: string) {
    const fields = getFocusableFieldKeys();
    const nextField = fields[fields.indexOf(field) + 1];
    return {
      fieldKey: field,
      // React invokes these only when the native input/container refs attach or detach.
      // eslint-disable-next-line react-hooks/refs
      onInputRef: registerInputRef,
      // eslint-disable-next-line react-hooks/refs
      onContainerRef: registerContainerRef,
      returnKeyType: nextField ? 'next' as const : 'done' as const,
      submitBehavior: nextField ? 'submit' as const : 'blurAndSubmit' as const,
      onSubmitEditing: () => {
        if (isFieldValueValid(field)) clearFieldError(field);
        if (!nextField) {
          Keyboard.dismiss();
          return;
        }

        // This handler runs on keyboard submission, after the native refs attach.
        // eslint-disable-next-line react-hooks/refs
        const input = inputRefs.current.get(nextField);
        // eslint-disable-next-line react-hooks/refs
        const container = containerRefs.current.get(nextField);
        if (!input || !container || typeof input.focus !== 'function') return;

        input.focus();
        requestAnimationFrame(() => {
          // Measure after focus so the keyboard-adjusted viewport is current.
          // eslint-disable-next-line react-hooks/refs
          const scrollView = scrollViewRef.current;
          if (!scrollView) return;
          container.measureLayout(
            scrollView,
            (_x, y) => {
              scrollView.scrollTo({ y: Math.max(y - 24, 0), animated: true });
            },
            () => {
              scrollView.scrollToEnd({ animated: true });
            }
          );
        });
      },
    };
  }


  function renderColorChoices(
    selectedColor: MedicationColor | null,
    onSelect: (nextColor: MedicationColor) => void,
    excludedColor?: MedicationColor
  ) {
    return (
      <View style={styles.colorRow}>
        {MEDICATION_COLOR_CHOICES.map((option) => {
          const disabled = option.value === excludedColor;

          return (
            <Pressable
              key={option.value}
              accessibilityRole="radio"
              accessibilityLabel={option.label}
              accessibilityState={{
                checked: selectedColor === option.value,
                disabled,
              }}
              disabled={disabled}
              onPress={() => onSelect(option.value)}
              style={[
                styles.colorOption,
                selectedColor === option.value && {
                  borderColor: palette.primary,
                },
                disabled && { opacity: 0.4 },
              ]}
            >
              <View
                style={[
                  styles.colorSwatch,
                  { backgroundColor: option.hex },
                  option.value === 'white' && {
                    borderColor: palette.outline,
                  },
                ]}
              />
            </Pressable>
          );
        })}
      </View>
    );
  }

  function validate(): {
    medicationInput: {
      name: string;
      dosage: string;
      form: MedicationForm;
      color: MedicationColor;
      secondary_color: MedicationColor | null;
      notes: string | null;
      track_stock: boolean;
      suspend_reminders_on_empty_stock: boolean;
      stock_quantity?: number;
      low_stock_threshold?: number;
      start_date: string;
      end_date: string | null;
      frequency_type: MedicationFrequency;
      interval_hours: number | null;
    } | null;
    scheduleInputs: MedicationScheduleInput[] | null;
  } {
    const nextErrors: Record<string, string> = {};
    const parsedStart = parseArgentineDate(startDate);
    const parsedEnd = endDate.trim()
      ? parseArgentineDate(endDate)
      : null;
    const parsedStock = trackStock ? parseNonNegativeNumber(stock) : null;
    const parsedThreshold = trackStock
      ? parseNonNegativeNumber(threshold)
      : null;

    if (!name.trim()) nextErrors.name = 'Ingresa el nombre del medicamento.';
    const parsedDoseAmount = parsePositiveNumber(doseAmount);
    if (doseAmount.trim() && parsedDoseAmount === null) {
      nextErrors.doseAmount = 'Ingresa una cantidad mayor que cero.';
    }
    if (Boolean(doseAmount.trim()) !== Boolean(doseUnit.trim())) {
      nextErrors.doseAmount = 'Completa cantidad y unidad, o deja ambos campos vacíos.';
    }
    if (trackStock && parsedStock === null) {
      nextErrors.stock = 'Ingresa un stock igual o mayor que cero.';
    }
    if (trackStock && parsedThreshold === null) {
      nextErrors.threshold = 'Ingresa un umbral igual o mayor que cero.';
    }
    if (!parsedStart) {
      nextErrors.startDate = 'Ingresa una fecha real con formato DD/MM/AAAA.';
    }
    if (endDate.trim() && !parsedEnd) {
      nextErrors.endDate = 'Ingresa una fecha real con formato DD/MM/AAAA.';
    }
    if (parsedStart && parsedEnd && parsedEnd < parsedStart) {
      nextErrors.endDate =
        'La fecha final no puede ser anterior a la fecha inicial.';
    }

    let parsedInterval: number | null = null;
    if (frequency === 'once') {
      if (parsePositiveNumber(oneTimeUnitsPerDose) === null) {
        nextErrors.oneTimeUnits = 'Debe ser mayor que cero.';
      }
      const parsedOneTimeDate = parseArgentineDate(oneTimeDate);
      const parsedOneTimeTime = parseTime(oneTimeTime);
      if (!parsedOneTimeDate) {
        nextErrors.oneTimeDate = 'Ingresa una fecha válida.';
      }
      if (!parsedOneTimeTime) {
        nextErrors.oneTimeTime = 'Selecciona una hora válida.';
      }
      if (parsedOneTimeDate && parsedOneTimeTime) {
        parsedOneTimeDate.setHours(
          parsedOneTimeTime.hour,
          parsedOneTimeTime.minute,
          0,
          0
        );
        const now = new Date();
        if (oneTimeAction === 'taken' && parsedOneTimeDate > now) {
          nextErrors.oneTimeTime =
            'La fecha y hora de una toma registrada no pueden estar en el futuro.';
        } else if (
          oneTimeAction === 'scheduled' &&
          parsedOneTimeDate <= now
        ) {
          nextErrors.oneTimeTime =
            'Para programar, elige una fecha y hora futuras.';
        }
      }
    }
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
      const units = parsePositiveNumber(sosDose.unitsPerDose);
      if (units === null) {
        nextErrors.sosUnits = 'Las unidades por toma deben ser mayores que cero.';
      }
      if (units !== null) {
        scheduleInputs.push({
          weekday: null,
          hour: 0,
          minute: 0,
          dose_amount: parsedDoseAmount,
          dose_unit: parsedDoseAmount !== null ? doseUnit.trim() : null,
          units_per_dose: units,
          enabled: false,
        });
      }
    } else if (frequency !== 'once') {
      if (schedules.length === 0) {
        nextErrors.scheduleCount = 'Agrega al menos un horario.';
      }

      const seenScheduleKeys = new Set<string>();
      for (const schedule of schedules) {
        const prefix = `schedule-${schedule.key}`;
        const time = parseTime(schedule.time);
        const units = parsePositiveNumber(schedule.unitsPerDose);

        if (!time) nextErrors[`${prefix}-time`] = 'Usa una hora HH:mm válida.';
         if (units === null) {
          nextErrors[`${prefix}-units`] = 'Debe ser mayor que cero.';
        }
        if (
          (frequency === 'specific_days' || frequency === 'weekly') &&
          schedule.weekday === null
        ) {
          nextErrors[`${prefix}-weekday`] = 'Selecciona un día.';
        }
        if (frequency === 'monthly' && schedule.dayOfMonth === null) {
          nextErrors[`${prefix}-month-day`] =
            'Selecciona un día del mes.';
        }

        if (time) {
          const scheduleDay =
            frequency === 'monthly'              ? `month-${schedule.dayOfMonth ?? ''}`
              : frequency === 'weekly' || frequency === 'specific_days'
                ? `weekday-${schedule.weekday ?? ''}`
                : 'daily';
          const uniqueKey = `${scheduleDay}-${schedule.time}`;
          if (seenScheduleKeys.has(uniqueKey)) {
            nextErrors[`${prefix}-time`] =
              'Ya existe un horario para ese día y hora.';
          }
          seenScheduleKeys.add(uniqueKey);
        }

        if (time && units !== null) {
          scheduleInputs.push({
            weekday:
              frequency === 'specific_days' || frequency === 'weekly'
                ? schedule.weekday
                : null,
            day_of_month:
              frequency === 'monthly' ? schedule.dayOfMonth : null,
            hour: time.hour,
            minute: time.minute,
            dose_amount: parsedDoseAmount,
            dose_unit: parsedDoseAmount !== null ? doseUnit.trim() : null,
            units_per_dose: units,
          });
        }
      }
    }

    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0 || !parsedStart) {
      return { medicationInput: null, scheduleInputs: null };
    }

    return {
      medicationInput: {
        name: name.trim(),
        dosage: parsedDoseAmount !== null ? `${parsedDoseAmount} ${doseUnit.trim()}` : legacyDosage,
        form,
        color,
        secondary_color: secondaryColor,
        notes: notes.trim() || null,
        track_stock: trackStock,
        suspend_reminders_on_empty_stock:
          trackStock && suspendRemindersOnEmptyStock,
        ...(trackStock && parsedStock !== null && parsedThreshold !== null
          ? {
              stock_quantity: parsedStock,
              low_stock_threshold: parsedThreshold,
            }
          : {}),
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
      if (medicationId) {
        await updateMedication(
          medicationId,
          validated.medicationInput,
          frequency === 'once'
            ? [{
                weekday: null,
                day_of_month: null,
                hour: 0,
                minute: 0,
                dose_amount: parsePositiveNumber(doseAmount),
                dose_unit: parsePositiveNumber(doseAmount) !== null ? doseUnit.trim() : null,
                units_per_dose: parsePositiveNumber(oneTimeUnitsPerDose) ?? 1,
                enabled: false,
              }]
            : validated.scheduleInputs
        );
      } else {
        const newMedicationId = await createMedication(
          validated.medicationInput
        );

        try {
          const isOneTime = frequency === 'once';
          await replaceMedicationSchedules(
            newMedicationId,
            isOneTime
              ? [{
                  weekday: null,
                  day_of_month: null,
                  hour: 0,
                  minute: 0,
                  dose_amount: parsePositiveNumber(doseAmount),
                  dose_unit: parsePositiveNumber(doseAmount) !== null ? doseUnit.trim() : null,
                  units_per_dose: parsePositiveNumber(oneTimeUnitsPerDose) ?? 1,
                  enabled: false,
                }]
              : validated.scheduleInputs
          );
          if (isOneTime) {
            const parsedDate = parseArgentineDate(oneTimeDate)!;
            const parsedTime = parseTime(oneTimeTime)!;
            parsedDate.setHours(parsedTime.hour, parsedTime.minute, 0, 0);
            const doseId = await createDoseLog(newMedicationId, parsedDate, {
              dose_amount: parsePositiveNumber(doseAmount),
              dose_unit: parsePositiveNumber(doseAmount) !== null ? doseUnit.trim() : null,
              units_per_dose: parsePositiveNumber(oneTimeUnitsPerDose) ?? 1,
            });
            if (oneTimeAction === 'taken') {
              await markDoseTaken(doseId, undefined, parsedDate);
            }
          }
        } catch (scheduleError) {
          try {
            await deleteMedication(newMedicationId);
          } catch (cleanupError) {
            throw new Error(
              `No se pudieron guardar los horarios y tampoco se pudo revertir el medicamento creado. Verifica Botiquín. Error de horarios: ${getErrorMessage(scheduleError)}. Error de reversión: ${getErrorMessage(cleanupError)}`
            );
          }

          throw new Error(
            `No se guardaron los horarios. El medicamento se revirtió para evitar un registro incompleto. ${getErrorMessage(scheduleError)}`
          );
        }
      }

      router.back();
    } catch (error) {
      setSaveError(getErrorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  function setFrequencySelection(nextFrequency: MedicationFrequency): void {
    setFrequency(nextFrequency);
    setErrors((current) => {
      const next = { ...current };
      for (const field of Object.keys(next)) {
        if (field === 'intervalHours' && nextFrequency !== 'interval') {
          delete next[field];
        }
        if (field.startsWith('sos') && nextFrequency !== 'as_needed') {
          delete next[field];
        }
        if (field.startsWith('schedule-') && nextFrequency === 'as_needed') {
          delete next[field];
        }
        if (
          field.endsWith('-weekday') &&
          nextFrequency !== 'specific_days' &&
          nextFrequency !== 'weekly'
        ) {
          delete next[field];
        }
        if (
          field.endsWith('-month-day') &&
          nextFrequency !== 'monthly'
        ) {
          delete next[field];
        }
        if (
          field === 'scheduleCount' &&
          (nextFrequency === 'as_needed' || nextFrequency === 'once' ||
            (nextFrequency !== 'interval' && schedules.length > 0))
        ) {
          delete next[field];
        }
      }
      return next;
    });
  }

  if (medicationId && loadingMedication) {
    return (
      <SafeAreaView
        style={[stylesForTheme.container, { backgroundColor: palette.background }]}
        edges={['top', 'left', 'right', 'bottom']}
      >
        <SectionHeader
          title="Editar medicamento"
          rightAccessory={
            <IconButton
              icon="close"
              accessibilityLabel="Cerrar formulario"
              onPress={() => router.back()}
            />
          }
        />
        <View style={styles.loadingMedication}>
          <ActivityIndicator
            color={palette.primary}
            accessibilityLabel="Cargando medicamento"
          />
        </View>
      </SafeAreaView>
    );
  }

  if (medicationId && loadError) {
    return (
      <SafeAreaView
        style={[stylesForTheme.container, { backgroundColor: palette.background }]}
        edges={['top', 'left', 'right', 'bottom']}
      >
        <SectionHeader
          title="Editar medicamento"
          rightAccessory={
            <IconButton
              icon="close"
              accessibilityLabel="Cerrar formulario"
              onPress={() => router.back()}
            />
          }
        />
        <View style={styles.loadingMedication}>
          <Text style={{ color: palette.textPrimary, textAlign: 'center' }}>
            {loadError}
          </Text>
          <Button
            mode="outlined"
            onPress={() => setLoadAttempt((attempt) => attempt + 1)}
          >
            Reintentar
          </Button>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView
      style={[stylesForTheme.container, { backgroundColor: palette.background }]}
      edges={['top', 'left', 'right', 'bottom']}
    >
      <SectionHeader
        title={medicationId ? 'Editar medicamento' : 'Nuevo medicamento'}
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
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          ref={scrollViewRef}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          <Text style={stylesForTheme.sectionTitle}>Información básica</Text>
          <InputField
            {...getKeyboardProps('name')}
            label="Nombre del medicamento"
            value={name}
            onChangeText={setName}
            fieldError={errors.name}
            autoCapitalize="sentences"
          />
          <View style={styles.twoColumns}>
            <InputField
              {...getKeyboardProps('doseAmount')}
              label="Cantidad (opcional)"
              value={doseAmount}
              onChangeText={(value) => {
                setDoseAmount(value);
                setLegacyDosage('');
              }}
              fieldError={errors.doseAmount}
              keyboardType="decimal-pad"
            />
            <DoseUnitSelector
              value={doseUnit}
              custom={doseUnitCustom}
              onSelect={(unit, custom) => {
                setDoseUnit(unit);
                setDoseUnitCustom(custom);
              }}
            />
          </View>
          {doseUnitCustom ? (
            <InputField
              {...getKeyboardProps('doseUnitCustom')}
              label="Unidad personalizada"
              value={doseUnit}
              onChangeText={(value) => {
                setDoseUnit(value);
                setLegacyDosage('');
              }}
            />
          ) : null}
          <InputField
            {...getKeyboardProps('notes')}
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
          <Text style={stylesForTheme.helperText}>Color principal</Text>
          {renderColorChoices(color, (nextColor) => {
            setColor(nextColor);
            if (nextColor === secondaryColor) {
              setSecondaryColor(null);
              setSelectingSecondaryColor(false);
            }
          })}
          {secondaryColor !== null || selectingSecondaryColor ? (
            <>
              <Text style={stylesForTheme.helperText}>Segundo color</Text>
              {renderColorChoices(
                secondaryColor,
                (nextColor) => {
                  setSecondaryColor(nextColor);
                  setSelectingSecondaryColor(false);
                },
                color
              )}
              {secondaryColor !== null ? (
                <Button
                  mode="text"
                  icon="palette-swatch-outline"
                  onPress={() => {
                    setSecondaryColor(null);
                    setSelectingSecondaryColor(false);
                  }}
                  compact
                >
                  Usar un solo color
                </Button>
              ) : (
                <Button
                  mode="text"
                  onPress={() => setSelectingSecondaryColor(false)}
                  compact
                >
                  Cancelar
                </Button>
              )}
            </>
          ) : (
            <Button
              mode="text"
              icon="plus"
              onPress={() => setSelectingSecondaryColor(true)}
              compact
            >
              Agregar segundo color
            </Button>
          )}
          <View style={styles.colorPreview}>
            <MedicationColorIndicator
              color={color}
              secondaryColor={secondaryColor}
              size={42}
            />
            <Text style={stylesForTheme.helperText}>
              Previsualización: {MEDICATION_COLOR_OPTIONS[color].label}
              {secondaryColor
                ? ` y ${MEDICATION_COLOR_OPTIONS[secondaryColor].label}`
                : ''}
            </Text>
          </View>

          <Text style={stylesForTheme.sectionTitle}>Inventario</Text>
          <View style={styles.stockToggleRow}>
            <View style={styles.stockToggleText}>
              <Text style={[stylesForTheme.cardTitle, { color: palette.textPrimary }]}>
                Controlar stock
              </Text>
              <Text style={stylesForTheme.helperText}>
                {trackStock
                  ? 'Registrar y controlar las unidades disponibles.'
                  : 'El inventario no se descontará ni generará alertas.'}
              </Text>
            </View>
            <PaperSwitch
              value={trackStock}
              onValueChange={(enabled) => {
                setTrackStock(enabled);
                if (!enabled) {
                  setErrors((current) => {
                    const next = { ...current };
                    delete next.stock;
                    delete next.threshold;
                    return next;
                  });
                }
              }}
              color={palette.primary}
              accessibilityLabel="Controlar stock"
            />
          </View>
          {trackStock ? (
            <>
              <View style={styles.twoColumns}>
                <InputField
                  {...getKeyboardProps('stock')}
                  label={
                    form === 'syrup' || form === 'drops'
                      ? 'Stock inicial (frascos)'
                      : 'Stock inicial (unidades)'
                  }
                  value={stock}
                  onChangeText={setStock}
                  fieldError={errors.stock}
                  keyboardType="decimal-pad"
                />
                <InputField
                  {...getKeyboardProps('threshold')}
                  label={
                    form === 'syrup' || form === 'drops'
                      ? 'Avisar con (frascos)'
                      : 'Avisar con (unidades)'
                  }
                  value={threshold}
                  onChangeText={setThreshold}
                  fieldError={errors.threshold}
                  keyboardType="decimal-pad"
                />
              </View>
              <Text style={stylesForTheme.helperText}>
                {form === 'syrup' || form === 'drops'
                  ? 'El inventario de presentaciones líquidas se expresa en frascos.'
                  : 'Unidades de inventario disponibles y umbral para stock bajo.'}
              </Text>
              <View
                style={[styles.stockToggleRow, { marginTop: 12 }]}
              >
                <View style={styles.stockToggleText}>
                  <Text
                    style={[
                      stylesForTheme.cardTitle,
                      { color: palette.textPrimary },
                    ]}
                  >
                    Suspender recordatorios automáticamente cuando se agote el stock
                  </Text>
                  <Text style={stylesForTheme.helperText}>
                    Si sigue activa, se reactivarán al agregar stock. Una
                    suspensión manual no se quitará automáticamente. Desactivar
                    esta opción quita la suspensión por stock.
                  </Text>
                </View>
                <PaperSwitch
                  value={suspendRemindersOnEmptyStock}
                  onValueChange={setSuspendRemindersOnEmptyStock}
                  color={palette.primary}
                  accessibilityLabel="Suspender recordatorios automáticamente cuando se agote el stock"
                />
              </View>
            </>
          ) : null}
          <Text style={stylesForTheme.sectionTitle}>Vigencia</Text>
          <InputField
            {...getKeyboardProps('startDate')}
            label="Fecha de inicio"
            value={startDate}
            onChangeText={(value) =>
              setStartDate(formatArgentineDateInput(value))
            }
            fieldError={errors.startDate}
            keyboardType="number-pad"
            maxLength={10}
          />
          <InputField
            {...getKeyboardProps('endDate')}
            label="Fecha de finalización (opcional)"
            value={endDate}
            onChangeText={(value) =>
              setEndDate(formatArgentineDateInput(value))
            }
            fieldError={errors.endDate}
            keyboardType="number-pad"
            maxLength={10}
          />

          <Text style={stylesForTheme.sectionTitle}>Frecuencia</Text>
          <View style={styles.frequencyOptions}>
            {FREQUENCY_OPTIONS.map((option) => (
              <Pressable
                key={option.value}
                accessibilityRole="radio"
                accessibilityState={{ selected: frequency === option.value }}
                onPress={() => setFrequencySelection(option.value)}
                style={[
                  styles.frequencyCard,
                  {
                    backgroundColor:
                      frequency === option.value
                        ? palette.primaryContainer
                        : palette.surfaceCard,
                    borderColor:
                      frequency === option.value
                        ? palette.primary
                        : palette.outline,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.frequencyLabel,
                    {
                      color:
                        frequency === option.value
                          ? palette.onPrimaryContainer
                          : palette.textPrimary,
                    },
                  ]}
                >
                  {option.label}
                </Text>
                <Text
                  style={[
                    styles.frequencyDescription,
                    {
                      color:
                        frequency === option.value
                          ? palette.onPrimaryContainer
                          : palette.textSecondary,
                    },
                  ]}
                >
                  {option.description}
                </Text>
              </Pressable>
            ))}
          </View>

          {frequency === 'once' ? (
            <View style={[styles.doseCard, stylesForTheme.doseCard]}>
              <Text style={stylesForTheme.cardTitle}>Administración única</Text>
              <Text style={stylesForTheme.helperText}>Esta pauta no se repite ni crea recordatorios recurrentes.</Text>
              <InputField {...getKeyboardProps('oneTimeUnits')} label={isLiquidForm(form) ? 'Frascos de inventario por toma' : 'Unidades de inventario por toma'} value={oneTimeUnitsPerDose} onChangeText={setOneTimeUnitsPerDose} fieldError={errors.oneTimeUnits} keyboardType="decimal-pad" />
              <View style={styles.frequencyOptions}>
                <Pressable style={[styles.frequencyCard, { borderColor: oneTimeAction === 'taken' ? palette.primary : palette.outline, backgroundColor: oneTimeAction === 'taken' ? palette.primaryContainer : palette.surfaceCard }]} onPress={() => setOneTimeAction('taken')}>
                  <Text style={[styles.frequencyLabel, { color: palette.textPrimary }]}>Registrar como tomada</Text>
                  <Text style={[styles.frequencyDescription, { color: palette.textSecondary }]}>Indica cuándo la tomaste, aunque haya sido antes.</Text>
                </Pressable>
                <Pressable style={[styles.frequencyCard, { borderColor: oneTimeAction === 'scheduled' ? palette.primary : palette.outline, backgroundColor: oneTimeAction === 'scheduled' ? palette.primaryContainer : palette.surfaceCard }]} onPress={() => setOneTimeAction('scheduled')}>
                  <Text style={[styles.frequencyLabel, { color: palette.textPrimary }]}>Programar para después</Text>
                  <Text style={[styles.frequencyDescription, { color: palette.textSecondary }]}>Crear una única toma pendiente para el futuro.</Text>
                </Pressable>
              </View>
              <InputField {...getKeyboardProps('oneTimeDate')} label="Fecha (DD/MM/AAAA)" value={oneTimeDate} onChangeText={(value) => setOneTimeDate(formatArgentineDateInput(value))} fieldError={errors.oneTimeDate} keyboardType="number-pad" maxLength={10} />
              <TimeSelector value={oneTimeTime} onSelect={setOneTimeTime} error={errors.oneTimeTime} />
            </View>
          ) : null}

          {frequency === 'interval' ? (
            <InputField
              {...getKeyboardProps('intervalHours')}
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
                Dosis de uso ocasional (registro anterior)
              </Text>
              <Text style={stylesForTheme.helperText}>
                Cantidad farmacológica y unidades de inventario que se
                descontarán por cada registro
                {isLiquidForm(form) ? ' (frascos por toma)' : ''}.
              </Text>
              <Text style={stylesForTheme.helperText}>
                Dosis farmacológica: {parsePositiveNumber(doseAmount) !== null ? `${parsePositiveNumber(doseAmount)} ${doseUnit}` : 'No especificada'}
              </Text>
               <InputField
                {...getKeyboardProps('sosUnits')}
                label={
                  isLiquidForm(form)
                    ? 'Frascos de inventario por toma'
                    : 'Unidades de inventario por toma'
                }
                value={sosDose.unitsPerDose}
                onChangeText={(unitsPerDose) =>
                  setSosDose((current) => ({ ...current, unitsPerDose }))
                }
                fieldError={errors.sosUnits}
                keyboardType="decimal-pad"
              />
            </View>
          ) : frequency === 'once' ? null : (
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
                    {frequency === 'specific_days' || frequency === 'weekly' ? (
                      <>
                        <Text style={stylesForTheme.helperText}>
                          {frequency === 'weekly'
                            ? 'Selecciona el día de la semana para este horario. Agrega otro horario para cada día u hora adicional.'
                            : 'Selecciona el día de la semana para este horario.'}
                        </Text>
                        <View style={styles.weekdayRow}>
                          {WEEKDAYS.map((day) => (
                            <Chip
                              key={day.value}
                              compact
                              selected={schedule.weekday === day.value}
                              onPress={() => {
                                updateSchedule(schedule.key, {
                                  weekday: day.value,
                                  dayOfMonth: null,
                                })
                                clearFieldError(`${prefix}-weekday`);
                              }}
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
                    {frequency === 'monthly' ? (
                        <>
                          <Text style={stylesForTheme.helperText}>
                            Selecciona un día del mes para este horario. Los días
                            que no existen en un mes no generan una toma.
                          </Text>
                          <View style={styles.monthDayRow}>
                            {MONTH_DAYS.map((day) => (
                              <Chip
                                key={day}
                                compact
                                selected={schedule.dayOfMonth === day}
                                onPress={() => {
                                  updateSchedule(schedule.key, {
                                    weekday: null,
                                    dayOfMonth: day,
                                  });
                                  clearFieldError(`${prefix}-month-day`);
                                }}
                                accessibilityLabel={`Día ${day} del mes`}
                              >
                                {day}
                              </Chip>
                            ))}
                          </View>
                          {errors[`${prefix}-month-day`] ? (
                            <HelperText type="error" visible>
                              {errors[`${prefix}-month-day`]}
                            </HelperText>
                          ) : null}
                        </>
                    ) : null}
                    <View style={styles.twoColumns}>
                      <TimeSelector
                        value={schedule.time}
                        onSelect={(time) => {
                          updateSchedule(schedule.key, { time });
                          clearFieldError(`${prefix}-time`);
                        }}
                        error={errors[`${prefix}-time`]}
                      />
                      <Text style={stylesForTheme.helperText}>
                        Dosis: {parsePositiveNumber(doseAmount) !== null ? `${parsePositiveNumber(doseAmount)} ${doseUnit}` : 'No especificada'}
                      </Text>
                    </View>

                    <InputField
                      {...getKeyboardProps(`${prefix}-units`)}
                      label={
                        isLiquidForm(form)
                          ? 'Frascos de inventario por toma'
                          : 'Unidades de inventario por toma'
                      }
                      value={schedule.unitsPerDose}
                      onChangeText={(unitsPerDose) =>
                        updateSchedule(schedule.key, { unitsPerDose })
                      }
                      fieldError={errors[`${prefix}-units`]}
                      keyboardType="decimal-pad"
                    />
                    <Text style={stylesForTheme.helperText}>
                      La cantidad farmacológica es independiente de las
                      unidades de inventario por toma.
                      {isLiquidForm(form)
                        ? ' El stock líquido se controla en frascos.'
                        : ''}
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
            {medicationId ? 'Guardar cambios' : 'Guardar medicamento'}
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
  loadingMedication: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
    padding: 24,
  },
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
  stockToggleRow: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 8,
  },
  stockToggleText: {
    flex: 1,
  },
  frequencyOptions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 8,
  },
  frequencyCard: {
    width: '48%',
    minHeight: 88,
    padding: 12,
    borderWidth: 1,
    borderRadius: 16,
    justifyContent: 'center',
    gap: 4,
  },
  frequencyLabel: {
    fontFamily: fontFamilies.semiBold,
    fontSize: 13,
  },
  frequencyDescription: {
    fontFamily: fontFamilies.regular,
    fontSize: 11,
    lineHeight: 16,
  },
  colorRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 8,
  },
  colorPreview: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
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
    alignItems: 'flex-start',
    gap: 10,
  },
  unitSelector: {
    justifyContent: 'flex-start',
  },
  unitSelectorButton: {
    minHeight: 40,
  },
  timeSelectorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  timeSelectorPart: {
    flex: 1,
  },
  timeSeparator: {
    fontSize: 18,
    fontWeight: '600',
  },
  timeMenu: {
    maxHeight: 320,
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
  monthDayRow: {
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