import { AppState, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { getDatabase } from '../database/database';
import {
  checkExactAlarmPermission,
  initializeNotifications,
} from './notificationService';
import { initializeNotificationActionHandling } from './notificationActions';
import { syncMedicationReminders } from './reminderSync';

let initializationPromise: Promise<void> | null = null;

async function synchronizeIfPermitted(
  requestPermission: boolean
): Promise<void> {
  const notificationsGranted = requestPermission
    ? (await initializeNotifications()).notificationsGranted
    : (await Notifications.getPermissionsAsync()).granted;

  if (!notificationsGranted) {
    return;
  }

  if (
    Platform.OS === 'android' &&
    !(await checkExactAlarmPermission())
  ) {
    console.warn(
      'El permiso de alarmas exactas no está concedido; Android puede retrasar los recordatorios.'
    );
  }

  const result = await syncMedicationReminders();
  if (result.errors.length > 0) {
    console.error('La sincronización de recordatorios tuvo errores:', result.errors);
  }
  if (result.warnings.length > 0) {
    console.warn('Algunos horarios no generaron tomas:', result.warnings);
  }
}

export function initializeMedicationApp(): Promise<void> {
  if (initializationPromise) return initializationPromise;

  initializationPromise = (async () => {
    await getDatabase();
    if (Platform.OS === 'web') return;

    await initializeNotificationActionHandling();
    await synchronizeIfPermitted(true);

    AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void synchronizeIfPermitted(false).catch((error: unknown) => {
          console.error('No se pudo sincronizar al volver a la app:', error);
        });
      }
    });
  })().catch((error: unknown) => {
    initializationPromise = null;
    throw error;
  });

  return initializationPromise;
}
