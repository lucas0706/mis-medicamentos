export interface ReminderVisibilityMedication {
  frequency_type: string;
  active: number;
  reminders_enabled: number;
  reminders_enabled_since: string | null;
  reminder_suspension_reason: 'none' | 'manual' | 'stock';
}

interface ScheduledDose {
  medication_id: string | null;
  scheduled_at: string;
  status?: 'pending' | 'taken' | 'skipped';
}

export function isReminderEnabledAt(
  medication: Pick<
    ReminderVisibilityMedication,
    'reminders_enabled' | 'reminders_enabled_since'
  >,
  scheduledAt: string
): boolean {
  if (medication.reminders_enabled !== 1) return false;
  if (!medication.reminders_enabled_since) return true;

  const scheduledTime = Date.parse(scheduledAt);
  const enabledSince = Date.parse(medication.reminders_enabled_since);
  return (
    Number.isFinite(scheduledTime) &&
    Number.isFinite(enabledSince) &&
    scheduledTime > enabledSince
  );
}

export function getVisibleScheduledDoses<T extends ScheduledDose>(
  doses: T[],
  medications: ReadonlyMap<string, ReminderVisibilityMedication>
): T[] {
  return doses.filter((dose) => {
    const medication = dose.medication_id
      ? medications.get(dose.medication_id)
      : undefined;
    if (!medication || medication.frequency_type === 'as_needed') return false;

    // Las tomas ya registradas forman parte del historial y deben seguir visibles.
    if (dose.status === 'taken' || dose.status === 'skipped') return true;

    // La visibilidad de una toma pendiente no depende de que la alarma esté activa.
    // Se conserva la exclusión de medicamentos inactivos y sin stock.
    return (
      medication.active === 1 &&
      medication.reminder_suspension_reason !== 'stock'
    );
  });
}
