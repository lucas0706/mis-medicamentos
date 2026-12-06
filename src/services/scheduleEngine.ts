import type { SQLiteDatabase } from 'expo-sqlite';
import {
  getDatabase,
  withDatabaseTransaction,
} from '../database/database';
import {
  fromStoredFrequency,
  type MedicationFrequency,
  type MedicationFrequencyCycle,
  type StoredMedicationFrequency,
} from '../database/medicationFrequency';
import { isReminderEnabledAt } from '../utils/reminderVisibility';

export interface MedicationScheduleCandidate {
  id: string;
  frequency_type: MedicationFrequency;
  interval_hours: number | null;
  start_date: string | null;
  end_date: string | null;
  active: number;
}

export interface ScheduleCandidate {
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

export interface DoseScheduleCandidate {
  medication_id: string;
  scheduled_at: string;
  dose_amount: number | null;
  dose_unit: string | null;
  units_per_dose: number;
}

interface MedicationRow extends MedicationScheduleCandidate {
  name: string;
  frequency_type: StoredMedicationFrequency;
  frequency_cycle: MedicationFrequencyCycle;
  reminders_enabled: number;
  reminders_enabled_since: string | null;
  reminder_suspension_reason: 'none' | 'manual' | 'stock';
}

type ScheduleRow = ScheduleCandidate;

export interface GenerationResult {
  created: number;
  alreadyExisting: number;
  skippedMedications: string[];
}

function isValidDate(date: Date): boolean {
  return !Number.isNaN(date.getTime());
}

function startOfLocalDay(date: Date): Date {
  const result = new Date(date);
  result.setHours(0, 0, 0, 0);
  return result;
}

function dateOnly(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');

  return `${year}-${month}-${day}`;
}

function parseDateOnly(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);

  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  const result = new Date(year, month - 1, day);

  if (
    result.getFullYear() !== year ||
    result.getMonth() !== month - 1 ||
    result.getDate() !== day
  ) {
    return null;
  }

  return result;
}

function isoWeekday(date: Date): number {
  return date.getDay() === 0 ? 7 : date.getDay();
}

function buildScheduledDate(
  day: Date,
  hour: number,
  minute: number
): Date {
  const result = new Date(day);
  result.setHours(hour, minute, 0, 0);
  return result;
}

export function isDoseOnCurrentSchedule(
  dose: DoseScheduleCandidate,
  medication: MedicationScheduleCandidate,
  schedules: ScheduleCandidate[]
): boolean {
  if (!medication.active || medication.frequency_type === 'as_needed') {
    return false;
  }

  const scheduledAt = new Date(dose.scheduled_at);
  if (!isValidDate(scheduledAt)) return false;

  const scheduledDay = dateOnly(scheduledAt);
  const treatmentStart = medication.start_date
    ? parseDateOnly(medication.start_date)
    : null;
  const treatmentEnd = medication.end_date
    ? parseDateOnly(medication.end_date)
    : null;

  if (
    (medication.start_date && !treatmentStart) ||
    (medication.end_date && !treatmentEnd) ||
    (treatmentStart && scheduledDay < dateOnly(treatmentStart)) ||
    (treatmentEnd && scheduledDay > dateOnly(treatmentEnd))
  ) {
    return false;
  }

  const medicationSchedules = schedules.filter(
    (schedule) =>
      schedule.medication_id === medication.id && schedule.enabled === 1
  );
  const doseDetailsMatch = (schedule: ScheduleCandidate): boolean =>
    schedule.dose_amount === dose.dose_amount &&
    schedule.dose_unit === dose.dose_unit &&
    schedule.units_per_dose === dose.units_per_dose;
  const doseMatches = (schedule: ScheduleCandidate): boolean =>
    schedule.hour === scheduledAt.getHours() &&
    schedule.minute === scheduledAt.getMinutes() &&
    doseDetailsMatch(schedule);

  if (medication.frequency_type === 'daily') {
    return medicationSchedules.some(
      (schedule) =>
        schedule.weekday === null &&
        schedule.day_of_month === null &&
        doseMatches(schedule)
    );
  }

  if (
    medication.frequency_type === 'specific_days' ||
    medication.frequency_type === 'weekly'
  ) {
    const weekday = isoWeekday(scheduledAt);
    return medicationSchedules.some(
      (schedule) =>
        schedule.weekday === weekday && doseMatches(schedule)
    );
  }

  if (medication.frequency_type === 'monthly') {
    const dayOfMonth = scheduledAt.getDate();
    return medicationSchedules.some(
      (schedule) =>
        schedule.day_of_month === dayOfMonth && doseMatches(schedule)
    );
  }

  const interval = medication.interval_hours;
  if (
    !interval ||
    !Number.isInteger(interval) ||
    interval <= 0 ||
    !treatmentStart
  ) {
    return false;
  }

  const anchorSchedule = [...medicationSchedules].sort(
    (a, b) => a.hour * 60 + a.minute - (b.hour * 60 + b.minute)
  )[0];
  if (!anchorSchedule || !doseDetailsMatch(anchorSchedule)) return false;

  const anchor = buildScheduledDate(
    treatmentStart,
    anchorSchedule.hour,
    anchorSchedule.minute
  );
  const difference = scheduledAt.getTime() - anchor.getTime();
  const intervalMilliseconds = interval * 60 * 60 * 1000;

  return difference >= 0 && difference % intervalMilliseconds === 0;
}

async function insertDose(
  transaction: SQLiteDatabase,
  medicationId: string,
  schedule: ScheduleCandidate,
  scheduledAt: Date,
  updateExistingPending: boolean
): Promise<boolean> {
  const id = `${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 11)}`;
  const now = new Date().toISOString();

  const existingDose = await transaction.getFirstAsync<{
    id: string;
    status: 'pending' | 'taken' | 'skipped';
  }>(
    `SELECT id, status
     FROM dose_logs
     WHERE medication_id = ? AND scheduled_at = ?`,
    medicationId,
    scheduledAt.toISOString()
  );

  if (existingDose) {
    if (existingDose.status === 'pending' && updateExistingPending) {
      await transaction.runAsync(
        `UPDATE dose_logs
         SET dose_amount = ?,
             dose_unit = ?,
             units_per_dose = ?,
             updated_at = ?
         WHERE id = ? AND status = 'pending'`,
        schedule.dose_amount,
        schedule.dose_unit,
        schedule.units_per_dose,
        now,
        existingDose.id
      );
    }

    return false;
  }

  const result = await transaction.runAsync(
    `INSERT OR IGNORE INTO dose_logs (
      id,
      medication_id,
      scheduled_at,
      status,
      dose_amount,
      dose_unit,
      units_per_dose,
      stock_deducted,
      created_at,
      updated_at
    ) VALUES (?, ?, ?, 'pending', ?, ?, ?, 0, ?, ?)`,
    id,
    medicationId,
    scheduledAt.toISOString(),
    schedule.dose_amount,
    schedule.dose_unit,
    schedule.units_per_dose,
    now,
    now
  );

  return result.changes > 0;
}

export interface DoseGenerationOptions {
  updateExistingPending?: boolean;
}

export async function generateDoseLogsForRange(
  startDate: Date,
  endDate: Date,
  options: DoseGenerationOptions = {}
): Promise<GenerationResult> {
  if (!isValidDate(startDate) || !isValidDate(endDate)) {
    throw new Error('El rango de fechas contiene una fecha inválida.');
  }

  const rangeStart = startOfLocalDay(startDate);
  const rangeEnd = new Date(startOfLocalDay(endDate));
  rangeEnd.setDate(rangeEnd.getDate() + 1);

  if (rangeStart >= rangeEnd) {
    throw new Error('La fecha inicial debe ser anterior a la fecha final.');
  }

  const db = await getDatabase();

  const result: GenerationResult = {
    created: 0,
    alreadyExisting: 0,
    skippedMedications: [],
  };

  const medications = await db.getAllAsync<MedicationRow>(
    `SELECT id, name, frequency_type, frequency_cycle, interval_hours,
            start_date, end_date, active, reminders_enabled,
            reminders_enabled_since, reminder_suspension_reason
     FROM medications
     WHERE active = 1
       AND frequency_type != 'as_needed'
       AND reminders_enabled = 1
       AND reminder_suspension_reason = 'none'`
  );
  const updateExistingPending = options.updateExistingPending ?? true;

  const schedulesByMedication = new Map<string, ScheduleRow[]>();

  const schedules = await db.getAllAsync<ScheduleRow>(
    `SELECT id, medication_id, weekday, day_of_month, hour, minute,
            dose_amount, dose_unit, units_per_dose, enabled
     FROM medication_schedules
     WHERE enabled = 1`
  );

  for (const schedule of schedules) {
    const current = schedulesByMedication.get(schedule.medication_id) ?? [];
    current.push(schedule);
    schedulesByMedication.set(schedule.medication_id, current);
  }

  await withDatabaseTransaction(db, async (transaction) => {
    for (const medication of medications) {
      const frequency = fromStoredFrequency(
        medication.frequency_type,
        medication.frequency_cycle
      );
      const medicationSchedules =
        schedulesByMedication.get(medication.id) ?? [];

      if (medicationSchedules.length === 0) {
        result.skippedMedications.push(
          `${medication.name}: no tiene horarios activos`
        );
        continue;
      }

      const treatmentStart = medication.start_date
        ? parseDateOnly(medication.start_date)
        : null;

      const treatmentEnd = medication.end_date
        ? parseDateOnly(medication.end_date)
        : null;

      if (medication.start_date && !treatmentStart) {
        result.skippedMedications.push(
          `${medication.name}: fecha de inicio inválida`
        );
        continue;
      }

      if (medication.end_date && !treatmentEnd) {
        result.skippedMedications.push(
          `${medication.name}: fecha de finalización inválida`
        );
        continue;
      }

      if (treatmentStart && treatmentEnd && treatmentStart > treatmentEnd) {
        result.skippedMedications.push(
          `${medication.name}: la fecha de inicio es posterior a la finalización`
        );
        continue;
      }

      const effectiveStart =
        treatmentStart && treatmentStart > rangeStart
          ? treatmentStart
          : rangeStart;

      const effectiveEnd = treatmentEnd
        ? new Date(treatmentEnd.getFullYear(), treatmentEnd.getMonth(), treatmentEnd.getDate() + 1)
        : rangeEnd;

      const finalStart =
        effectiveStart > rangeStart ? effectiveStart : rangeStart;

      const finalEnd = effectiveEnd < rangeEnd ? effectiveEnd : rangeEnd;

      if (finalStart >= finalEnd) continue;

      if (frequency === 'daily') {
        const dailySchedules = medicationSchedules.filter(
          (schedule) =>
            schedule.weekday === null && schedule.day_of_month === null
        );

        if (dailySchedules.length === 0) {
          result.skippedMedications.push(
            `${medication.name}: no tiene horarios diarios`
          );
          continue;
        }

        for (
          const day = new Date(finalStart);
          day < finalEnd;
          day.setDate(day.getDate() + 1)
        ) {
          for (const schedule of dailySchedules) {
            const scheduledAt = buildScheduledDate(
              day,
              schedule.hour,
              schedule.minute
            );

            if (
              !isReminderEnabledAt(
                medication,
                scheduledAt.toISOString()
              )
            ) {
              continue;
            }

            if (
              await insertDose(
                transaction,
                medication.id,
                schedule,
                scheduledAt,
                updateExistingPending
              )
            ) {
              result.created++;
            } else {
              result.alreadyExisting++;
            }
          }
        }
      }

      if (frequency === 'specific_days' || frequency === 'weekly') {
        const specificSchedules = medicationSchedules.filter(
          (schedule) => schedule.weekday !== null
        );

        if (specificSchedules.length === 0) {
          result.skippedMedications.push(
            `${medication.name}: no tiene días específicos configurados`
          );
          continue;
        }

        for (
          const day = new Date(finalStart);
          day < finalEnd;
          day.setDate(day.getDate() + 1)
        ) {
          const weekday = isoWeekday(day);

          const matchingSchedules = specificSchedules.filter(
            (schedule) => schedule.weekday === weekday
          );

          for (const schedule of matchingSchedules) {
            const scheduledAt = buildScheduledDate(
              day,
              schedule.hour,
              schedule.minute
            );

            if (
              !isReminderEnabledAt(
                medication,
                scheduledAt.toISOString()
              )
            ) {
              continue;
            }

            if (
              await insertDose(
                transaction,
                medication.id,
                schedule,
                scheduledAt,
                updateExistingPending
              )
            ) {
              result.created++;
            } else {
              result.alreadyExisting++;
            }
          }
        }
      }

      if (frequency === 'monthly') {
        const monthlySchedules = medicationSchedules.filter(
          (schedule) => schedule.day_of_month !== null
        );

        if (monthlySchedules.length === 0) {
          result.skippedMedications.push(
            `${medication.name}: no tiene días del mes configurados`
          );
          continue;
        }

        for (
          const day = new Date(finalStart);
          day < finalEnd;
          day.setDate(day.getDate() + 1)
        ) {
          const dayOfMonth = day.getDate();
          const matchingSchedules = monthlySchedules.filter(
            (schedule) => schedule.day_of_month === dayOfMonth
          );

          for (const schedule of matchingSchedules) {
            const scheduledAt = buildScheduledDate(
              day,
              schedule.hour,
              schedule.minute
            );

            if (
              !isReminderEnabledAt(
                medication,
                scheduledAt.toISOString()
              )
            ) {
              continue;
            }

            if (
              await insertDose(
                transaction,
                medication.id,
                schedule,
                scheduledAt,
                updateExistingPending
              )
            ) {
              result.created++;
            } else {
              result.alreadyExisting++;
            }
          }
        }
      }

      if (frequency === 'interval') {
        const interval = medication.interval_hours;

        if (
          !interval ||
          !Number.isInteger(interval) ||
          interval <= 0
        ) {
          result.skippedMedications.push(
            `${medication.name}: intervalo inválido`
          );
          continue;
        }

        if (!treatmentStart) {
          result.skippedMedications.push(
            `${medication.name}: necesita fecha de inicio para calcular el intervalo`
          );
          continue;
        }

        const anchorSchedule = [...medicationSchedules].sort(
          (a, b) => a.hour * 60 + a.minute - (b.hour * 60 + b.minute)
        )[0];

        const anchor = buildScheduledDate(
          treatmentStart,
          anchorSchedule.hour,
          anchorSchedule.minute
        );

        const intervalMilliseconds = interval * 60 * 60 * 1000;

        let occurrence = anchor.getTime();

        if (occurrence < finalStart.getTime()) {
          const difference = finalStart.getTime() - occurrence;
          const intervalsToSkip = Math.ceil(
            difference / intervalMilliseconds
          );

          occurrence += intervalsToSkip * intervalMilliseconds;
        }

        while (occurrence < finalEnd.getTime()) {
          const scheduledAt = new Date(occurrence);

          if (
            !isReminderEnabledAt(
              medication,
              scheduledAt.toISOString()
            )
          ) {
            occurrence += intervalMilliseconds;
            continue;
          }

          if (
            await insertDose(
              transaction,
              medication.id,
              anchorSchedule,
              scheduledAt,
              updateExistingPending
            )
          ) {
            result.created++;
          } else {
            result.alreadyExisting++;
          }

          occurrence += intervalMilliseconds;
        }
      }
    }
  });

  return result;
}
