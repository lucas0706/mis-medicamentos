export interface MedicationRingtoneSelection {
  uri: string | null;
  name: string;
  channelId: string;
}

export interface MedicationRingtoneNativeModule {
  openPicker: (
    currentUri: string | null
  ) => Promise<MedicationRingtoneSelection | null>;
  ensureChannel: (
    uri: string | null
  ) => Promise<MedicationRingtoneSelection>;
}
