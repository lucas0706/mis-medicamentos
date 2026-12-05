import Storage from 'expo-sqlite/kv-store';
import { Platform } from 'react-native';
import medicationRingtoneModule from './medicationRingtoneModule';
import type { MedicationRingtoneSelection } from './medicationRingtoneModule.types';

const SOUND_PREFERENCE_KEY = 'mis-medicamentos.medication-reminder-sound';

export type MedicationSoundSelection = MedicationRingtoneSelection;

function getNativeModule() {
  if (Platform.OS !== 'android' || !medicationRingtoneModule) {
    throw new Error(
      'La configuración de tonos de recordatorios solo está disponible en Android.'
    );
  }

  return medicationRingtoneModule;
}

async function readSavedSelection(
  removeInvalid = true
): Promise<MedicationSoundSelection | null> {
  const storedValue = await Storage.getItem(SOUND_PREFERENCE_KEY);
  if (storedValue === null) return null;

  try {
    const parsed: unknown = JSON.parse(storedValue);
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'uri' in parsed &&
      (typeof parsed.uri === 'string' || parsed.uri === null) &&
      'name' in parsed &&
      typeof parsed.name === 'string' &&
      'channelId' in parsed &&
      typeof parsed.channelId === 'string'
    ) {
      return {
        uri: parsed.uri,
        name: parsed.name,
        channelId: parsed.channelId,
      };
    }
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }

  if (removeInvalid) {
    console.warn(
      'La preferencia de sonido guardada no es válida; se usará el tono predeterminado del sistema.'
    );
    await Storage.removeItem(SOUND_PREFERENCE_KEY);
  }
  return null;
}

async function saveSelection(
  selection: MedicationSoundSelection
): Promise<void> {
  await Storage.setItem(SOUND_PREFERENCE_KEY, JSON.stringify(selection));
}

export async function getActiveMedicationSound(): Promise<MedicationSoundSelection> {
  const savedSelection = await readSavedSelection();
  const selection = await getNativeModule().ensureChannel(
    savedSelection?.uri ?? null
  );

  if (savedSelection) {
    if (selection.uri !== savedSelection.uri) {
      await Storage.removeItem(SOUND_PREFERENCE_KEY);
    } else if (
      selection.channelId !== savedSelection.channelId ||
      selection.name !== savedSelection.name
    ) {
      await saveSelection(selection);
    }
  }

  return selection;
}

export async function chooseMedicationSound(): Promise<MedicationSoundSelection | null> {
  const savedSelection = await readSavedSelection(false);
  const pickedSelection = await getNativeModule().openPicker(
    savedSelection?.uri ?? null
  );
  if (!pickedSelection) return null;

  const selection = await getNativeModule().ensureChannel(pickedSelection.uri);
  if (selection.uri === null) {
    await Storage.removeItem(SOUND_PREFERENCE_KEY);
  } else {
    await saveSelection(selection);
  }

  return selection;
}

export async function restoreDefaultMedicationSound(): Promise<MedicationSoundSelection> {
  const selection = await getNativeModule().ensureChannel(null);
  await Storage.removeItem(SOUND_PREFERENCE_KEY);
  return selection;
}
