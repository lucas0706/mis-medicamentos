import { Platform } from 'react-native';
import type { SQLiteDatabase } from 'expo-sqlite';
import { getDatabase, withDatabaseTransaction } from './database';
import {
  cancelDoseReminder,
  completeDoseReminder,
  syncMedicationRemindersAfterChange,
} from '../services/reminderSync';

export type DoseStatus = 'pending' | 'taken' | 'skipped';
export type DoseType = 'scheduled' | 'as_needed';

export interface DoseDetails {
  dose_amount: number | null;
  dose_unit: string | null;
  units_per_dose: number;
}

export interface DoseLog extends DoseDetails {
  id: string;
  medication_id: string | null;
  scheduled_at: string;
  taken_at: string | null;
  status: DoseStatus;
  medication_name_snapshot: string | null;
  medication_color_snapshot: string | null;
  secondary_color_snapshot: string | null;
  dose_type: DoseType | null;
  stock_deducted: number;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export type DoseHistoryEntry = Omit<DoseLog, 'taken_at'> & {
  taken_at: string;
};

function generateId(): string {
  return `${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 11)}`;
}

function validateDoseDetails(details: DoseDetails): void {
  const hasAmount = details.dose_amount !== null;
  const hasUnit = Boolean(details.dose_unit?.trim());
  if (hasAmount !== hasUnit) {
    throw new Error('Completa cantidad y unidad farmacológica, o deja ambos vacíos.');
  }
  if (hasAmount && (!Number.isFinite(details.dose_amount) || details.dose_amount! <= 0)) {
    throw new Error('La dosis debe ser mayor que cero.');
  }

  if (
    !Number.isFinite(details.units_per_dose) ||
    details.units_per_dose <= 0
  ) {
    throw new Error('Las unidades por toma deben ser mayores que cero.');
  }
}

async function withDoseTransaction(
  db: SQLiteDatabase,
  task: (transaction: SQLiteDatabase) => Promise<void>
): Promise<void> {
  await withDatabaseTransaction(db, task, {
    exclusive: Platform.OS !== 'web',
  });
}

async function markDoseTakenInTransaction(
  transaction: SQLiteDatabase,
  doseId: string,
  takenAt: Date,
  units?: number
): Promise<boolean> {
  const now = new Date().toISOString();
  const takenAtIso = takenAt.toISOString();
  const dose = await transaction.getFirstAsync<DoseLog>(
    'SELECT * FROM dose_logs WHERE id = ?',
    doseId
  );

  if (!dose) {
    throw new Error('No se encontró el registro de la toma.');
  }

  if (dose.status === 'taken') return false;

  if (dose.status !== 'pending') {
    throw new Error('Solo se puede marcar como tomada una dosis pendiente.');
  }
  if (!dose.medication_id) {
    throw new Error('La toma no está asociada a un medicamento.');
  }

  const unitsToDeduct = units ?? dose.units_per_dose ?? 1;

  if (!Number.isFinite(unitsToDeduct) || unitsToDeduct <= 0) {
    throw new Error('Las unidades a descontar deben ser mayores que cero.');
  }

  const medication = await transaction.getFirstAsync<{
    name: string;
    color: string;
    secondary_color: string | null;
    frequency_type: string;
    stock_quantity: number;
    track_stock: number;
    suspend_reminders_on_empty_stock: number;
    reminder_suspension_reason: 'none' | 'manual' | 'stock';
  }>(
    `SELECT name, color, secondary_color, frequency_type,
            stock_quantity, track_stock,
            suspend_reminders_on_empty_stock, reminder_suspension_reason
     FROM medications
     WHERE id = ?`,
    dose.medication_id
  );

  if (!medication) {
    throw new Error('No se encontró el medicamento asociado.');
  }

  let stockDeducted = 0;
  let remindersSuspended = false;
  if (medication.track_stock === 1) {
    const availableStock = Math.max(medication.stock_quantity, 0);
    stockDeducted = Math.min(availableStock, unitsToDeduct);

    if (stockDeducted > 0 || medication.stock_quantity < 0) {
      const stockUpdate = await transaction.runAsync(
        `UPDATE medications
         SET stock_quantity = MAX(stock_quantity - ?, 0),
             updated_at = ?
         WHERE id = ?`,
        stockDeducted,
        now,
        dose.medication_id
      );

      if (stockUpdate.changes === 0) {
        throw new Error('No se pudo actualizar el stock del medicamento.');
      }
    }

    const remainingStock = Math.max(
      medication.stock_quantity - stockDeducted,
      0
    );
    if (
      medication.suspend_reminders_on_empty_stock === 1 &&
      medication.reminder_suspension_reason === 'none' &&
      remainingStock === 0
    ) {
      const suspensionUpdate = await transaction.runAsync(
        `UPDATE medications
         SET reminder_suspension_reason = 'stock',
             updated_at = ?
         WHERE id = ?
           AND track_stock = 1
           AND suspend_reminders_on_empty_stock = 1
           AND reminder_suspension_reason = 'none'`,
        now,
        dose.medication_id
      );
      remindersSuspended = suspensionUpdate.changes > 0;
    }
  }

  const doseUpdate = await transaction.runAsync(
    `UPDATE dose_logs
     SET status = 'taken',
         taken_at = ?,
         stock_deducted = ?,
         updated_at = ?,
         medication_name_snapshot = ?,
         medication_color_snapshot = ?,
         secondary_color_snapshot = ?,
         dose_type = ?
     WHERE id = ? AND status = 'pending'`,
    takenAtIso,
    stockDeducted,
    now,
    medication.name,
    medication.color,
    medication.secondary_color,
    medication.frequency_type === 'as_needed' ? 'as_needed' : 'scheduled',
    doseId
  );

  if (doseUpdate.changes === 0) {
    throw new Error('La toma dejó de estar pendiente durante la operación.');
  }

  return remindersSuspended;
}

async function restoreStockForDose(
  transaction: SQLiteDatabase,
  dose: DoseLog,
  now: string
): Promise<void> {
  if (dose.stock_deducted === 0) return;
  if (!dose.medication_id) {
    throw new Error('La toma conservada no está asociada a un medicamento.');
  }

  const medication = await transaction.getFirstAsync<{
    id: string;
  }>(
    'SELECT id FROM medications WHERE id = ?',
    dose.medication_id
  );

  if (!medication) {
    throw new Error('No se encontró el medicamento para restituir el stock.');
  }

  const stockUpdate = await transaction.runAsync(
    `UPDATE medications
     SET stock_quantity = stock_quantity + ?,
         reminder_suspension_reason = CASE
           WHEN reminder_suspension_reason = 'stock'
             AND track_stock = 1
             AND suspend_reminders_on_empty_stock = 1
             AND stock_quantity + ? > 0
             AND reminders_enabled = 1
             AND active = 1
           THEN 'none'
           ELSE reminder_suspension_reason
         END,
         reminders_enabled_since = CASE
           WHEN reminder_suspension_reason = 'stock'
             AND track_stock = 1
             AND suspend_reminders_on_empty_stock = 1
             AND stock_quantity + ? > 0
             AND reminders_enabled = 1
             AND active = 1
           THEN ?
           ELSE reminders_enabled_since
         END,
         updated_at = ?
     WHERE id = ?`,
    dose.stock_deducted,
    dose.stock_deducted,
    dose.stock_deducted,
    now,
    now,
    dose.medication_id
  );

  if (stockUpdate.changes === 0) {
    throw new Error('No se encontró el medicamento para restituir el stock.');
  }
}

export async function createDoseLog(
  medicationId: string,
  scheduledAt: Date,
  details: DoseDetails,
  notes: string | null = null
): Promise<string> {
  if (Number.isNaN(scheduledAt.getTime())) {
    throw new Error('La fecha programada no es válida.');
  }

  validateDoseDetails(details);

  const db = await getDatabase();
  const id = generateId();
  const now = new Date().toISOString();

  await db.runAsync(
    `INSERT INTO dose_logs (
      id,
      medication_id,
      scheduled_at,
      status,
      dose_amount,
      dose_unit,
      units_per_dose,
      stock_deducted,
      notes,
      created_at,
      updated_at
    ) VALUES (?, ?, ?, 'pending', ?, ?, ?, 0, ?, ?, ?)`,
    id,
    medicationId,
    scheduledAt.toISOString(),
    details.dose_amount,
    details.dose_unit?.trim() || null,
    details.units_per_dose,
    notes,
    now,
    now
  );

  return id;
}

export async function recordAsNeededDose(
  medicationId: string,
  details: DoseDetails,
  takenAt: Date = new Date()
): Promise<string> {
  if (Number.isNaN(takenAt.getTime())) {
    throw new Error('La fecha real de la toma no es válida.');
  }

  validateDoseDetails(details);

  const db = await getDatabase();
  const id = generateId();
  const timestamp = takenAt.toISOString();

  let remindersSuspended = false;
  await withDoseTransaction(db, async (transaction) => {
    const medication = await transaction.getFirstAsync<{
      active: number;
      frequency_type: string;
    }>(
      'SELECT active, frequency_type FROM medications WHERE id = ?',
      medicationId
    );

    if (
      !medication ||
      medication.active !== 1 ||
      medication.frequency_type !== 'as_needed'
    ) {
      throw new Error('El medicamento SOS no está activo o no existe.');
    }

    await transaction.runAsync(
      `INSERT INTO dose_logs (
        id,
        medication_id,
        scheduled_at,
        status,
        dose_amount,
        dose_unit,
        units_per_dose,
        stock_deducted,
        taken_at,
        created_at,
        updated_at
      ) VALUES (?, ?, ?, 'pending', ?, ?, ?, 0, NULL, ?, ?)`,
      id,
      medicationId,
      timestamp,
      details.dose_amount,
      details.dose_unit?.trim() ?? null,
      details.units_per_dose,
      timestamp,
      timestamp
    );

    remindersSuspended = await markDoseTakenInTransaction(
      transaction,
      id,
      takenAt
    );
  });

  if (remindersSuspended) {
    await syncMedicationRemindersAfterChange(
      'agotar el stock al registrar una toma SOS'
    );
  }

  return id;
}

export async function createDoseLogFromSchedule(
  scheduleId: string,
  scheduledAt: Date,
  notes: string | null = null
): Promise<string> {
  const db = await getDatabase();

  const schedule = await db.getFirstAsync<{
    medication_id: string;
    dose_amount: number | null;
    dose_unit: string | null;
    units_per_dose: number;
    enabled: number;
  }>(
    `SELECT medication_id, dose_amount, dose_unit, units_per_dose, enabled
     FROM medication_schedules
     WHERE id = ?`,
    scheduleId
  );

  if (!schedule || schedule.enabled !== 1) {
    throw new Error('No se encontró un horario activo.');
  }

  return await createDoseLog(
    schedule.medication_id,
    scheduledAt,
    {
      dose_amount: schedule.dose_amount,
      dose_unit: schedule.dose_unit,
      units_per_dose: schedule.units_per_dose,
    },
    notes
  );
}

export async function getDoseById(
  doseId: string
): Promise<DoseLog | null> {
  const db = await getDatabase();

  return await db.getFirstAsync<DoseLog>(
    'SELECT * FROM dose_logs WHERE id = ?',
    doseId
  );
}

export async function getDoseLogsForDate(
  date: Date
): Promise<DoseLog[]> {
  if (Number.isNaN(date.getTime())) {
    throw new Error('La fecha no es válida.');
  }

  const db = await getDatabase();
  const start = new Date(date);
  start.setHours(0, 0, 0, 0);

  const end = new Date(start);
  end.setDate(end.getDate() + 1);

  return await db.getAllAsync<DoseLog>(
    `SELECT * FROM dose_logs
     WHERE scheduled_at >= ? AND scheduled_at < ?
     ORDER BY scheduled_at ASC`,
    start.toISOString(),
    end.toISOString()
  );
}

export async function getDoseLogsForRange(
  startDate: Date,
  endDate: Date
): Promise<DoseLog[]> {
  if (
    Number.isNaN(startDate.getTime()) ||
    Number.isNaN(endDate.getTime()) ||
    startDate >= endDate
  ) {
    throw new Error('El rango de fechas no es válido.');
  }

  const db = await getDatabase();

  return await db.getAllAsync<DoseLog>(
    `SELECT * FROM dose_logs
     WHERE scheduled_at >= ? AND scheduled_at < ?
     ORDER BY scheduled_at ASC`,
    startDate.toISOString(),
    endDate.toISOString()
  );
}

export async function getDoseHistory(
  startDate: Date,
  endDate: Date
): Promise<DoseHistoryEntry[]> {
  if (
    Number.isNaN(startDate.getTime()) ||
    Number.isNaN(endDate.getTime()) ||
    startDate >= endDate
  ) {
    throw new Error('El rango de fechas no es válido.');
  }

  const db = await getDatabase();

  return await db.getAllAsync<DoseHistoryEntry>(
    `SELECT dose_logs.*,
            COALESCE(medications.name, dose_logs.medication_name_snapshot)
              AS medication_name_snapshot
     FROM dose_logs
     LEFT JOIN medications
       ON medications.id = dose_logs.medication_id
     WHERE dose_logs.status = 'taken'
       AND dose_logs.taken_at IS NOT NULL
       AND dose_logs.scheduled_at >= ?
       AND dose_logs.scheduled_at < ?
     ORDER BY dose_logs.scheduled_at ASC`,
    startDate.toISOString(),
    endDate.toISOString()
  );
}

export async function updateDoseDetails(
  doseId: string,
  details: DoseDetails
): Promise<void> {
  validateDoseDetails(details);

  const db = await getDatabase();
  const now = new Date().toISOString();

  const result = await db.runAsync(
    `UPDATE dose_logs
     SET dose_amount = ?,
         dose_unit = ?,
         units_per_dose = ?,
         updated_at = ?
     WHERE id = ? AND status = 'pending'`,
    details.dose_amount,
    details.dose_unit?.trim() ?? null,
    details.units_per_dose,
    now,
    doseId
  );

  if (result.changes === 0) {
    throw new Error(
      'No se encontró una toma pendiente para modificar.'
    );
  }
}

export async function markDoseTaken(
  doseId: string,
  units?: number,
  takenAt: Date = new Date()
): Promise<void> {
  if (Number.isNaN(takenAt.getTime())) {
    throw new Error('La fecha y hora real de la toma no son válidas.');
  }

  const db = await getDatabase();

  let remindersSuspended = false;
  await withDoseTransaction(db, async (transaction) => {
    remindersSuspended = await markDoseTakenInTransaction(
      transaction,
      doseId,
      takenAt,
      units
    );
  });

  await completeDoseReminder(doseId);
  if (remindersSuspended) {
    await syncMedicationRemindersAfterChange(
      'agotar el stock al registrar una toma'
    );
  }
}

export async function undoDoseTaken(doseId: string): Promise<void> {
  const db = await getDatabase();
  const now = new Date().toISOString();

  await withDoseTransaction(db, async (transaction) => {
    const dose = await transaction.getFirstAsync<DoseLog>(
      'SELECT * FROM dose_logs WHERE id = ?',
      doseId
    );

    if (!dose) {
      throw new Error('No se encontró el registro de la toma.');
    }

    if (dose.status !== 'taken') {
      return;
    }
    if (!dose.medication_id) {
      throw new Error('No se puede deshacer una toma sin medicamento asociado.');
    }

    await restoreStockForDose(transaction, dose, now);

    await transaction.runAsync(
      `UPDATE dose_logs
       SET status = 'pending',
           taken_at = NULL,
           stock_deducted = 0,
           updated_at = ?
       WHERE id = ?`,
      now,
      doseId
    );
  });

  await syncMedicationRemindersAfterChange('deshacer una toma');
}

export async function markDoseSkipped(doseId: string): Promise<void> {
  const db = await getDatabase();
  const now = new Date().toISOString();

  await withDoseTransaction(db, async (transaction) => {
    const dose = await transaction.getFirstAsync<DoseLog>(
      'SELECT * FROM dose_logs WHERE id = ?',
      doseId
    );

    if (!dose) {
      throw new Error('No se encontró el registro de la toma.');
    }

    if (dose.status === 'taken') {
      throw new Error(
        'Primero debes deshacer la toma antes de marcarla como omitida.'
      );
    }
    if (!dose.medication_id) {
      throw new Error('La toma no está asociada a un medicamento.');
    }

    await transaction.runAsync(
      `UPDATE dose_logs
       SET status = 'skipped',
           updated_at = ?
       WHERE id = ? AND status = 'pending'`,
      now,
      doseId
    );
  });

  await cancelDoseReminder(doseId);
}

export async function restoreDoseToPending(
  doseId: string
): Promise<void> {
  const db = await getDatabase();
  const now = new Date().toISOString();

  await withDoseTransaction(db, async (transaction) => {
    const dose = await transaction.getFirstAsync<DoseLog>(
      'SELECT * FROM dose_logs WHERE id = ?',
      doseId
    );

    if (!dose) {
      throw new Error('No se encontró el registro de la toma.');
    }
    if (!dose.medication_id) {
      throw new Error('La toma no está asociada a un medicamento.');
    }

    if (dose.status === 'taken') {
      await restoreStockForDose(transaction, dose, now);
    }

    await transaction.runAsync(
      `UPDATE dose_logs
       SET status = 'pending',
           taken_at = NULL,
           stock_deducted = 0,
           updated_at = ?
       WHERE id = ?`,
      now,
      doseId
    );
  });

  await syncMedicationRemindersAfterChange('restaurar una toma pendiente');
}
