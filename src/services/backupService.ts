import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { Directory, File } from 'expo-file-system';
import type { SQLiteDatabase } from 'expo-sqlite';
import Storage from 'expo-sqlite/kv-store';
import { getDatabase, withDatabaseTransaction } from '../database/database';
import {
  DEFAULT_REMINDER_PREFERENCES,
  getReminderPreferences,
  saveReminderPreferences,
  type ReminderPreferences,
} from './reminderPreferences';
import { syncMedicationRemindersAfterChange } from './reminderSync';
import {
  cancelAllMedicationReminders,
  configureMedicationActions,
} from './notificationService';

const BACKUP_FORMAT = 'mis-medicamentos-backup';
const BACKUP_VERSION = 1;
const MAX_BACKUP_BYTES = 15 * 1024 * 1024;
const THEME_PREFERENCE_KEY = 'mis-medicamentos.theme-preference';

type ThemePreference = 'system' | 'light' | 'dark';
type SqlValue = string | number | null;
type BackupRow = Record<string, SqlValue>;

const MEDICATION_COLUMNS = [
  'id', 'name', 'dosage', 'form', 'color', 'secondary_color', 'notes',
  'stock_quantity', 'track_stock', 'suspend_reminders_on_empty_stock',
  'reminder_suspension_reason', 'reminders_enabled', 'reminders_enabled_since',
  'low_stock_threshold', 'start_date', 'end_date', 'frequency_type',
  'frequency_cycle', 'interval_hours', 'active', 'created_at', 'updated_at',
] as const;

const SCHEDULE_COLUMNS = [
  'id', 'medication_id', 'weekday', 'day_of_month', 'hour', 'minute',
  'dose_amount', 'dose_unit', 'units_per_dose', 'enabled',
] as const;

const DOSE_LOG_COLUMNS = [
  'id', 'medication_id', 'scheduled_at', 'taken_at', 'status', 'dose_amount',
  'dose_unit', 'units_per_dose', 'medication_name_snapshot',
  'medication_color_snapshot', 'secondary_color_snapshot', 'dose_type',
  'stock_deducted', 'notes', 'created_at', 'updated_at',
] as const;

interface BackupPayload {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  createdAt: string;
  data: {
    medications: BackupRow[];
    schedules: BackupRow[];
    doseLogs: BackupRow[];
    preferences: {
      theme: ThemePreference;
      reminders: ReminderPreferences;
    };
  };
}

export interface BackupPreview {
  fileName: string;
  createdAt: string;
  medicationCount: number;
  scheduleCount: number;
  doseLogCount: number;
}

export interface BackupSelection {
  preview: BackupPreview;
  payload: BackupPayload;
}

export interface BackupRestoreResult {
  reminderWarnings: string[];
  preferenceWarning: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isThemePreference(value: unknown): value is ThemePreference {
  return value === 'system' || value === 'light' || value === 'dark';
}

function isReminderPreferences(value: unknown): value is ReminderPreferences {
  if (!isRecord(value)) return false;
  return (
    [5, 10, 15, 30, 60].includes(value.snoozeMinutes as number) &&
    [0, 1, 2, 3, 5].includes(value.maxSnoozes as number)
  );
}

function assertRows(
  value: unknown,
  label: string,
  columns: readonly string[],
  requiredColumns: readonly string[]
): BackupRow[] {
  if (!Array.isArray(value) || value.length > 50000) {
    throw new Error('La sección ' + label + ' no tiene un formato válido.');
  }

  const ids = new Set<string>();
  return value.map((item, index) => {
    if (!isRecord(item)) {
      throw new Error('El registro ' + (index + 1) + ' de ' + label + ' no es válido.');
    }

    const row: BackupRow = {};
    for (const column of columns) {
      const field = item[column];
      if (
        field !== null &&
        typeof field !== 'string' &&
        (typeof field !== 'number' || !Number.isFinite(field))
      ) {
        throw new Error('El campo ' + column + ' de ' + label + ' no es válido.');
      }
      if (requiredColumns.includes(column) && (field === null || field === undefined)) {
        throw new Error('Falta el campo obligatorio ' + column + ' en ' + label + '.');
      }
      if (field === undefined) {
        throw new Error('Falta el campo ' + column + ' en ' + label + '.');
      }
      row[column] = field as SqlValue;
    }

    if (typeof row.id !== 'string' || !row.id.trim() || ids.has(row.id)) {
      throw new Error('Hay identificadores inválidos o repetidos en ' + label + '.');
    }
    ids.add(row.id);
    return row;
  });
}

function validatePayload(value: unknown): BackupPayload {
  if (!isRecord(value) || value.format !== BACKUP_FORMAT) {
    throw new Error('El archivo no corresponde a una copia de Mis Medicamentos.');
  }
  if (value.version !== BACKUP_VERSION) {
    throw new Error('La versión de esta copia no es compatible con esta aplicación.');
  }
  if (
    typeof value.createdAt !== 'string' ||
    Number.isNaN(Date.parse(value.createdAt)) ||
    !isRecord(value.data) ||
    !isRecord(value.data.preferences)
  ) {
    throw new Error('La estructura de la copia está incompleta o dañada.');
  }

  const preferences = value.data.preferences;
  if (
    !isThemePreference(preferences.theme) ||
    !isReminderPreferences(preferences.reminders)
  ) {
    throw new Error('Las preferencias incluidas en la copia no son válidas.');
  }

  const medications = assertRows(value.data.medications, 'medicamentos', MEDICATION_COLUMNS, [
    'id', 'name', 'dosage', 'form', 'color', 'stock_quantity', 'track_stock',
    'suspend_reminders_on_empty_stock', 'reminder_suspension_reason',
    'reminders_enabled', 'low_stock_threshold', 'frequency_type',
    'frequency_cycle', 'active', 'created_at', 'updated_at',
  ]);
  const schedules = assertRows(value.data.schedules, 'horarios', SCHEDULE_COLUMNS, [
    'id', 'medication_id', 'hour', 'minute', 'units_per_dose', 'enabled',
  ]);
  const doseLogs = assertRows(value.data.doseLogs, 'historial', DOSE_LOG_COLUMNS, [
    'id', 'scheduled_at', 'status', 'units_per_dose', 'stock_deducted',
    'created_at', 'updated_at',
  ]);

  const medicationIds = new Set(medications.map((row) => row.id));
  for (const schedule of schedules) {
    if (typeof schedule.medication_id !== 'string' || !medicationIds.has(schedule.medication_id)) {
      throw new Error('La copia contiene un horario sin medicamento asociado.');
    }
  }
  for (const dose of doseLogs) {
    if (dose.medication_id !== null && (
      typeof dose.medication_id !== 'string' || !medicationIds.has(dose.medication_id)
    )) {
      throw new Error('La copia contiene una toma con un medicamento inexistente.');
    }
  }

  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: value.createdAt,
    data: {
      medications,
      schedules,
      doseLogs,
      preferences: {
        theme: preferences.theme,
        reminders: preferences.reminders,
      },
    },
  };
}

function isPickerCancelled(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes('ERR_PICKER_CANCELLED') ||
    message.includes('E_PICKER_CANCELLED') ||
    message.toLowerCase().includes('cancelled');
}

function getFileTimestamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

async function readBackupSnapshot(): Promise<BackupPayload> {
  const db = await getDatabase();
  const [theme, reminders, tables] = await Promise.all([
    Storage.getItem(THEME_PREFERENCE_KEY),
    getReminderPreferences(),
    withDatabaseTransaction(db, async (transaction) => {
      const medications = await transaction.getAllAsync<BackupRow>(
        'SELECT ' + MEDICATION_COLUMNS.join(', ') + ' FROM medications ORDER BY created_at, id'
      );
      const schedules = await transaction.getAllAsync<BackupRow>(
        'SELECT ' + SCHEDULE_COLUMNS.join(', ') + ' FROM medication_schedules ORDER BY medication_id, id'
      );
      const doseLogs = await transaction.getAllAsync<BackupRow>(
        'SELECT ' + DOSE_LOG_COLUMNS.join(', ') + ' FROM dose_logs ORDER BY scheduled_at, id'
      );
      return { medications, schedules, doseLogs };
    }),
  ]);

  return validatePayload({
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: new Date().toISOString(),
    data: {
      ...tables,
      preferences: {
        theme: isThemePreference(theme) ? theme : 'system',
        reminders: reminders ?? DEFAULT_REMINDER_PREFERENCES,
      },
    },
  });
}

export async function createBackupFile(): Promise<string | null> {
  if (Platform.OS !== 'android') {
    throw new Error('La selección de carpeta para guardar copias está disponible en Android.');
  }

  let directory: Directory;
  try {
    directory = await Directory.pickDirectoryAsync();
  } catch (error) {
    if (isPickerCancelled(error)) return null;
    throw error;
  }

  const payload = await readBackupSnapshot();
  const fileName = 'mis-medicamentos-' + getFileTimestamp() + '.json';
  const file = directory.createFile(fileName, 'application/json');
  await file.write(JSON.stringify(payload, null, 2));
  if (file.size > MAX_BACKUP_BYTES) {
    file.delete();
    throw new Error('La copia supera el tamaño máximo permitido de 15 MB.');
  }
  return fileName;
}

export async function selectBackupFile(): Promise<BackupSelection | null> {
  let file: File;
  try {
    const result = await File.pickFileAsync({ mimeTypes: '*/*' });
    if (result.canceled) return null;
    file = result.result;
  } catch (error) {
    if (isPickerCancelled(error)) return null;
    throw error;
  }

  if (file.size > MAX_BACKUP_BYTES) {
    throw new Error('El archivo supera el tamaño máximo permitido de 15 MB.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(await file.text());
  } catch {
    throw new Error('No se pudo leer el archivo. Verificá que sea una copia JSON válida.');
  }

  const payload = validatePayload(parsed);
  return {
    preview: {
      fileName: file.name,
      createdAt: payload.createdAt,
      medicationCount: payload.data.medications.length,
      scheduleCount: payload.data.schedules.length,
      doseLogCount: payload.data.doseLogs.length,
    },
    payload,
  };
}

async function insertRows(
  transaction: SQLiteDatabase,
  table: string,
  columns: readonly string[],
  rows: BackupRow[]
): Promise<void> {
  if (rows.length === 0) return;
  const placeholders = columns.map(() => '?').join(', ');
  const sql = 'INSERT INTO ' + table + ' (' + columns.join(', ') +
    ') VALUES (' + placeholders + ')';

  for (const row of rows) {
    const values = columns.map((column) => row[column]) as SqlValue[];
    await transaction.runAsync(sql, ...values);
  }
}

export async function restoreBackup(
  selection: BackupSelection
): Promise<BackupRestoreResult> {
  const payload = validatePayload(selection.payload);
  const db = await getDatabase();
  const previousTheme = await Storage.getItem(THEME_PREFERENCE_KEY);
  const previousReminderPreferences = await getReminderPreferences();

  try {
    // Keep notification cleanup inside the recovery boundary: if cancellation
    // or dismissal fails partway through, rebuild reminders from the current DB.
    await cancelAllMedicationReminders();
    await Notifications.dismissAllNotificationsAsync();

    await withDatabaseTransaction(
      db,
      async (transaction) => {
        await transaction.execAsync(
          'DELETE FROM notification_reminders; ' +
          'DELETE FROM dose_logs; ' +
          'DELETE FROM medication_schedules; ' +
          'DELETE FROM medications;'
        );

        await insertRows(transaction, 'medications', MEDICATION_COLUMNS, payload.data.medications);
        await insertRows(transaction, 'medication_schedules', SCHEDULE_COLUMNS, payload.data.schedules);
        await insertRows(transaction, 'dose_logs', DOSE_LOG_COLUMNS, payload.data.doseLogs);

        const violations = await transaction.getAllAsync<{ table: string }>(
          'PRAGMA foreign_key_check'
        );
        if (violations.length > 0) {
          throw new Error('La copia contiene relaciones entre datos que no son válidas.');
        }
      },
      { exclusive: Platform.OS !== 'web' }
    );
  } catch (error) {
    try {
      await syncMedicationRemindersAfterChange(
        'recuperar recordatorios después de una restauración fallida'
      );
    } catch {
      // Preserve the original restore error.
    }
    throw error;
  }

  let preferenceWarning: string | null = null;
  try {
    await Storage.setItem(THEME_PREFERENCE_KEY, payload.data.preferences.theme);
    await saveReminderPreferences(payload.data.preferences.reminders);
  } catch (error) {
    preferenceWarning = error instanceof Error
      ? error.message
      : 'No se pudieron restaurar todas las preferencias.';
    try {
      if (previousTheme === null) {
        await Storage.removeItem(THEME_PREFERENCE_KEY);
      } else {
        await Storage.setItem(THEME_PREFERENCE_KEY, previousTheme);
      }
      await saveReminderPreferences(previousReminderPreferences);
    } catch {
      preferenceWarning += ' No se pudieron recuperar las preferencias anteriores.';
    }
  }

  const reminderWarnings: string[] = [];
  try {
    await configureMedicationActions();
  } catch (error) {
    reminderWarnings.push(
      error instanceof Error ? error.message : 'No se pudieron actualizar las acciones de notificación.'
    );
  }
  try {
    const result = await syncMedicationRemindersAfterChange('restaurar una copia de seguridad');
    reminderWarnings.push(...result.errors, ...result.warnings);
  } catch (error) {
    reminderWarnings.push(
      error instanceof Error ? error.message : 'No se pudieron reconstruir todos los recordatorios.'
    );
  }

  return { reminderWarnings, preferenceWarning };
}
