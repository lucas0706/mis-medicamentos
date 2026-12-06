import Storage from 'expo-sqlite/kv-store';

const REMINDER_PREFERENCES_KEY = 'mis-medicamentos.reminder-preferences';

export const SNOOZE_INTERVAL_OPTIONS = [5, 10, 15, 30, 60] as const;
export const SNOOZE_LIMIT_OPTIONS = [1, 2, 3, 5, 0] as const;

export interface ReminderPreferences {
  snoozeMinutes: (typeof SNOOZE_INTERVAL_OPTIONS)[number];
  maxSnoozes: (typeof SNOOZE_LIMIT_OPTIONS)[number];
}

export const DEFAULT_REMINDER_PREFERENCES: ReminderPreferences = {
  snoozeMinutes: 15,
  maxSnoozes: 3,
};

function isReminderPreferences(value: unknown): value is ReminderPreferences {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    SNOOZE_INTERVAL_OPTIONS.includes(
      candidate.snoozeMinutes as (typeof SNOOZE_INTERVAL_OPTIONS)[number]
    ) &&
    SNOOZE_LIMIT_OPTIONS.includes(
      candidate.maxSnoozes as (typeof SNOOZE_LIMIT_OPTIONS)[number]
    )
  );
}

export async function getReminderPreferences(): Promise<ReminderPreferences> {
  const stored = await Storage.getItem(REMINDER_PREFERENCES_KEY);
  if (!stored) return DEFAULT_REMINDER_PREFERENCES;

  try {
    const parsed: unknown = JSON.parse(stored);
    return isReminderPreferences(parsed)
      ? parsed
      : DEFAULT_REMINDER_PREFERENCES;
  } catch {
    return DEFAULT_REMINDER_PREFERENCES;
  }
}

export async function saveReminderPreferences(
  preferences: ReminderPreferences
): Promise<void> {
  if (!isReminderPreferences(preferences)) {
    throw new Error('La configuración de posposición no es válida.');
  }
  await Storage.setItem(
    REMINDER_PREFERENCES_KEY,
    JSON.stringify(preferences)
  );
}
