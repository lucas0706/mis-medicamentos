export type MedicationFrequency =
  | 'daily'
  | 'interval'
  | 'specific_days'
  | 'weekly'
  | 'monthly'
  | 'as_needed'
  | 'once';

export type StoredMedicationFrequency =
  | 'daily'
  | 'interval'
  | 'specific_days'
  | 'as_needed';

export type MedicationFrequencyCycle = 'none' | 'weekly' | 'monthly' | 'once';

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
  if (frequency === 'once') {
    return { frequency_type: 'daily', frequency_cycle: 'once' };
  }
  return { frequency_type: frequency, frequency_cycle: 'none' };
}

export function fromStoredFrequency(
  frequencyType: StoredMedicationFrequency,
  frequencyCycle: MedicationFrequencyCycle
): MedicationFrequency {
  if (frequencyCycle === 'weekly' || frequencyCycle === 'monthly' || frequencyCycle === 'once') {
    return frequencyCycle;
  }
  return frequencyType;
}
