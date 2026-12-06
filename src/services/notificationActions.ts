import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { getDoseById, markDoseTaken } from '../database/doseRepository';
import {
  cancelDoseReminder,
  snoozeDoseReminder,
} from './reminderSync';
import { MEDICATION_ACTIONS } from './notificationService';

const BACKGROUND_NOTIFICATION_TASK = 'medication-notification-actions';
const MAX_PROCESSED_RESPONSES = 200;
const processedResponses = new Set<string>();
const inFlightResponses = new Map<string, Promise<void>>();
const responseListeners = new Set<() => void>();

export function addMedicationNotificationActionListener(
  listener: () => void
): () => void {
  responseListeners.add(listener);
  return () => responseListeners.delete(listener);
}

function getResponseKey(
  response: Notifications.NotificationResponse
): string {
  return `${response.notification.request.identifier}:${response.actionIdentifier}`;
}

function rememberResponse(key: string): void {
  processedResponses.add(key);

  if (processedResponses.size > MAX_PROCESSED_RESPONSES) {
    const oldest = processedResponses.values().next().value;
    if (oldest) processedResponses.delete(oldest);
  }
}

async function processResponse(
  response: Notifications.NotificationResponse
): Promise<void> {
  const action = response.actionIdentifier;
  if (
    action !== MEDICATION_ACTIONS.TAKEN &&
    action !== MEDICATION_ACTIONS.SNOOZE
  ) {
    return;
  }

  const data = response.notification.request.content.data;
  const doseId = data?.doseId;
  const medicationId = data?.medicationId;

  if (typeof doseId !== 'string' || typeof medicationId !== 'string') {
    throw new Error('La notificación no contiene datos válidos de la toma.');
  }

  const dose = await getDoseById(doseId);
  if (!dose || dose.medication_id !== medicationId) {
    await cancelDoseReminder(doseId);
    await Notifications.dismissNotificationAsync(
      response.notification.request.identifier
    );
    return;
  }

  if (dose.status !== 'pending') {
    await cancelDoseReminder(doseId);
    await Notifications.dismissNotificationAsync(
      response.notification.request.identifier
    );
    return;
  }

  if (action === MEDICATION_ACTIONS.TAKEN) {
    await markDoseTaken(doseId);
    return;
  }

  const snoozeCount = data?.snoozeCount;
  await snoozeDoseReminder(
    doseId,
    response.notification.request.identifier,
    typeof snoozeCount === 'number' && Number.isInteger(snoozeCount)
      ? Math.max(0, snoozeCount)
      : 0
  );
}

export function processMedicationNotificationResponse(
  response: Notifications.NotificationResponse
): Promise<void> {
  const key = getResponseKey(response);
  if (processedResponses.has(key)) return Promise.resolve();

  const existing = inFlightResponses.get(key);
  if (existing) return existing;

  const processing = processResponse(response)
    .then(() => {
      rememberResponse(key);
      responseListeners.forEach((listener) => listener());
    })
    .finally(() => {
      inFlightResponses.delete(key);
    });

  inFlightResponses.set(key, processing);
  return processing;
}

async function consumeResponse(
  response: Notifications.NotificationResponse
): Promise<void> {
  await processMedicationNotificationResponse(response);

  const lastResponse = await Notifications.getLastNotificationResponseAsync();
  if (
    lastResponse &&
    getResponseKey(lastResponse) === getResponseKey(response)
  ) {
    await Notifications.clearLastNotificationResponseAsync();
  }
}

if (!TaskManager.isTaskDefined(BACKGROUND_NOTIFICATION_TASK)) {
  TaskManager.defineTask<Notifications.NotificationTaskPayload>(
    BACKGROUND_NOTIFICATION_TASK,
    async ({ data, error }) => {
      if (error) {
        console.error('Error en la tarea de notificaciones:', error.message);
        return;
      }

      if (
        typeof data !== 'object' ||
        data === null ||
        !('actionIdentifier' in data)
      ) {
        return;
      }

      try {
        await processMedicationNotificationResponse(data);
      } catch (taskError) {
        console.error(
          'No se pudo procesar la acción de la notificación:',
          taskError
        );
      }
    }
  );
}

let taskRegistrationPromise: Promise<void> | null = null;

function registerBackgroundNotificationTask(): Promise<void> {
  if (Platform.OS === 'web') return Promise.resolve();
  if (taskRegistrationPromise) return taskRegistrationPromise;

  taskRegistrationPromise = (async () => {
    const registered = await TaskManager.isTaskRegisteredAsync(
      BACKGROUND_NOTIFICATION_TASK
    );
    if (!registered) {
      await Notifications.registerTaskAsync(BACKGROUND_NOTIFICATION_TASK);
    }
  })().catch((error: unknown) => {
    taskRegistrationPromise = null;
    throw error;
  });

  return taskRegistrationPromise;
}

// Expo Router imports this module from the root layout. Register the task
// immediately at module load so Android can start it without mounting React.
void registerBackgroundNotificationTask().catch((error: unknown) => {
  console.error('No se pudo registrar la tarea de acciones:', error);
});

let initializationPromise: Promise<void> | null = null;

export function initializeNotificationActionHandling(): Promise<void> {
  if (initializationPromise) return initializationPromise;

  initializationPromise = (async () => {
    if (Platform.OS === 'web') return;

    await registerBackgroundNotificationTask();

    Notifications.addNotificationResponseReceivedListener((response) => {
      void consumeResponse(response).catch((error: unknown) => {
        console.error('No se pudo procesar la acción de notificación:', error);
      });
    });

    const lastResponse = await Notifications.getLastNotificationResponseAsync();
    if (lastResponse) {
      await consumeResponse(lastResponse);
    }
  })().catch((error: unknown) => {
    initializationPromise = null;
    throw error;
  });

  return initializationPromise;
}
