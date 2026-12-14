import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import type { NotificationRequest } from 'expo-notifications';
import {
  getDatabase,
  withDatabaseTransaction,
} from '../database/database';
import {
  fromStoredFrequency,
  type MedicationFrequencyCycle,
  type StoredMedicationFrequency,
} from '../database/medicationFrequency';
import {
  generateDoseLogsForRange,
  isDoseOnCurrentSchedule,
  type DoseScheduleCandidate,
  type ScheduleCandidate,
} from './scheduleEngine';
import { isReminderEnabledAt } from '../utils/reminderVisibility';
import {
  cancelMedicationReminder,
  getMedicationReminderChannelId,
  scheduleMedicationReminder,
} from './notificationService';
import { getReminderPreferences } from './reminderPreferences';

interface PendingDoseRow extends DoseScheduleCandidate {
  id: string;
  medication_name: string;
  frequency_type: StoredMedicationFrequency;
  frequency_cycle: MedicationFrequencyCycle;
  interval_hours: number | null;
  start_date: string | null;
  end_date: string | null;
  active: number;
  reminders_enabled: number;
  reminders_enabled_since: string | null;
}

interface ReminderRow {
  id: string;
  medication_id: string;
  dose_id: string | null;
  notification_id: string;
  scheduled_at: string;
  reminder_type: 'dose' | 'snooze' | string;
  status: 'scheduled' | 'delivered' | 'cancelled' | 'completed';
}

export interface ReminderSyncResult {
  scheduled: number;
  alreadyScheduled: number;
  cancelled: number;
  errors: string[];
  warnings: string[];
}

export interface ReminderSyncOptions {
  updateExistingPendingDoses?: boolean;
}

function generateId(): string {
  return `${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 11)}`;
}

function getSevenDayRange(): {
  start: Date;
  end: Date;
} {
  const start = new Date();
  start.setHours(0, 0, 0, 0);

  const end = new Date(start);
  end.setDate(end.getDate() + 6);

  return { start, end };
}

function formatDose(dose: PendingDoseRow): string {
  const amount = dose.dose_amount !== null && dose.dose_unit
    ? `${dose.dose_amount} ${dose.dose_unit}`
    : null;
  const units = `${dose.units_per_dose ?? 1} unidad(es)`;

  return amount
    ? `${amount} · Inventario: ${units}`
    : `Dosis farmacológica no especificada · Inventario: ${units}`;
}

function platformReminderMatchesDose(
  notification: NotificationRequest | undefined,
  dose: PendingDoseRow,
  expectedChannelId: string | null
): boolean {
  const data = notification?.content.data;
  const trigger = notification?.trigger;
  const channelId =
    trigger &&
    typeof trigger === 'object' &&
    'channelId' in trigger &&
    typeof trigger.channelId === 'string'
      ? trigger.channelId
      : null;

  return (
    notification?.content.title === `Hora de tomar ${dose.medication_name}` &&
    notification.content.body === `Dosis: ${formatDose(dose)}` &&
    data?.medicationId === dose.medication_id &&
    data?.doseId === dose.id &&
    data?.scheduledAt === dose.scheduled_at &&
    (expectedChannelId === null || channelId === expectedChannelId)
  );
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Error desconocido';
}

async function updateReminderStatus(
  reminder: ReminderRow,
  status: ReminderRow['status']
): Promise<void> {
  const db = await getDatabase();

  await withDatabaseTransaction(db, async (transaction) => {
    await transaction.runAsync(
      `UPDATE notification_reminders
       SET status = ?
       WHERE id = ?
         AND notification_id = ?
         AND status = ?`,
      status,
      reminder.id,
      reminder.notification_id,
      reminder.status
    );
  });
}

async function cancelReminderRow(
  reminder: ReminderRow,
  result?: ReminderSyncResult
): Promise<void> {
  await cancelMedicationReminder(reminder.notification_id);
  await updateReminderStatus(reminder, 'cancelled');
  if (result) result.cancelled++;
}

async function cancelReminderByNotificationId(
  notificationId: string
): Promise<void> {
  const db = await getDatabase();
  const reminder = await db.getFirstAsync<ReminderRow>(
    `SELECT id, medication_id, dose_id, notification_id, scheduled_at, reminder_type, status
     FROM notification_reminders
     WHERE notification_id = ?
       AND status IN ('scheduled', 'delivered')`,
    notificationId
  );

  if (reminder) {
    await cancelReminderRow(reminder);
  } else {
    await cancelMedicationReminder(notificationId);
  }
}

async function isReminderDoseStillPending(reminder: ReminderRow): Promise<boolean> {
  if (!reminder.dose_id) return false;

  const db = await getDatabase();
  const dose = await db.getFirstAsync<PendingDoseRow>(
    `SELECT
       doses.id,
       doses.medication_id,
       medications.name AS medication_name,
       doses.scheduled_at,
       doses.dose_amount,
       doses.dose_unit,
       doses.units_per_dose,
       medications.frequency_type,
       medications.frequency_cycle,
       medications.interval_hours,
       medications.start_date,
       medications.end_date,
       medications.active,
       medications.reminders_enabled,
       medications.reminders_enabled_since
     FROM dose_logs AS doses
     INNER JOIN medications
       ON medications.id = doses.medication_id
     WHERE doses.id = ?
       AND doses.medication_id = ?
       AND doses.status = 'pending'
       AND medications.active = 1
       AND medications.reminders_enabled = 1
       AND medications.reminder_suspension_reason = 'none'
       AND (
         medications.reminders_enabled_since IS NULL
         OR doses.scheduled_at > medications.reminders_enabled_since
       )`,
    reminder.dose_id,
    reminder.medication_id
  );

  if (
    !dose ||
    !isReminderEnabledAt(dose, dose.scheduled_at)
  ) {
    return false;
  }

  const schedules = await db.getAllAsync<ScheduleCandidate>(
    `SELECT id, medication_id, weekday, day_of_month, hour, minute,
            dose_amount, dose_unit, units_per_dose, enabled
     FROM medication_schedules
     WHERE medication_id = ? AND enabled = 1`,
    dose.medication_id
  );

  return isDoseOnCurrentSchedule(
    dose,
    {
      id: dose.medication_id,
      frequency_type: fromStoredFrequency(
        dose.frequency_type,
        dose.frequency_cycle
      ),
      interval_hours: dose.interval_hours,
      start_date: dose.start_date,
      end_date: dose.end_date,
      active: dose.active,
    },
    schedules
  );
}

async function getReminderForDose(doseId: string): Promise<ReminderRow | null> {
  const db = await getDatabase();

  return await db.getFirstAsync<ReminderRow>(
    `SELECT id, medication_id, dose_id, notification_id, scheduled_at, reminder_type, status
     FROM notification_reminders
     WHERE dose_id = ?`,
    doseId
  );
}

async function saveScheduledReminder(
  dose: PendingDoseRow,
  notificationId: string,
  scheduledAt: Date,
  existingReminder: ReminderRow | null
): Promise<boolean> {
  const db = await getDatabase();
  const now = new Date().toISOString();

  return withDatabaseTransaction(db, async (transaction) => {
    if (existingReminder) {
      const result = await transaction.runAsync(
        `UPDATE notification_reminders
         SET medication_id = ?,
             notification_id = ?,
             scheduled_at = ?,
             reminder_type = 'dose',
             status = 'scheduled'
         WHERE id = ?
           AND notification_id = ?
           AND status = ?
           AND EXISTS (
             SELECT 1
             FROM dose_logs AS doses
             INNER JOIN medications
               ON medications.id = doses.medication_id
             WHERE doses.id = ?
               AND doses.medication_id = ?
               AND doses.status = 'pending'
               AND medications.active = 1
               AND medications.reminders_enabled = 1
               AND medications.reminder_suspension_reason = 'none'
               AND (
                 medications.reminders_enabled_since IS NULL
                 OR doses.scheduled_at > medications.reminders_enabled_since
               )
           )`,
        dose.medication_id,
        notificationId,
        scheduledAt.toISOString(),
        existingReminder.id,
        existingReminder.notification_id,
        existingReminder.status,
        dose.id,
        dose.medication_id
      );

      return result.changes > 0;
    }

    const result = await transaction.runAsync(
      `INSERT OR IGNORE INTO notification_reminders (
        id,
        medication_id,
        dose_id,
        notification_id,
        scheduled_at,
        reminder_type,
        status,
        created_at
      )
       SELECT ?, ?, ?, ?, ?, 'dose', 'scheduled', ?
       WHERE EXISTS (
         SELECT 1
         FROM dose_logs AS doses
         INNER JOIN medications
           ON medications.id = doses.medication_id
         WHERE doses.id = ?
           AND doses.medication_id = ?
           AND doses.status = 'pending'
           AND medications.active = 1
           AND medications.reminders_enabled = 1
           AND medications.reminder_suspension_reason = 'none'
           AND (
             medications.reminders_enabled_since IS NULL
             OR doses.scheduled_at > medications.reminders_enabled_since
           )
       )`,
      generateId(),
      dose.medication_id,
      dose.id,
      notificationId,
      scheduledAt.toISOString(),
      now,
      dose.id,
      dose.medication_id
    );

    return result.changes > 0;
  });
}

async function performMedicationReminderSync(
  options: ReminderSyncOptions = {}
): Promise<ReminderSyncResult> {
  const result: ReminderSyncResult = {
    scheduled: 0,
    alreadyScheduled: 0,
    cancelled: 0,
    errors: [],
    warnings: [],
  };

  if (Platform.OS === 'web') {
    result.errors.push('Los recordatorios locales solo están disponibles en Android e iOS.');
    return result;
  }

  const expectedChannelId = await getMedicationReminderChannelId();
  const { start, end } = getSevenDayRange();
  const generation = await generateDoseLogsForRange(start, end, {
    updateExistingPending: options.updateExistingPendingDoses,
  });
  result.warnings.push(...generation.skippedMedications);

  const db = await getDatabase();
  const now = new Date();
  const endExclusive = new Date(end);
  endExclusive.setDate(endExclusive.getDate() + 1);

  const pendingDosesInRange = await db.getAllAsync<PendingDoseRow>(
    `SELECT
       doses.id,
       doses.medication_id,
       medications.name AS medication_name,
       doses.scheduled_at,
       doses.dose_amount,
       doses.dose_unit,
       doses.units_per_dose,
       medications.frequency_type,
       medications.frequency_cycle,
       medications.interval_hours,
       medications.start_date,
       medications.end_date,
       medications.active,
       medications.reminders_enabled,
       medications.reminders_enabled_since
     FROM dose_logs AS doses
     INNER JOIN medications
       ON medications.id = doses.medication_id
     WHERE doses.status = 'pending'
       AND medications.active = 1
       AND medications.reminders_enabled = 1
       AND medications.reminder_suspension_reason = 'none'
       AND doses.scheduled_at >= ?
       AND doses.scheduled_at < ?
     ORDER BY doses.scheduled_at ASC`,
    now.toISOString(),
    endExclusive.toISOString()
  );

  const schedules = await db.getAllAsync<ScheduleCandidate>(
    `SELECT id, medication_id, weekday, day_of_month, hour, minute,
            dose_amount, dose_unit, units_per_dose, enabled
     FROM medication_schedules
     WHERE enabled = 1`
  );
  const pendingDoses = pendingDosesInRange.filter(
    (dose) =>
      isReminderEnabledAt(dose, dose.scheduled_at) &&
      isDoseOnCurrentSchedule(
        dose,
        {
          id: dose.medication_id,
          frequency_type: fromStoredFrequency(
            dose.frequency_type,
            dose.frequency_cycle
          ),
          interval_hours: dose.interval_hours,
          start_date: dose.start_date,
          end_date: dose.end_date,
          active: dose.active,
        },
        schedules
      )
  );

  const permissions = await Notifications.getPermissionsAsync();
  const notificationsGranted = permissions.granted;
  if (!notificationsGranted) {
    result.errors.push(
      'No se programaron recordatorios porque el permiso de notificaciones no está concedido.'
    );
  }

  const reminderRows = await db.getAllAsync<ReminderRow>(
    `SELECT id, medication_id, dose_id, notification_id, scheduled_at, reminder_type, status
     FROM notification_reminders
     WHERE status IN ('scheduled', 'delivered')`
  );

  const desiredDoses = new Map(
    pendingDoses.map((dose) => [dose.id, dose] as const)
  );
  const platformNotifications =
    await Notifications.getAllScheduledNotificationsAsync();
  const platformNotificationsById = new Map(
    platformNotifications.map((notification) => [
      notification.identifier,
      notification,
    ])
  );
  const currentReminderIds = new Set<string>();

  for (const reminder of reminderRows) {
    // Older app versions stored snoozes with reminder_type='dose'. Detect those
    // rows from the notification payload before applying the normal-dose rules.
    let isSnooze = reminder.reminder_type === 'snooze';
    if (!isSnooze && reminder.dose_id) {
      const platformNotification = platformNotificationsById.get(
        reminder.notification_id
      );
      const notificationScheduledAt =
        platformNotification?.content.data?.scheduledAt;
      if (
        typeof notificationScheduledAt === 'string' &&
        notificationScheduledAt === reminder.scheduled_at
      ) {
        const originalDose = await db.getFirstAsync<{ scheduled_at: string }>(
          'SELECT scheduled_at FROM dose_logs WHERE id = ? AND status = ?',
          reminder.dose_id,
          'pending'
        );
        if (
          originalDose &&
          originalDose.scheduled_at !== reminder.scheduled_at
        ) {
          isSnooze = true;
          await withDatabaseTransaction(db, async (transaction) => {
            await transaction.runAsync(
              `UPDATE notification_reminders
               SET reminder_type = 'snooze'
               WHERE id = ? AND notification_id = ?
                 AND status IN ('scheduled', 'delivered')`,
              reminder.id,
              reminder.notification_id
            );
          });
        }
      }
    }

    // A snooze has its own due time, independent of dose_logs.scheduled_at.
    // Preserve it while the underlying dose and medication remain eligible.
    if (isSnooze) {
      try {
        const stillPending = await isReminderDoseStillPending(reminder);
        if (!stillPending) {
          await cancelReminderRow(reminder, result);
          continue;
        }

        const snoozeAt = new Date(reminder.scheduled_at);
        if (Number.isNaN(snoozeAt.getTime())) {
          await cancelReminderRow(reminder, result);
          continue;
        }

        // If Android still lists the notification, protect it from the orphan
        // cleanup even when its due time has just passed.
        const platformNotificationExists = platformNotificationsById.has(
          reminder.notification_id
        );
        if (platformNotificationExists) {
          currentReminderIds.add(reminder.notification_id);
        }

        if (snoozeAt.getTime() <= now.getTime()) {
          if (reminder.status === 'scheduled') {
            await updateReminderStatus(reminder, 'delivered');
          }
          continue;
        }

        // Keep future snoozes registered so orphan cleanup cannot cancel them.
        currentReminderIds.add(reminder.notification_id);
        if (platformNotificationExists) {
          result.alreadyScheduled++;
        }
      } catch (error) {
        result.errors.push(
          `No se pudo verificar el snooze ${reminder.id}: ${getErrorMessage(error)}`
        );
        // On read failure, preserving a possibly valid reminder is safer.
        currentReminderIds.add(reminder.notification_id);
      }
      continue;
    }

    const dose = reminder.dose_id
      ? desiredDoses.get(reminder.dose_id)
      : undefined;
    const scheduledAt = dose ? new Date(dose.scheduled_at) : null;
    const matchesDose =
      dose !== undefined &&
      dose.medication_id === reminder.medication_id &&
      reminder.scheduled_at === dose.scheduled_at &&
      scheduledAt !== null &&
      !Number.isNaN(scheduledAt.getTime());

    if (!matchesDose) {
      // Una notificación ya entregada no debe desaparecer solo porque su horario
      // quedó en el pasado: la toma puede seguir pendiente hasta que el usuario actúe.
      // También cubre el caso en que Android entregó la notificación pero la app
      // todavía no alcanzó a marcar el registro como "delivered".
      if (
        reminder.dose_id &&
        (reminder.status === 'delivered' ||
          new Date(reminder.scheduled_at).getTime() <= now.getTime())
      ) {
        try {
          const stillPending = await isReminderDoseStillPending(reminder);
          if (stillPending) {
            currentReminderIds.add(reminder.notification_id);
            if (reminder.status === 'scheduled') {
              await updateReminderStatus(reminder, 'delivered');
            }
            continue;
          }
        } catch (error) {
          result.errors.push(
            `No se pudo verificar la toma del recordatorio ${reminder.id}: ${getErrorMessage(error)}`
          );
          // Ante una falla de lectura, preservar la notificación es más seguro
          // que descartarla y ocultar una toma que podría seguir pendiente.
          continue;
        }
      }

      try {
        await cancelReminderRow(reminder, result);
      } catch (error) {
        result.errors.push(
          `Recordatorio ${reminder.id}: ${getErrorMessage(error)}`
        );
      }
      continue;
    }

    if (
      reminder.status === 'scheduled' &&
      platformReminderMatchesDose(
        platformNotificationsById.get(reminder.notification_id),
        dose,
        expectedChannelId
      )
    ) {
      currentReminderIds.add(reminder.notification_id);
      result.alreadyScheduled++;
      continue;
    }

    if (
      reminder.status === 'scheduled' &&
      scheduledAt.getTime() <= now.getTime()
    ) {
      await updateReminderStatus(reminder, 'delivered');
    }
  }

  for (const notification of platformNotifications) {
    const data = notification.content.data;
    const medicationId = data?.medicationId;
    const doseId = data?.doseId;

    if (
      typeof medicationId !== 'string' ||
      typeof doseId !== 'string' ||
      currentReminderIds.has(notification.identifier)
    ) {
      continue;
    }

    try {
      await cancelMedicationReminder(notification.identifier);
      result.cancelled++;
    } catch (error) {
      result.errors.push(
        `Notificación obsoleta ${notification.identifier}: ${getErrorMessage(error)}`
      );
    }
  }

  for (const dose of pendingDoses) {
    if (!notificationsGranted) continue;

    const scheduledAt = new Date(dose.scheduled_at);

    if (
      Number.isNaN(scheduledAt.getTime()) ||
      scheduledAt.getTime() <= Date.now()
    ) {
      continue;
    }

    const existingReminder = await getReminderForDose(dose.id);
    if (
      existingReminder?.status === 'scheduled' &&
      platformReminderMatchesDose(
        platformNotificationsById.get(existingReminder.notification_id),
        dose,
        expectedChannelId
      ) &&
      existingReminder.scheduled_at === dose.scheduled_at
    ) {
      continue;
    }

    try {
      const notificationId = await scheduleMedicationReminder({
        medicationId: dose.medication_id,
        doseId: dose.id,
        medicationName: dose.medication_name,
        dosage: formatDose(dose),
        scheduledAt,
      });

      try {
        const saved = await saveScheduledReminder(
          dose,
          notificationId,
          scheduledAt,
          existingReminder
        );

        if (!saved) {
          await cancelMedicationReminder(notificationId);
          result.alreadyScheduled++;
          continue;
        }
      } catch (databaseError) {
        await cancelMedicationReminder(notificationId);
        throw databaseError;
      }

      result.scheduled++;
    } catch (error) {
      result.errors.push(
        `${dose.medication_name}: ${getErrorMessage(error)}`
      );
    }
  }

  return result;
}

// Serializa sincronizaciones completas: la cola SQLite por sí sola no evita
// que dos ejecuciones programen/cancelen notificaciones nativas en distinto orden.
let reminderSyncQueue: Promise<void> = Promise.resolve();

export function syncMedicationReminders(
  options: ReminderSyncOptions = {}
): Promise<ReminderSyncResult> {
  const run = reminderSyncQueue.then(
    () => performMedicationReminderSync(options),
    () => performMedicationReminderSync(options)
  );

  reminderSyncQueue = run.then(
    () => undefined,
    () => undefined
  );

  return run;
}

export async function syncMedicationRemindersAfterChange(
  changeDescription: string,
  options: ReminderSyncOptions = {}
): Promise<ReminderSyncResult> {
  const result = await syncMedicationReminders(options);
  if (result.errors.length > 0) {
    console.error(
      `No se pudieron sincronizar recordatorios después de ${changeDescription}:`,
      result.errors
    );
  }
  if (result.warnings.length > 0) {
    console.warn(
      `Algunos medicamentos no generaron tomas después de ${changeDescription}:`,
      result.warnings
    );
  }
  return result;
}

export async function cancelDoseReminder(doseId: string): Promise<void> {
  const db = await getDatabase();

  const reminders = await db.getAllAsync<ReminderRow>(
    `SELECT id, medication_id, dose_id, notification_id, scheduled_at, reminder_type, status
     FROM notification_reminders
     WHERE dose_id = ? AND status IN ('scheduled', 'delivered')`,
    doseId
  );

  for (const reminder of reminders) {
    await cancelReminderRow(reminder);
  }
}

export async function completeDoseReminder(
  doseId: string,
  notificationId?: string
): Promise<void> {
  const db = await getDatabase();
  const reminders = await db.getAllAsync<ReminderRow>(
    `SELECT id, medication_id, dose_id, notification_id, scheduled_at, reminder_type, status
     FROM notification_reminders
     WHERE dose_id = ? AND status IN ('scheduled', 'delivered')`,
    doseId
  );
  const ids = new Set(reminders.map((reminder) => reminder.notification_id));

  if (notificationId) ids.add(notificationId);

  for (const id of ids) {
    await cancelMedicationReminder(id);
  }

  await withDatabaseTransaction(db, async (transaction) => {
    await transaction.runAsync(
      `UPDATE notification_reminders
       SET status = 'completed'
       WHERE dose_id = ? AND status IN ('scheduled', 'delivered')`,
      doseId
    );
  });
}

export async function snoozeDoseReminder(
  doseId: string,
  originalNotificationId: string,
  currentSnoozeCount = 0
): Promise<boolean> {
  const db = await getDatabase();
  const reminder = await db.getFirstAsync<ReminderRow>(
    `SELECT id, medication_id, dose_id, notification_id, scheduled_at, reminder_type, status
     FROM notification_reminders
     WHERE dose_id = ?
       AND notification_id = ?
       AND status IN ('scheduled', 'delivered')`,
    doseId,
    originalNotificationId
  );

  if (!reminder) {
    await cancelReminderByNotificationId(originalNotificationId);
    return false;
  }

  const dose = await db.getFirstAsync<PendingDoseRow>(
    `SELECT
       doses.id,
       doses.medication_id,
       medications.name AS medication_name,
       doses.scheduled_at,
       doses.dose_amount,
       doses.dose_unit,
       doses.units_per_dose,
       medications.frequency_type,
       medications.frequency_cycle,
       medications.interval_hours,
       medications.start_date,
       medications.end_date,
       medications.active,
       medications.reminders_enabled,
       medications.reminders_enabled_since
     FROM dose_logs AS doses
     INNER JOIN medications ON medications.id = doses.medication_id
     WHERE doses.id = ?
       AND doses.status = 'pending'
       AND medications.active = 1
       AND medications.reminders_enabled = 1
       AND (
         medications.reminders_enabled_since IS NULL
         OR doses.scheduled_at > medications.reminders_enabled_since
       )
       AND medications.reminder_suspension_reason = 'none'`,
    doseId
  );

  if (
    !dose ||
    dose.medication_id !== reminder.medication_id ||
    !isReminderEnabledAt(dose, dose.scheduled_at)
  ) {
    await cancelReminderByNotificationId(originalNotificationId);
    return false;
  }

  const schedules = await db.getAllAsync<ScheduleCandidate>(
    `SELECT id, medication_id, weekday, day_of_month, hour, minute,
            dose_amount, dose_unit, units_per_dose, enabled
     FROM medication_schedules
     WHERE medication_id = ? AND enabled = 1`,
    dose.medication_id
  );
  if (
    !isDoseOnCurrentSchedule(
      dose,
      {
        id: dose.medication_id,
        frequency_type: fromStoredFrequency(
          dose.frequency_type,
          dose.frequency_cycle
        ),
        interval_hours: dose.interval_hours,
        start_date: dose.start_date,
        end_date: dose.end_date,
        active: dose.active,
      },
      schedules
    )
  ) {
    await cancelReminderByNotificationId(originalNotificationId);
    return false;
  }

  const preferences = await getReminderPreferences();
  if (
    preferences.maxSnoozes !== 0 &&
    currentSnoozeCount >= preferences.maxSnoozes
  ) {
    await cancelReminderByNotificationId(originalNotificationId);
    return false;
  }

  const nextSnoozeCount = currentSnoozeCount + 1;
  const scheduledAt = new Date(
    Date.now() + preferences.snoozeMinutes * 60 * 1000
  );
  if (
    Number.isNaN(scheduledAt.getTime()) ||
    scheduledAt.getTime() <= Date.now()
  ) {
    throw new Error('No se pudo calcular una fecha válida para posponer.');
  }

  const newNotificationId = await scheduleMedicationReminder({
    medicationId: dose.medication_id,
    doseId: dose.id,
    medicationName: dose.medication_name,
    dosage: formatDose(dose),
    scheduledAt,
    snoozeCount: nextSnoozeCount,
    maxSnoozes: preferences.maxSnoozes,
  });

  let updated = false;
  try {
    await withDatabaseTransaction(db, async (transaction) => {
      const result = await transaction.runAsync(
        `UPDATE notification_reminders
         SET notification_id = ?,
             scheduled_at = ?,
             reminder_type = 'snooze',
             status = 'scheduled'
         WHERE id = ?
           AND notification_id = ?
           AND status IN ('scheduled', 'delivered')
           AND EXISTS (
             SELECT 1
             FROM dose_logs AS doses
             INNER JOIN medications
               ON medications.id = doses.medication_id
             WHERE doses.id = ?
               AND doses.status = 'pending'
               AND medications.active = 1
               AND medications.reminders_enabled = 1
               AND medications.reminder_suspension_reason = 'none'
               AND (
                 medications.reminders_enabled_since IS NULL
                 OR doses.scheduled_at > medications.reminders_enabled_since
               )
           )`,
        newNotificationId,
        scheduledAt.toISOString(),
        reminder.id,
        originalNotificationId,
        doseId
      );

      updated = result.changes > 0;
    });
  } catch (error) {
    await cancelMedicationReminder(newNotificationId);
    throw error;
  }

  if (!updated) {
    await cancelMedicationReminder(newNotificationId);
    await cancelReminderByNotificationId(originalNotificationId);
    return false;
  }

  await cancelMedicationReminder(originalNotificationId);
  return true;
}

export async function cancelMedicationReminders(
  medicationId: string
): Promise<void> {
  if (Platform.OS === 'web') return;

  const db = await getDatabase();

  const reminders = await db.getAllAsync<ReminderRow>(
    `SELECT id, medication_id, dose_id, notification_id, scheduled_at, reminder_type, status
     FROM notification_reminders
     WHERE medication_id = ? AND status IN ('scheduled', 'delivered')`,
    medicationId
  );

  const trackedNotificationIds = new Set(
    reminders.map((reminder) => reminder.notification_id)
  );

  for (const reminder of reminders) {
    await cancelReminderRow(reminder);
  }

  const scheduledNotifications =
    await Notifications.getAllScheduledNotificationsAsync();
  for (const notification of scheduledNotifications) {
    if (
      notification.content.data?.medicationId === medicationId &&
      !trackedNotificationIds.has(notification.identifier)
    ) {
      await cancelMedicationReminder(notification.identifier);
    }
  }
}
