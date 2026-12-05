import { Platform } from 'react-native';
import type { SQLiteDatabase } from 'expo-sqlite';
import { getDatabase, withDatabaseTransaction } from './database';
import {
  getSchedulesForMedication,
  replaceMedicationSchedules,
  type MedicationSchedule,
  type MedicationScheduleInput,
} from './scheduleRepository';
import {
  cancelMedicationReminders,
  syncMedicationRemindersAfterChange,
} from '../services/reminderSync';
import {
  isDoseOnCurrentSchedule,
  type DoseScheduleCandidate,
  type ScheduleCandidate,
} from '../services/scheduleEngine';
import {
  fromStoredFrequency,
  toStoredFrequency,
  type MedicationFrequency,
  type MedicationFrequencyCycle,
  type StoredMedicationFrequency,
} from './medicationFrequency';
import {
  isMedicationColor,
  type MedicationColor,
} from '../constants/medicationColors';

export type { MedicationFrequency } from './medicationFrequency';
export type { MedicationColor } from '../constants/medicationColors';

export type MedicationForm =
  | 'tablet'
  | 'oval'
  | 'capsule'
  | 'drops'
  | 'syrup'
  | 'sachet';

export type ReminderSuspensionReason = 'none' | 'manual' | 'stock';
export type MedicationDeletionMode = 'preserve_history' | 'delete_history';

export interface Medication {
  id: string;
  name: string;
  dosage: string;
  form: MedicationForm;
  color: MedicationColor;
  secondary_color?: MedicationColor | null;
  notes: string | null;
  stock_quantity: number;
  track_stock: number;
  suspend_reminders_on_empty_stock: number;
  reminder_suspension_reason: ReminderSuspensionReason;
  reminders_enabled: number;
  reminders_enabled_since: string | null;
  low_stock_threshold: number;
  start_date: string | null;
  end_date: string | null;
  frequency_type: MedicationFrequency;
  interval_hours: number | null;
  active: number;
  created_at: string;
  updated_at: string;
}

export interface MedicationInput {
  name: string;
  dosage: string;
  form?: MedicationForm;
  color?: MedicationColor;
  secondary_color?: MedicationColor | null;
  notes?: string | null;
  stock_quantity?: number;
  track_stock?: boolean;
  suspend_reminders_on_empty_stock?: boolean;
  low_stock_threshold?: number;
  start_date?: string | null;
  end_date?: string | null;
  frequency_type?: MedicationFrequency;
  interval_hours?: number | null;
  active?: boolean;
}

type MedicationRow = Omit<Medication, 'frequency_type'> & {
  frequency_type: StoredMedicationFrequency;
  frequency_cycle: MedicationFrequencyCycle;
};

function mapMedicationRow(row: MedicationRow): Medication {
  const { frequency_cycle, frequency_type, ...medication } = row;
  return {
    ...medication,
    frequency_type: fromStoredFrequency(frequency_type, frequency_cycle),
  };
}

function generateId(): string {
  return `${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 11)}`;
}

async function withMedicationTransaction<T = void>(
  db: SQLiteDatabase,
  task: (transaction: SQLiteDatabase) => Promise<T>
): Promise<T> {
  return await withDatabaseTransaction(db, task, {
    exclusive: Platform.OS !== 'web',
  });
}

function validateMedication(input: MedicationInput): void {
  if (!input.name.trim()) {
    throw new Error('El nombre del medicamento es obligatorio.');
  }

  if (!input.dosage.trim()) {
    throw new Error('La dosis es obligatoria.');
  }

  if (input.color !== undefined && !isMedicationColor(input.color)) {
    throw new Error('El color del medicamento no es válido.');
  }

  if (
    input.secondary_color !== undefined &&
    input.secondary_color !== null &&
    !isMedicationColor(input.secondary_color)
  ) {
    throw new Error('El segundo color del medicamento no es válido.');
  }

  if (
    input.secondary_color !== undefined &&
    input.secondary_color !== null &&
    input.secondary_color === (input.color ?? 'white')
  ) {
    throw new Error('Los dos colores del medicamento deben ser distintos.');
  }

  if (
    input.track_stock !== undefined &&
    typeof input.track_stock !== 'boolean'
  ) {
    throw new Error('La opción de control de stock no es válida.');
  }

  if (
    input.suspend_reminders_on_empty_stock !== undefined &&
    typeof input.suspend_reminders_on_empty_stock !== 'boolean'
  ) {
    throw new Error('La opción de suspensión automática no es válida.');
  }

  const stock = input.stock_quantity ?? 0;
  const threshold = input.low_stock_threshold ?? 5;

  if (!Number.isFinite(stock) || stock < 0) {
    throw new Error('El stock no puede ser negativo.');
  }

  if (!Number.isFinite(threshold) || threshold < 0) {
    throw new Error('El umbral de stock no puede ser negativo.');
  }

  if (
    input.frequency_type === 'interval' &&
    (!input.interval_hours ||
      !Number.isInteger(input.interval_hours) ||
      input.interval_hours <= 0)
  ) {
    throw new Error('El intervalo debe ser un número entero positivo.');
  }
}

function scheduleSignature(
  schedule: MedicationSchedule | MedicationScheduleInput
): string {
  return [
    schedule.weekday ?? '',
    schedule.day_of_month ?? '',
    schedule.hour,
    schedule.minute,
    schedule.dose_amount,
    schedule.dose_unit.trim(),
    schedule.units_per_dose,
    schedule.enabled === false || schedule.enabled === 0 ? 0 : 1,
  ].join('|');
}

function schedulesMatch(
  current: MedicationSchedule[],
  proposed: MedicationScheduleInput[]
): boolean {
  if (current.length !== proposed.length) return false;

  const currentSignatures = current.map(scheduleSignature).sort();
  const proposedSignatures = proposed.map(scheduleSignature).sort();
  return currentSignatures.every(
    (signature, index) => signature === proposedSignatures[index]
  );
}

export async function createMedication(
  input: MedicationInput
): Promise<string> {
  validateMedication(input);

  const db = await getDatabase();
  const id = generateId();
  const now = new Date().toISOString();
  const storedFrequency = toStoredFrequency(
    input.frequency_type ?? 'daily'
  );
  const trackStock = input.track_stock === false ? 0 : 1;
  const suspendOnEmptyStock =
    trackStock === 1 && input.suspend_reminders_on_empty_stock === true
      ? 1
      : 0;
  const stockQuantity = input.stock_quantity ?? 0;
  const suspensionReason: ReminderSuspensionReason =
    suspendOnEmptyStock === 1 && stockQuantity <= 0 ? 'stock' : 'none';

  await db.runAsync(
    `INSERT INTO medications (
      id,
      name,
      dosage,
      form,
      color,
      secondary_color,
      notes,
      stock_quantity,
      track_stock,
      suspend_reminders_on_empty_stock,
      reminder_suspension_reason,
      reminders_enabled,
      reminders_enabled_since,
      low_stock_threshold,
      start_date,
      end_date,
      frequency_type,
      frequency_cycle,
      interval_hours,
      active,
      created_at,
      updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    input.name.trim(),
    input.dosage.trim(),
    input.form ?? 'tablet',
    input.color ?? 'white',
    input.secondary_color ?? null,
    input.notes ?? null,
    stockQuantity,
    trackStock,
    suspendOnEmptyStock,
    suspensionReason,
    1,
    null,
    input.low_stock_threshold ?? 5,
    input.start_date ?? null,
    input.end_date ?? null,
    storedFrequency.frequency_type,
    storedFrequency.frequency_cycle,
    input.interval_hours ?? null,
    input.active === false ? 0 : 1,
    now,
    now
  );

  return id;
}

export async function getMedicationById(
  id: string
): Promise<Medication | null> {
  const db = await getDatabase();

  const row = await db.getFirstAsync<MedicationRow>(
    'SELECT * FROM medications WHERE id = ?',
    id
  );
  return row ? mapMedicationRow(row) : null;
}

export async function getAllMedications(): Promise<Medication[]> {
  const db = await getDatabase();

  const rows = await db.getAllAsync<MedicationRow>(
    'SELECT * FROM medications ORDER BY active DESC, name COLLATE NOCASE ASC'
  );
  return rows.map(mapMedicationRow);
}

export async function getActiveMedications(): Promise<Medication[]> {
  const db = await getDatabase();

  const rows = await db.getAllAsync<MedicationRow>(
    `SELECT * FROM medications
     WHERE active = 1
     ORDER BY name COLLATE NOCASE ASC`
  );
  return rows.map(mapMedicationRow);
}

export async function setMedicationRemindersEnabled(
  id: string,
  enabled: boolean
): Promise<{
  reminders_enabled: number;
  reminders_enabled_since: string | null;
  synchronization_errors: string[];
}> {
  if (typeof enabled !== 'boolean') {
    throw new Error('El estado de los recordatorios no es válido.');
  }

  const db = await getDatabase();
  const remindersEnabled = enabled ? 1 : 0;
  let remindersEnabledSince: string | null = null;
  let synchronizationErrors: string[] = [];
  let changed = false;

  await withMedicationTransaction(db, async (transaction) => {
    const medication = await transaction.getFirstAsync<{
      reminders_enabled: number;
      reminders_enabled_since: string | null;
    }>(
      `SELECT reminders_enabled, reminders_enabled_since
       FROM medications
       WHERE id = ?`,
      id
    );

    if (!medication) {
      throw new Error('No se encontró el medicamento.');
    }

    remindersEnabledSince = medication.reminders_enabled_since;
    if (medication.reminders_enabled === remindersEnabled) return;

    const now = new Date().toISOString();
    remindersEnabledSince = enabled ? now : medication.reminders_enabled_since;
    const result = await transaction.runAsync(
      `UPDATE medications
       SET reminders_enabled = ?,
           reminders_enabled_since = ?,
           updated_at = ?
       WHERE id = ?`,
      remindersEnabled,
      remindersEnabledSince,
      now,
      id
    );

    if (result.changes === 0) {
      throw new Error('No se pudo actualizar la configuración de recordatorios.');
    }

    changed = true;
  });

  if (changed) {
    const changeDescription = enabled
      ? 'activar recordatorios'
      : 'desactivar recordatorios';
    try {
      const syncResult = await syncMedicationRemindersAfterChange(
        changeDescription,
        { updateExistingPendingDoses: false }
      );
      synchronizationErrors = syncResult.errors;
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Error desconocido';
      console.error(
        `No se pudieron sincronizar recordatorios después de ${changeDescription}:`,
        error
      );
      synchronizationErrors = [message];
    }
  }

  return {
    reminders_enabled: remindersEnabled,
    reminders_enabled_since: remindersEnabledSince,
    synchronization_errors: synchronizationErrors,
  };
}

export async function updateMedication(
  id: string,
  input: MedicationInput,
  schedules?: MedicationScheduleInput[]
): Promise<void> {
  validateMedication(input);

  const db = await getDatabase();
  const current = await db.getFirstAsync<{
    name: string;
    dosage: string;
    secondary_color: MedicationColor | null;
    low_stock_threshold: number;
    start_date: string | null;
    end_date: string | null;
    interval_hours: number | null;
    active: number;
    frequency_cycle: MedicationFrequencyCycle;
    frequency_type: StoredMedicationFrequency;
  }>(
    `SELECT name, dosage, secondary_color, low_stock_threshold,
            start_date, end_date, frequency_type, frequency_cycle,
            interval_hours, active
     FROM medications
     WHERE id = ?`,
    id
  );

  if (!current) {
    throw new Error('No se encontró el medicamento para actualizar.');
  }

  const primaryColor = input.color ?? 'white';
  const requestedSecondaryColor =
    input.secondary_color === undefined
      ? current.secondary_color
      : input.secondary_color;
  const secondaryColor =
    requestedSecondaryColor === primaryColor
      ? null
      : requestedSecondaryColor;
  const active =
    input.active === undefined
      ? current.active
      : input.active
        ? 1
        : 0;
  const currentFrequency = fromStoredFrequency(
    current.frequency_type,
    current.frequency_cycle
  );
  const storedFrequency = toStoredFrequency(
    input.frequency_type ?? 'daily'
  );
  const currentSchedules =
    schedules === undefined ? [] : await getSchedulesForMedication(id);
  const schedulesChanged =
    schedules !== undefined && !schedulesMatch(currentSchedules, schedules);
  const doseConfigurationChanged =
    schedulesChanged ||
    current.start_date !== (input.start_date ?? null) ||
    current.end_date !== (input.end_date ?? null) ||
    currentFrequency !== (input.frequency_type ?? 'daily') ||
    current.interval_hours !== (input.interval_hours ?? null) ||
    current.active !== active;
  const reminderConfigurationChanged =
    current.name !== input.name.trim() ||
    current.dosage !== input.dosage.trim() ||
    doseConfigurationChanged;

  const now = new Date().toISOString();
  let suspensionChanged = false;

  await withMedicationTransaction(db, async (transaction) => {
    const latestReminderState = await transaction.getFirstAsync<{
      stock_quantity: number;
      track_stock: number;
      suspend_reminders_on_empty_stock: number;
      reminder_suspension_reason: ReminderSuspensionReason;
      reminders_enabled: number;
      active: number;
    }>(
      `SELECT stock_quantity, track_stock,
              suspend_reminders_on_empty_stock, reminder_suspension_reason,
              reminders_enabled, active
       FROM medications
       WHERE id = ?`,
      id
    );

    if (!latestReminderState) {
      throw new Error('No se encontró el medicamento para actualizar.');
    }

    const trackStock =
      input.track_stock === undefined
        ? latestReminderState.track_stock
        : input.track_stock
          ? 1
          : 0;
    const stockQuantity =
      input.stock_quantity ?? latestReminderState.stock_quantity;
    const suspendOnEmptyStock =
      trackStock === 1 &&
      (input.suspend_reminders_on_empty_stock === undefined
        ? latestReminderState.suspend_reminders_on_empty_stock === 1
        : input.suspend_reminders_on_empty_stock)
        ? 1
        : 0;
    let suspensionReason = latestReminderState.reminder_suspension_reason;
    if (suspensionReason !== 'manual') {
      suspensionReason =
        trackStock === 1 &&
        suspendOnEmptyStock === 1 &&
        stockQuantity <= 0
          ? 'stock'
          : 'none';
    }
    suspensionChanged =
      suspensionReason !== latestReminderState.reminder_suspension_reason;
    const resumedScheduling =
      (latestReminderState.reminder_suspension_reason !== 'none' &&
        suspensionReason === 'none') ||
      (latestReminderState.active === 0 && active === 1);

    const result = await transaction.runAsync(
      `UPDATE medications SET
        name = ?,
        dosage = ?,
        form = ?,
        color = ?,
        secondary_color = ?,
        notes = ?,
        stock_quantity = ?,
        track_stock = ?,
        suspend_reminders_on_empty_stock = ?,
        reminder_suspension_reason = ?,
        low_stock_threshold = ?,
        start_date = ?,
        end_date = ?,
        frequency_type = ?,
        frequency_cycle = ?,
        interval_hours = ?,
        active = ?,
        reminders_enabled_since = CASE
          WHEN reminders_enabled = 1 AND ? = 1 THEN ?
          ELSE reminders_enabled_since
        END,
        updated_at = ?
      WHERE id = ?`,
      input.name.trim(),
      input.dosage.trim(),
      input.form ?? 'tablet',
      primaryColor,
      secondaryColor,
      input.notes ?? null,
      stockQuantity,
      trackStock,
      suspendOnEmptyStock,
      suspensionReason,
      input.low_stock_threshold ?? current.low_stock_threshold,
      input.start_date ?? null,
      input.end_date ?? null,
      storedFrequency.frequency_type,
      storedFrequency.frequency_cycle,
      input.interval_hours ?? null,
      active,
      resumedScheduling ? 1 : 0,
      now,
      now,
      id
    );
    if (result.changes === 0) {
      throw new Error('No se encontró el medicamento para actualizar.');
    }

    if (schedulesChanged && schedules) {
      await replaceMedicationSchedules(id, schedules, { transaction });
    }

    if (doseConfigurationChanged) {
      const currentSchedules =
        await transaction.getAllAsync<ScheduleCandidate>(
          `SELECT id, medication_id, weekday, day_of_month, hour, minute,
                  dose_amount, dose_unit, units_per_dose, enabled
           FROM medication_schedules
           WHERE medication_id = ? AND enabled = 1`,
          id
        );
      const futurePendingDoses = await transaction.getAllAsync<
        DoseScheduleCandidate & { id: string }
      >(
        `SELECT id, medication_id, scheduled_at,
                dose_amount, dose_unit, units_per_dose
         FROM dose_logs
         WHERE medication_id = ?
           AND status = 'pending'
           AND scheduled_at >= ?`,
        id,
        now
      );

      const currentSchedule = {
        id,
        frequency_type: input.frequency_type ?? 'daily',
        interval_hours: input.interval_hours ?? null,
        start_date: input.start_date ?? null,
        end_date: input.end_date ?? null,
        active,
      };

      for (const dose of futurePendingDoses) {
        if (
          isDoseOnCurrentSchedule(dose, currentSchedule, currentSchedules)
        ) {
          continue;
        }

        await transaction.runAsync(
          'DELETE FROM notification_reminders WHERE dose_id = ?',
          dose.id
        );
        await transaction.runAsync(
          `DELETE FROM dose_logs
           WHERE id = ? AND status = 'pending'`,
          dose.id
        );
      }
    }
  });

  if (reminderConfigurationChanged || suspensionChanged) {
    await syncMedicationRemindersAfterChange('actualizar un medicamento');
  }
}

export async function setManualReminderSuspension(
  id: string,
  suspended: boolean
): Promise<ReminderSuspensionReason> {
  const db = await getDatabase();
  let suspensionReason: ReminderSuspensionReason = 'none';
  let changed = false;

  await withMedicationTransaction(db, async (transaction) => {
    const medication = await transaction.getFirstAsync<{
      stock_quantity: number;
      track_stock: number;
      suspend_reminders_on_empty_stock: number;
      reminder_suspension_reason: ReminderSuspensionReason;
      reminders_enabled: number;
      active: number;
    }>(
      `SELECT stock_quantity, track_stock,
              suspend_reminders_on_empty_stock, reminder_suspension_reason,
              reminders_enabled, active
       FROM medications
       WHERE id = ?`,
      id
    );

    if (!medication) {
      throw new Error('No se encontró el medicamento.');
    }

    suspensionReason = suspended
      ? 'manual'
      : medication.reminder_suspension_reason === 'manual'
        ? medication.track_stock === 1 &&
          medication.suspend_reminders_on_empty_stock === 1 &&
          medication.stock_quantity <= 0
          ? 'stock'
          : 'none'
        : medication.reminder_suspension_reason;
    changed = suspensionReason !== medication.reminder_suspension_reason;

    if (changed) {
      const resumedScheduling =
        suspensionReason === 'none' &&
        medication.reminder_suspension_reason !== 'none' &&
        medication.reminders_enabled === 1 &&
        medication.active === 1;
      const now = new Date().toISOString();
      await transaction.runAsync(
        `UPDATE medications
         SET reminder_suspension_reason = ?,
             reminders_enabled_since = CASE
               WHEN ? = 1 THEN ?
               ELSE reminders_enabled_since
             END,
             updated_at = ?
         WHERE id = ?`,
        suspensionReason,
        resumedScheduling ? 1 : 0,
        now,
        now,
        id
      );
    }
  });

  await syncMedicationRemindersAfterChange(
    suspended ? 'suspender recordatorios' : 'reactivar recordatorios'
  );

  return suspensionReason;
}

export async function deleteMedication(
  id: string,
  mode: MedicationDeletionMode = 'delete_history'
): Promise<string[]> {
  if (mode !== 'preserve_history' && mode !== 'delete_history') {
    throw new Error('La opción de eliminación no es válida.');
  }

  const db = await getDatabase();
  const originalAvailability = await withMedicationTransaction(
    db,
    async (transaction) => {
      const medication = await transaction.getFirstAsync<{
        active: number;
        reminders_enabled: number;
      }>(
        `SELECT active, reminders_enabled
         FROM medications
         WHERE id = ?`,
        id
      );
      if (!medication) {
        throw new Error('No se encontró el medicamento para eliminar.');
      }

      await transaction.runAsync(
        `UPDATE medications
         SET active = 0, reminders_enabled = 0
         WHERE id = ?`,
        id
      );
      return medication;
    }
  );

  let deleted = false;
  try {
    await cancelMedicationReminders(id);

    await withMedicationTransaction(db, async (transaction) => {
      if (mode === 'preserve_history') {
        await transaction.runAsync(
          `UPDATE dose_logs
           SET medication_name_snapshot = COALESCE(
                 medication_name_snapshot,
                 (SELECT name FROM medications WHERE id = ?)
               ),
               medication_color_snapshot = COALESCE(
                 medication_color_snapshot,
                 (SELECT color FROM medications WHERE id = ?)
               ),
               secondary_color_snapshot = COALESCE(
                 secondary_color_snapshot,
                 (SELECT secondary_color FROM medications WHERE id = ?)
               ),
               dose_type = COALESCE(
                 dose_type,
                 (SELECT CASE
                   WHEN frequency_type = 'as_needed' THEN 'as_needed'
                   ELSE 'scheduled'
                 END
                 FROM medications WHERE id = ?)
               ),
               medication_id = NULL
           WHERE medication_id = ?`,
          id,
          id,
          id,
          id,
          id
        );
      } else {
        await transaction.runAsync(
          'DELETE FROM dose_logs WHERE medication_id = ?',
          id
        );
      }

      await transaction.runAsync(
        'DELETE FROM notification_reminders WHERE medication_id = ?',
        id
      );

      await transaction.runAsync(
        'DELETE FROM medication_schedules WHERE medication_id = ?',
        id
      );

      const result = await transaction.runAsync(
        'DELETE FROM medications WHERE id = ?',
        id
      );
      if (result.changes === 0) {
        throw new Error('No se encontró el medicamento para eliminar.');
      }
    });
    deleted = true;
  } catch (error) {
    if (!deleted) {
      try {
        await withMedicationTransaction(db, async (transaction) => {
          await transaction.runAsync(
            `UPDATE medications
             SET active = ?, reminders_enabled = ?
             WHERE id = ?`,
            originalAvailability.active,
            originalAvailability.reminders_enabled,
            id
          );
        });
        await syncMedicationRemindersAfterChange(
          'restaurar un medicamento tras una eliminación fallida'
        );
      } catch (restoreError) {
        const deletionMessage =
          error instanceof Error ? error.message : 'Error desconocido';
        const restoreMessage =
          restoreError instanceof Error
            ? restoreError.message
            : 'Error desconocido';
        throw new Error(
          `No se completó la eliminación (${deletionMessage}) y tampoco se pudo restaurar la configuración (${restoreMessage}).`
        );
      }
    }
    throw error;
  }

  try {
    const syncResult = await syncMedicationRemindersAfterChange(
      'eliminar un medicamento'
    );
    return syncResult.errors;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Error desconocido';
    console.error('No se pudo sincronizar tras eliminar un medicamento:', error);
    return [message];
  }
}

export async function updateMedicationStock(
  id: string,
  quantityChange: number
): Promise<{
  stock_quantity: number;
  reminder_suspension_reason: ReminderSuspensionReason;
}> {
  if (!Number.isFinite(quantityChange) || quantityChange === 0) {
    throw new Error('El cambio de stock debe ser un número distinto de cero.');
  }

  const db = await getDatabase();
  let newStock = 0;
  let suspensionReason: ReminderSuspensionReason = 'none';
  let suspensionChanged = false;

  await withMedicationTransaction(db, async (transaction) => {
    const medication = await transaction.getFirstAsync<{
      stock_quantity: number;
      track_stock: number;
      suspend_reminders_on_empty_stock: number;
      reminder_suspension_reason: ReminderSuspensionReason;
      reminders_enabled: number;
      active: number;
    }>(
      `SELECT stock_quantity, track_stock,
              suspend_reminders_on_empty_stock, reminder_suspension_reason,
              reminders_enabled, active
       FROM medications
       WHERE id = ?`,
      id
    );

    if (!medication) {
      throw new Error('No se encontró el medicamento.');
    }
    if (medication.track_stock !== 1) {
      throw new Error('El control de stock está desactivado para este medicamento.');
    }

    newStock = medication.stock_quantity + quantityChange;
    if (!Number.isFinite(newStock) || newStock < 0) {
      throw new Error('El stock resultante no es válido.');
    }

    suspensionReason = medication.reminder_suspension_reason;
    if (
      medication.reminder_suspension_reason === 'stock' &&
      medication.suspend_reminders_on_empty_stock === 1 &&
      newStock > 0
    ) {
      suspensionReason = 'none';
    } else if (
      medication.reminder_suspension_reason === 'none' &&
      medication.suspend_reminders_on_empty_stock === 1 &&
      newStock <= 0
    ) {
      suspensionReason = 'stock';
    }
    suspensionChanged =
      suspensionReason !== medication.reminder_suspension_reason;
    const resumedScheduling =
      suspensionChanged &&
      suspensionReason === 'none' &&
      medication.reminders_enabled === 1 &&
      medication.active === 1;
    const now = new Date().toISOString();

    const result = await transaction.runAsync(
      `UPDATE medications
       SET stock_quantity = ?,
           reminder_suspension_reason = ?,
           reminders_enabled_since = CASE
             WHEN ? = 1 THEN ?
             ELSE reminders_enabled_since
           END,
           updated_at = ?
       WHERE id = ? AND stock_quantity + ? >= 0`,
      newStock,
      suspensionReason,
      resumedScheduling ? 1 : 0,
      now,
      now,
      id,
      quantityChange
    );

    if (result.changes === 0) {
      throw new Error('No hay stock suficiente para esta operación.');
    }
  });

  if (suspensionChanged) {
    await syncMedicationRemindersAfterChange(
      'actualizar el stock del medicamento'
    );
  }

  return {
    stock_quantity: newStock,
    reminder_suspension_reason: suspensionReason,
  };
}

export async function getLowStockMedications(): Promise<Medication[]> {
  const db = await getDatabase();

  const rows = await db.getAllAsync<MedicationRow>(
    `SELECT * FROM medications
     WHERE active = 1
       AND track_stock = 1
       AND stock_quantity <= low_stock_threshold
     ORDER BY stock_quantity ASC`
  );
  return rows.map(mapMedicationRow);
}
