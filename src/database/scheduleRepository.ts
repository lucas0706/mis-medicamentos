import type { SQLiteDatabase } from 'expo-sqlite';
import { getDatabase, withDatabaseTransaction } from './database';
import {
  cancelMedicationReminders,
  syncMedicationRemindersAfterChange,
} from '../services/reminderSync';

export interface MedicationSchedule {
  id: string;
  medication_id: string;
  weekday: number | null;
  day_of_month: number | null;
  hour: number;
  minute: number;
  dose_amount: number | null;
  dose_unit: string | null;
  units_per_dose: number;
  enabled: number;
}

export interface MedicationScheduleInput {
  weekday: number | null;
  day_of_month?: number | null;
  hour: number;
  minute: number;
  dose_amount: number | null;
  dose_unit: string | null;
  units_per_dose: number;
  enabled?: boolean;
}

function generateId(): string {
  return `${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 11)}`;
}

function validateSchedule(schedule: MedicationScheduleInput): void {
  if (
    !Number.isInteger(schedule.hour) ||
    schedule.hour < 0 ||
    schedule.hour > 23
  ) {
    throw new Error('La hora debe estar entre 0 y 23.');
  }

  if (
    !Number.isInteger(schedule.minute) ||
    schedule.minute < 0 ||
    schedule.minute > 59
  ) {
    throw new Error('Los minutos deben estar entre 0 y 59.');
  }

  if (
    schedule.weekday !== null &&
    (!Number.isInteger(schedule.weekday) ||
      schedule.weekday < 1 ||
      schedule.weekday > 7)
  ) {
    throw new Error('El día debe estar entre 1 (lunes) y 7 (domingo).');
  }

  const dayOfMonth = schedule.day_of_month ?? null;
  if (
    dayOfMonth !== null &&
    (!Number.isInteger(dayOfMonth) || dayOfMonth < 1 || dayOfMonth > 31)
  ) {
    throw new Error('El día del mes debe estar entre 1 y 31.');
  }
  if (schedule.weekday !== null && dayOfMonth !== null) {
    throw new Error('Un horario no puede tener día semanal y mensual a la vez.');
  }

  const hasAmount = schedule.dose_amount !== null;
  const hasUnit = Boolean(schedule.dose_unit?.trim());
  if (hasAmount !== hasUnit) {
    throw new Error('Completa cantidad y unidad farmacológica, o deja ambos vacíos.');
  }
  if (hasAmount && (!Number.isFinite(schedule.dose_amount) || schedule.dose_amount! <= 0)) {
    throw new Error('La dosis debe ser mayor que cero.');
  }

  if (
    !Number.isFinite(schedule.units_per_dose) ||
    schedule.units_per_dose <= 0
  ) {
    throw new Error('Las unidades por toma deben ser mayores que cero.');
  }
}

export async function getSchedulesForMedication(
  medicationId: string
): Promise<MedicationSchedule[]> {
  const db = await getDatabase();

  return await db.getAllAsync<MedicationSchedule>(
    `SELECT * FROM medication_schedules
     WHERE medication_id = ?
     ORDER BY
       CASE
         WHEN weekday IS NOT NULL THEN weekday
         WHEN day_of_month IS NOT NULL THEN day_of_month
         ELSE 0
       END,
       hour,
       minute`,
    medicationId
  );
}

export async function getAsNeededDoseTemplate(
  medicationId: string
): Promise<MedicationSchedule | null> {
  const db = await getDatabase();

  return await db.getFirstAsync<MedicationSchedule>(
    `SELECT schedules.*
     FROM medication_schedules AS schedules
     INNER JOIN medications
       ON medications.id = schedules.medication_id
     WHERE schedules.medication_id = ?
       AND schedules.enabled = 0
       AND medications.frequency_type = 'as_needed'
     ORDER BY schedules.id
     LIMIT 1`,
    medicationId
  );
}

export async function createSchedule(
  medicationId: string,
  schedule: MedicationScheduleInput
): Promise<string> {
  validateSchedule(schedule);

  const db = await getDatabase();
  const id = generateId();

  await cancelMedicationReminders(medicationId);

  await db.runAsync(
    `INSERT INTO medication_schedules (
      id,
      medication_id,
      weekday,
      day_of_month,
      hour,
      minute,
      dose_amount,
      dose_unit,
      units_per_dose,
      enabled
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    medicationId,
    schedule.weekday,
    schedule.day_of_month ?? null,
    schedule.hour,
    schedule.minute,
    schedule.dose_amount,
    schedule.dose_unit?.trim() || null,
    schedule.units_per_dose,
    schedule.enabled === false ? 0 : 1
  );

  await syncMedicationRemindersAfterChange('crear un horario');
  return id;
}

export async function updateSchedule(
  scheduleId: string,
  schedule: MedicationScheduleInput
): Promise<void> {
  validateSchedule(schedule);

  const db = await getDatabase();
  const existing = await db.getFirstAsync<{ medication_id: string }>(
    'SELECT medication_id FROM medication_schedules WHERE id = ?',
    scheduleId
  );

  if (!existing) {
    throw new Error('No se encontró el horario para actualizar.');
  }

  await cancelMedicationReminders(existing.medication_id);

  const result = await db.runAsync(
    `UPDATE medication_schedules
     SET weekday = ?,
         day_of_month = ?,
         hour = ?,
         minute = ?,
         dose_amount = ?,
         dose_unit = ?,
         units_per_dose = ?,
         enabled = ?
     WHERE id = ?`,
    schedule.weekday,
    schedule.day_of_month ?? null,
    schedule.hour,
    schedule.minute,
    schedule.dose_amount,
    schedule.dose_unit?.trim() || null,
    schedule.units_per_dose,
    schedule.enabled === false ? 0 : 1,
    scheduleId
  );

  if (result.changes === 0) {
    throw new Error('No se encontró el horario para actualizar.');
  }

  await syncMedicationRemindersAfterChange('actualizar un horario');
}

export async function deleteSchedule(scheduleId: string): Promise<void> {
  const db = await getDatabase();
  const existing = await db.getFirstAsync<{ medication_id: string }>(
    'SELECT medication_id FROM medication_schedules WHERE id = ?',
    scheduleId
  );

  if (!existing) {
    throw new Error('No se encontró el horario para eliminar.');
  }

  await cancelMedicationReminders(existing.medication_id);

  const result = await db.runAsync(
    'DELETE FROM medication_schedules WHERE id = ?',
    scheduleId
  );

  if (result.changes === 0) {
    throw new Error('No se encontró el horario para eliminar.');
  }

  await syncMedicationRemindersAfterChange('eliminar un horario');
}

export async function replaceMedicationSchedules(
  medicationId: string,
  schedules: MedicationScheduleInput[],
  options: { transaction?: SQLiteDatabase } = {}
): Promise<void> {
  schedules.forEach(validateSchedule);

  const db = await getDatabase();
  if (!options.transaction) {
    const medication = await db.getFirstAsync<{ id: string }>(
      'SELECT id FROM medications WHERE id = ?',
      medicationId
    );

    if (!medication) {
      throw new Error('No se encontró el medicamento.');
    }

    await cancelMedicationReminders(medicationId);
  }

  await withDatabaseTransaction(db, async (transaction) => {
    const medication = await transaction.getFirstAsync<{ id: string }>(
      'SELECT id FROM medications WHERE id = ?',
      medicationId
    );
    if (!medication) {
      throw new Error('No se encontró el medicamento.');
    }

    await transaction.runAsync(
      'DELETE FROM medication_schedules WHERE medication_id = ?',
      medicationId
    );

    for (const schedule of schedules) {
      await transaction.runAsync(
        `INSERT INTO medication_schedules (
          id,
          medication_id,
          weekday,
          day_of_month,
          hour,
          minute,
          dose_amount,
          dose_unit,
          units_per_dose,
          enabled
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        generateId(),
        medicationId,
        schedule.weekday,
        schedule.day_of_month ?? null,
        schedule.hour,
        schedule.minute,
        schedule.dose_amount,
        schedule.dose_unit?.trim() || null,
        schedule.units_per_dose,
        schedule.enabled === false ? 0 : 1
      );
    }
  }, options);

  if (!options.transaction) {
    await syncMedicationRemindersAfterChange('reemplazar horarios');
  }
}

export async function setScheduleEnabled(
  scheduleId: string,
  enabled: boolean
): Promise<void> {
  const db = await getDatabase();
  const schedule = await db.getFirstAsync<{ medication_id: string }>(
    'SELECT medication_id FROM medication_schedules WHERE id = ?',
    scheduleId
  );

  if (!schedule) {
    throw new Error('No se encontró el horario.');
  }

  await cancelMedicationReminders(schedule.medication_id);

  const result = await db.runAsync(
    `UPDATE medication_schedules
     SET enabled = ?
     WHERE id = ?`,
    enabled ? 1 : 0,
    scheduleId
  );

  if (result.changes === 0) {
    throw new Error('No se encontró el horario.');
  }

  await syncMedicationRemindersAfterChange('activar o desactivar un horario');
}
