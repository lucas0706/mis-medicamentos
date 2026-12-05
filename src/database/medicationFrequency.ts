export type MedicationFrequency =
  | 'daily'
  | 'interval'
  | 'specific_days'
  | 'weekly'
  | 'monthly'
  | 'as_needed';

export type StoredMedicationFrequency =
  | 'daily'
  | 'interval'
  | 'specific_days'
  | 'as_needed';

export type MedicationFrequencyCycle = 'none' | 'weekly' | 'monthly';

export interface StoredFrequency {
  frequency_type: StoredMedicationFrequency;
  frequency_cycle: MedicationFrequencyCycle;
}

export function toStoredFrequency(
  frequency: MedicationFrequency
): StoredFrequency {
  if (frequency === 'weekly') {
    return { frequency_type: 'specific_days', frequency_cycle: 'weekly' };
  }
  if (frequency === 'monthly') {
    return { frequency_type: 'daily', frequency_cycle: 'monthly' };
  }
  return { frequency_type: frequency, frequency_cycle: 'none' };
}

export function fromStoredFrequency(
  frequencyType: StoredMedicationFrequency,
  frequencyCycle: MedicationFrequencyCycle
): MedicationFrequency {
  if (frequencyCycle === 'weekly' || frequencyCycle === 'monthly') {
    return frequencyCycle;
  }
  return frequencyType;
}
