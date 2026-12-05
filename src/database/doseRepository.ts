import { Platform } from 'react-native';
import type { SQLiteDatabase } from 'expo-sqlite';
import { getDatabase } from './database';
import {
  cancelDoseReminder,
  completeDoseReminder,
  syncMedicationRemindersAfterChange,
} from '../services/reminderSync';

export type DoseStatus = 'pending' | 'taken' | 'skipped';

export interface DoseDetails {
  dose_amount: number;
  dose_unit: string;
  units_per_dose: number;
}

export interface DoseLog extends DoseDetails {
  id: string;
  medication_id: string;
  scheduled_at: string;
  taken_at: string | null;
  status: DoseStatus;
  stock_deducted: number;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

function generateId(): string {
  return `${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 11)}`;
}

function validateDoseDetails(details: DoseDetails): void {
  if (!Number.isFinite(details.dose_amount) || details.dose_amount <= 0) {
    throw new Error('La dosis debe ser mayor que cero.');
  }

  if (!details.dose_unit.trim()) {
    throw new Error('La unidad de dosis es obligatoria.');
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
  if (Platform.OS === 'web') {
    await db.withTransactionAsync(() => task(db));
    return;
  }

  await db.withExclusiveTransactionAsync(task);
}

async function markDoseTakenInTransaction(
  transaction: SQLiteDatabase,
  doseId: string,
  takenAt: Date,
  units?: number
): Promise<void> {
  const now = takenAt.toISOString();
  const dose = await transaction.getFirstAsync<DoseLog>(
    'SELECT * FROM dose_logs WHERE id = ?',
    doseId
  );

  if (!dose) {
    throw new Error('No se encontró el registro de la toma.');
  }

  if (dose.status === 'taken') return;

  if (dose.status !== 'pending') {
    throw new Error('Solo se puede marcar como tomada una dosis pendiente.');
  }

  const unitsToDeduct = units ?? dose.units_per_dose;

  if (!Number.isFinite(unitsToDeduct) || unitsToDeduct <= 0) {
    throw new Error('Las unidades a descontar deben ser mayores que cero.');
  }

  const medication = await transaction.getFirstAsync<{
    stock_quantity: number;
  }>(
    'SELECT stock_quantity FROM medications WHERE id = ?',
    dose.medication_id
  );

  if (!medication) {
    throw new Error('No se encontró el medicamento asociado.');
  }

  if (medication.stock_quantity < unitsToDeduct) {
    throw new Error(
      `Stock insuficiente. Disponible: ${medication.stock_quantity}. Necesario: ${unitsToDeduct}.`
    );
  }

  const stockUpdate = await transaction.runAsync(
    `UPDATE medications
     SET stock_quantity = stock_quantity - ?,
         updated_at = ?
     WHERE id = ? AND stock_quantity >= ?`,
    unitsToDeduct,
    now,
    dose.medication_id,
    unitsToDeduct
  );

  if (stockUpdate.changes === 0) {
    throw new Error(
      `Stock insuficiente. Disponible: ${medication.stock_quantity}. Necesario: ${unitsToDeduct}.`
    );
  }

  const doseUpdate = await transaction.runAsync(
    `UPDATE dose_logs
     SET status = 'taken',
         taken_at = ?,
         stock_deducted = ?,
         updated_at = ?
     WHERE id = ? AND status = 'pending'`,
    now,
    unitsToDeduct,
    now,
    doseId
  );

  if (doseUpdate.changes === 0) {
    throw new Error('La toma dejó de estar pendiente durante la operación.');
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
    details.dose_unit.trim(),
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
      details.dose_unit.trim(),
      details.units_per_dose,
      timestamp,
      timestamp
    );

    await markDoseTakenInTransaction(transaction, id, takenAt);
  });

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
    dose_amount: number;
    dose_unit: string;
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

export async function getDoseHistory(
  startDate: Date,
  endDate: Date
): Promise<DoseLog[]> {
  if (
    Number.isNaN(startDate.getTime()) ||
    Number.isNaN(endDate.getTime()) ||
    startDate > endDate
  ) {
    throw new Error('El rango de fechas no es válido.');
  }

  const db = await getDatabase();

  return await db.getAllAsync<DoseLog>(
    `SELECT * FROM dose_logs
     WHERE scheduled_at >= ? AND scheduled_at <= ?
     ORDER BY scheduled_at DESC`,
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
    details.dose_unit.trim(),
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
  units?: number
): Promise<void> {
  const db = await getDatabase();
  const takenAt = new Date();

  await withDoseTransaction(db, async (transaction) => {
    await markDoseTakenInTransaction(transaction, doseId, takenAt, units);
  });

  await completeDoseReminder(doseId);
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

    const stockUpdate = await transaction.runAsync(
      `UPDATE medications
       SET stock_quantity = stock_quantity + ?,
           updated_at = ?
       WHERE id = ?`,
      dose.stock_deducted,
      now,
      dose.medication_id
    );

    if (stockUpdate.changes === 0) {
      throw new Error('No se encontró el medicamento para restituir el stock.');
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

    if (dose.status === 'taken') {
      const stockUpdate = await transaction.runAsync(
        `UPDATE medications
         SET stock_quantity = stock_quantity + ?,
             updated_at = ?
         WHERE id = ?`,
        dose.stock_deducted,
        now,
        dose.medication_id
      );

      if (stockUpdate.changes === 0) {
        throw new Error('No se encontró el medicamento para restituir el stock.');
      }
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
