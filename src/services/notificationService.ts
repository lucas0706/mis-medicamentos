import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as IntentLauncher from 'expo-intent-launcher';
import {
  AndroidImportance,
} from 'expo-notifications';
import { getActiveMedicationSound } from './medicationSound';

const CATEGORY_ID = 'medication_reminder';

function supportsAndroidNotificationChannels(): boolean {
  return Platform.OS === 'android' && Number(Platform.Version) >= 26;
}

export const MEDICATION_ACTIONS = {
  TAKEN: 'MEDICATION_TAKEN',
  SNOOZE: 'MEDICATION_SNOOZE',
} as const;

export async function configureMedicationActions(): Promise<void> {
  if (Platform.OS === 'web') return;

  await Notifications.setNotificationCategoryAsync(CATEGORY_ID, [
    {
      identifier: MEDICATION_ACTIONS.TAKEN,
      buttonTitle: 'Tomada',
      options: { opensAppToForeground: false },
    },
    {
      identifier: MEDICATION_ACTIONS.SNOOZE,
      buttonTitle: 'Posponer 15 min',
      options: { opensAppToForeground: false },
    },
  ]);
}

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

export async function requestNotificationPermissions(): Promise<boolean> {
  if (Platform.OS === 'web') return false;

  const current = await Notifications.getPermissionsAsync();

  if (current.granted) return true;

  const requested = await Notifications.requestPermissionsAsync();
  return requested.granted;
}

export async function checkExactAlarmPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;

  const permission = await Notifications.getExactAlarmPermissionsAsync();
  return permission.granted;
}

export async function requestExactAlarmPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;

  if (await checkExactAlarmPermission()) return true;

  await Notifications.requestExactAlarmPermissionsAsync();

  return await checkExactAlarmPermission();
}

export async function openDoNotDisturbSettings(): Promise<void> {
  if (Platform.OS !== 'android') return;

  await IntentLauncher.startActivityAsync(
    IntentLauncher.ActivityAction.NOTIFICATION_POLICY_ACCESS_SETTINGS
  );
}

export async function configureMedicationChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;

  await getActiveMedicationSound();
}

export async function getMedicationReminderChannelId(): Promise<string | null> {
  if (!supportsAndroidNotificationChannels()) return null;

  return (await getActiveMedicationSound()).channelId;
}

export async function getMedicationChannelStatus(): Promise<{
  exists: boolean;
  bypassDnd: boolean;
  importance: AndroidImportance | null;
}> {
  if (Platform.OS !== 'android') {
    return { exists: true, bypassDnd: false, importance: null };
  }
  if (!supportsAndroidNotificationChannels()) {
    return { exists: false, bypassDnd: false, importance: null };
  }

  const selection = await getActiveMedicationSound();
  const channel = await Notifications.getNotificationChannelAsync(
    selection.channelId
  );

  return {
    exists: channel !== null,
    bypassDnd: channel?.bypassDnd ?? false,
    importance: channel?.importance ?? null,
  };
}

export async function initializeNotifications(): Promise<{
  notificationsGranted: boolean;
  exactAlarmGranted: boolean;
}> {
  if (Platform.OS === 'web') {
    return { notificationsGranted: false, exactAlarmGranted: true };
  }

  await configureMedicationChannel();
  await configureMedicationActions();

  const notificationsGranted = await requestNotificationPermissions();

  const exactAlarmGranted =
    Platform.OS === 'android'
      ? await checkExactAlarmPermission()
      : true;

  return { notificationsGranted, exactAlarmGranted };
}

export async function scheduleMedicationReminder(params: {
  medicationId: string;
  doseId: string;
  medicationName: string;
  dosage: string;
  scheduledAt: Date;
}): Promise<string> {
  if (Platform.OS === 'web') {
    throw new Error('Los recordatorios locales no están disponibles en web.');
  }

  if (params.scheduledAt.getTime() <= Date.now()) {
    throw new Error('La fecha del recordatorio debe ser futura.');
  }

  const exactAlarmGranted =
    Platform.OS === 'android'
      ? await checkExactAlarmPermission()
      : true;
  const channelId = await getMedicationReminderChannelId();
  const useDefaultSound =
    Platform.OS === 'ios' ||
    (Platform.OS === 'android' && !supportsAndroidNotificationChannels());

  const trigger: Notifications.DateTriggerInput = {
    type: Notifications.SchedulableTriggerInputTypes.DATE,
    date: params.scheduledAt,
    ...(Platform.OS === 'android'
      ? {
          ...(channelId ? { channelId } : {}),
          delivery: exactAlarmGranted ? 'alarmClock' : 'bestEffort',
        }
      : {}),
  };

  return await Notifications.scheduleNotificationAsync({
    content: {
      title: `Hora de tomar ${params.medicationName}`,
      body: `Dosis: ${params.dosage}`,
      ...(useDefaultSound ? { sound: 'default' as const } : {}),
      categoryIdentifier: CATEGORY_ID,
      data: {
        medicationId: params.medicationId,
        doseId: params.doseId,
        scheduledAt: params.scheduledAt.toISOString(),
      },
    },
    trigger,
  });
}

export async function cancelMedicationReminder(
  notificationId: string
): Promise<void> {
  if (Platform.OS === 'web') return;

  await Notifications.cancelScheduledNotificationAsync(notificationId);
  await Notifications.dismissNotificationAsync(notificationId);
}

export async function cancelAllMedicationReminders(): Promise<void> {
  if (Platform.OS === 'web') return;

  await Notifications.cancelAllScheduledNotificationsAsync();
}
