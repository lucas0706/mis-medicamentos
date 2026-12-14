export interface DoseGenerationEligibilityMedication {
  frequency_type: string;
  frequency_cycle?: string;
  active: number;
  reminders_enabled?: number;
  reminder_suspension_reason: 'none' | 'manual' | 'stock';
}

/**
 * Dose history follows the treatment schedule, not the notification setting.
 * Manual reminder suspension and disabled reminders must not hide scheduled
 * doses. Stock suspension, inactive treatments, SOS and one-time medications are excluded.
 */
export function isMedicationEligibleForDoseGeneration(
  medication: DoseGenerationEligibilityMedication
): boolean {
  return (
    medication.active === 1 &&
    medication.frequency_type !== 'as_needed' &&
    medication.frequency_cycle !== 'once' &&
    medication.reminder_suspension_reason !== 'stock'
  );
}
