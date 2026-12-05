import { requireOptionalNativeModule } from 'expo-modules-core';
import type { MedicationRingtoneNativeModule } from './medicationRingtoneModule.types';

export default requireOptionalNativeModule<MedicationRingtoneNativeModule>(
  'MedicationRingtone'
);
