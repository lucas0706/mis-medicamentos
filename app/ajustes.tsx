import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Button, HelperText, Surface } from 'react-native-paper';

import { SectionHeader } from '@/components/SectionHeader';
import { useAppTheme, type ThemePreference } from '@/components/AppThemeProvider';
import { fontFamilies } from '@/constants/theme';
import {
  chooseMedicationSound,
  getActiveMedicationSound,
  restoreDefaultMedicationSound,
  type MedicationSoundSelection,
} from '@/src/services/medicationSound';
import { configureMedicationActions } from '@/src/services/notificationService';
import { syncMedicationRemindersAfterChange } from '@/src/services/reminderSync';
import {
  createBackupFile,
  restoreBackup,
  selectBackupFile,
  type BackupSelection,
} from '@/src/services/backupService';
import {
  DEFAULT_REMINDER_PREFERENCES,
  getReminderPreferences,
  saveReminderPreferences,
  SNOOZE_INTERVAL_OPTIONS,
  SNOOZE_LIMIT_OPTIONS,
  type ReminderPreferences,
} from '@/src/services/reminderPreferences';

type ChoiceOption<T extends string | number> = {
  value: T;
  label: string;
};

function ChoiceGrid<T extends string | number>({
  options,
  value,
  onChange,
}: {
  options: ChoiceOption<T>[];
  value: T;
  onChange: (value: T) => void;
}) {
  const { palette } = useAppTheme();

  return (
    <View style={styles.choiceGrid}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={String(option.value)}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            onPress={() => onChange(option.value)}
            style={[
              styles.choice,
              {
                backgroundColor: selected
                  ? palette.primaryContainer
                  : palette.surfaceContainer,
                borderColor: selected ? palette.primary : 'transparent',
              },
            ]}
          >
            <Text
              style={[
                styles.choiceText,
                {
                  color: selected
                    ? palette.onPrimaryContainer
                    : palette.textPrimary,
                },
              ]}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export default function SettingsScreen() {
  const { palette, preference, setPreference } = useAppTheme();
  const [reminderPreferences, setReminderPreferences] =
    useState<ReminderPreferences>(DEFAULT_REMINDER_PREFERENCES);
  const [soundSelection, setSoundSelection] =
    useState<MedicationSoundSelection | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [soundError, setSoundError] = useState('');
  const [settingsError, setSettingsError] = useState('');
  const [backupSelection, setBackupSelection] = useState<BackupSelection | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupError, setBackupError] = useState('');

  useEffect(() => {
    let active = true;

    async function loadSettings() {
      try {
        const preferences = await getReminderPreferences();
        if (active) setReminderPreferences(preferences);

        if (Platform.OS === 'android') {
          const sound = await getActiveMedicationSound();
          if (active) setSoundSelection(sound);
        }
      } catch (error) {
        if (active) {
          setSettingsError(
            error instanceof Error
              ? error.message
              : 'No se pudieron cargar los ajustes.'
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadSettings();
    return () => {
      active = false;
    };
  }, []);

  async function updateReminderPreference(
    next: ReminderPreferences
  ): Promise<void> {
    if (saving) return;
    setSaving(true);
    setSettingsError('');
    try {
      await saveReminderPreferences(next);
      setReminderPreferences(next);
      await configureMedicationActions();
    } catch (error) {
      setSettingsError(
        error instanceof Error
          ? error.message
          : 'No se pudo guardar la configuración.'
      );
    } finally {
      setSaving(false);
    }
  }

  async function changeTheme(next: ThemePreference): Promise<void> {
    try {
      await setPreference(next);
    } catch (error) {
      setSettingsError(
        error instanceof Error
          ? error.message
          : 'No se pudo guardar el tema.'
      );
    }
  }

  async function selectSound(): Promise<void> {
    if (saving) return;
    setSaving(true);
    setSoundError('');
    try {
      const selection = await chooseMedicationSound();
      if (selection) {
        setSoundSelection(selection);
        await syncMedicationRemindersAfterChange('cambiar el sonido');
      }
    } catch (error) {
      setSoundError(
        error instanceof Error
          ? error.message
          : 'No se pudo guardar el sonido seleccionado.'
      );
    } finally {
      setSaving(false);
    }
  }

  async function resetSound(): Promise<void> {
    if (saving) return;
    setSaving(true);
    setSoundError('');
    try {
      const selection = await restoreDefaultMedicationSound();
      setSoundSelection(selection);
      await syncMedicationRemindersAfterChange('restaurar el sonido predeterminado');
    } catch (error) {
      setSoundError(
        error instanceof Error
          ? error.message
          : 'No se pudo restaurar el sonido predeterminado.'
      );
    } finally {
      setSaving(false);
    }
  }

  async function createBackup(): Promise<void> {
    if (backupBusy) return;
    setBackupBusy(true);
    setBackupError('');
    try {
      const fileName = await createBackupFile();
      if (fileName) {
        Alert.alert(
          'Copia creada',
          'Se guardó ' + fileName + ' en la carpeta que seleccionaste.'
        );
      }
    } catch (error) {
      setBackupError(
        error instanceof Error ? error.message : 'No se pudo crear la copia de seguridad.'
      );
    } finally {
      setBackupBusy(false);
    }
  }

  async function chooseBackupFile(): Promise<void> {
    if (backupBusy) return;
    setBackupBusy(true);
    setBackupError('');
    try {
      const selection = await selectBackupFile();
      if (selection) setBackupSelection(selection);
    } catch (error) {
      setBackupError(
        error instanceof Error ? error.message : 'No se pudo leer el archivo seleccionado.'
      );
      setBackupSelection(null);
    } finally {
      setBackupBusy(false);
    }
  }

  async function confirmBackupRestore(): Promise<void> {
    if (!backupSelection || backupBusy) return;
    const selected = backupSelection;
    setBackupBusy(true);
    setBackupError('');
    try {
      const result = await restoreBackup(selected);
      try {
        await setPreference(selected.payload.data.preferences.theme);
      } catch {
        // The preference was persisted by the backup service; this only refreshes the in-memory theme.
      }
      setReminderPreferences(selected.payload.data.preferences.reminders);
      setBackupSelection(null);

      const warnings = [
        result.preferenceWarning,
        ...result.reminderWarnings,
      ].filter(Boolean);
      const summary =
        'Se restauraron ' + selected.preview.medicationCount + ' medicamentos, ' +
        selected.preview.scheduleCount + ' horarios y ' +
        selected.preview.doseLogCount + ' registros del historial.';

      Alert.alert(
        warnings.length > 0 ? 'Copia restaurada con advertencias' : 'Copia restaurada',
        summary + (warnings.length > 0 ? '\n\n' + warnings.join('\n') : '') +
          (warnings.length === 0 ? '\nLos recordatorios se reconstruyeron.' : '')
      );
    } catch (error) {
      setBackupError(
        error instanceof Error ? error.message : 'No se pudo restaurar la copia.'
      );
    } finally {
      setBackupBusy(false);
    }
  }

  function requestBackupRestore(): void {
    if (!backupSelection) return;
    Alert.alert(
      '¿Reemplazar los datos actuales?',
      'La restauración reemplazará los medicamentos, horarios, historial, stock y preferencias actuales por los del archivo seleccionado. Esta acción no se puede deshacer.',
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Restaurar',
          style: 'destructive',
          onPress: () => void confirmBackupRestore(),
        },
      ]
    );
  }

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: palette.background }]}
      edges={['top', 'left', 'right']}
    >
      <SectionHeader
        title="Ajustes"
        rightAccessory={
          <Button compact mode="text" onPress={() => router.back()}>
            Cerrar
          </Button>
        }
      />
      {loading ? (
        <ActivityIndicator
          style={styles.loading}
          color={palette.primary}
          accessibilityLabel="Cargando ajustes"
        />
      ) : (
        <ScrollView
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
        >
          <Surface
            elevation={1}
            style={[styles.card, { backgroundColor: palette.surfaceCard }]}
          >
            <View style={styles.sectionHeading}>
              <MaterialCommunityIcons
                name="theme-light-dark"
                size={22}
                color={palette.primary}
              />
              <Text style={[styles.sectionTitle, { color: palette.textPrimary }]}>
                Apariencia
              </Text>
            </View>
            <Text style={[styles.description, { color: palette.textSecondary }]}>
              Elegí cómo querés que se vea la aplicación.
            </Text>
            <ChoiceGrid
              value={preference}
              onChange={(value) => void changeTheme(value)}
              options={[
                { value: 'system', label: 'Sistema' },
                { value: 'light', label: 'Claro' },
                { value: 'dark', label: 'Oscuro' },
              ]}
            />
          </Surface>

          <Surface
            elevation={1}
            style={[styles.card, { backgroundColor: palette.surfaceCard }]}
          >
            <View style={styles.sectionHeading}>
              <MaterialCommunityIcons
                name="bell-outline"
                size={22}
                color={palette.primary}
              />
              <Text style={[styles.sectionTitle, { color: palette.textPrimary }]}>
                Recordatorios
              </Text>
            </View>
            <Text style={[styles.fieldTitle, { color: palette.textPrimary }]}>
              Tiempo de posposición
            </Text>
            <Text style={[styles.description, { color: palette.textSecondary }]}>
              Cuánto tiempo esperar antes de volver a avisarte.
            </Text>
            <ChoiceGrid
              value={reminderPreferences.snoozeMinutes}
              onChange={(value) =>
                void updateReminderPreference({
                  ...reminderPreferences,
                  snoozeMinutes: value,
                })
              }
              options={SNOOZE_INTERVAL_OPTIONS.map((minutes) => ({
                value: minutes,
                label: `${minutes} min`,
              }))}
            />
            <View style={styles.fieldDivider} />
            <Text style={[styles.fieldTitle, { color: palette.textPrimary }]}>
              Cantidad máxima de posposiciones
            </Text>
            <Text style={[styles.description, { color: palette.textSecondary }]}>
              Límite por cada toma. Al alcanzarlo, el siguiente aviso solo permitirá marcarla como tomada.
            </Text>
            <ChoiceGrid
              value={reminderPreferences.maxSnoozes}
              onChange={(value) =>
                void updateReminderPreference({
                  ...reminderPreferences,
                  maxSnoozes: value,
                })
              }
              options={SNOOZE_LIMIT_OPTIONS.map((count) => ({
                value: count,
                label: count === 0 ? 'Sin límite' : `${count} veces`,
              }))}
            />
          </Surface>

          {Platform.OS === 'android' ? (
            <Surface
              elevation={1}
              style={[styles.card, { backgroundColor: palette.surfaceCard }]}
            >
              <View style={styles.sectionHeading}>
                <MaterialCommunityIcons
                  name="music-note"
                  size={22}
                  color={palette.primary}
                />
                <Text style={[styles.sectionTitle, { color: palette.textPrimary }]}>
                  Sonido de notificaciones
                </Text>
              </View>
              <Text style={[styles.soundName, { color: palette.textPrimary }]}>
                {soundSelection?.name ?? 'Tono predeterminado del sistema'}
              </Text>
              {Number(Platform.Version) < 26 ? (
                <Text style={[styles.description, { color: palette.textSecondary }]}>
                  En Android 7, las notificaciones usan el sonido predeterminado. Los tonos personalizados requieren Android 8 o posterior.
                </Text>
              ) : null}
              <View style={styles.soundActions}>
                <Button
                  compact
                  mode="outlined"
                  icon="music-note-plus"
                  onPress={() => void selectSound()}
                  loading={saving}
                  disabled={saving}
                >
                  Elegir otro tono
                </Button>
                <Button
                  compact
                  mode="text"
                  icon="restore"
                  onPress={() => void resetSound()}
                  loading={saving}
                  disabled={saving}
                >
                  Usar predeterminado
                </Button>
              </View>
              {soundError ? (
                <HelperText type="error" visible>{soundError}</HelperText>
              ) : null}
            </Surface>
          ) : null}

          <Surface
            elevation={1}
            style={[styles.card, { backgroundColor: palette.surfaceCard }]}
          >
            <View style={styles.sectionHeading}>
              <MaterialCommunityIcons
                name="cloud-upload-outline"
                size={22}
                color={palette.primary}
              />
              <Text style={[styles.sectionTitle, { color: palette.textPrimary }]}>
                Copia de seguridad
              </Text>
            </View>
            <Text style={[styles.description, { color: palette.textSecondary }]}>
              Guardá una copia de tus medicamentos, horarios, historial, stock y preferencias de apariencia y recordatorios para poder recuperarlos más adelante.
            </Text>

            <View style={styles.backupInfo}>
              <MaterialCommunityIcons
                name="shield-check-outline"
                size={24}
                color={palette.primary}
              />
              <View style={styles.backupInfoText}>
                <Text style={[styles.fieldTitle, { color: palette.textPrimary }]}>
                  Tus datos están en este dispositivo
                </Text>
                <Text style={[styles.description, { color: palette.textSecondary }]}>
                  La copia se crea únicamente cuando vos lo decidís.
                </Text>
              </View>
            </View>

            <View style={styles.fieldDivider} />

            <Text style={[styles.fieldTitle, { color: palette.textPrimary }]}>
              Crear copia de seguridad
            </Text>
            <Text style={[styles.description, { color: palette.textSecondary }]}>
              Se incluirán tus medicamentos, dosis, horarios, historial de tomas, tomas omitidas, stock y preferencias de apariencia y recordatorios.
            </Text>
            <Button
              mode="contained"
              icon="download"
              onPress={() => void createBackup()}
              loading={backupBusy}
              disabled={saving || backupBusy}
            >
              Crear copia de seguridad
            </Button>
            <Text style={[styles.description, { color: palette.textSecondary }]}>
              El tono personalizado no se incluye porque Android lo vincula al dispositivo. Si cambiás de teléfono, tendrás que seleccionarlo nuevamente.
            </Text>

            <View style={styles.fieldDivider} />

            <Text style={[styles.fieldTitle, { color: palette.textPrimary }]}>
              Restaurar copia de seguridad
            </Text>
            <Text style={[styles.description, { color: palette.textSecondary }]}>
              Seleccioná un archivo de respaldo guardado anteriormente.
            </Text>
            <View
              style={[
                styles.backupFile,
                { borderColor: palette.outlineVariant },
              ]}
            >
              <MaterialCommunityIcons
                name="file-document-outline"
                size={24}
                color={palette.textSecondary}
              />
              <View style={styles.backupInfoText}>
                <Text style={[styles.fieldTitle, { color: palette.textPrimary }]}>
                  {backupSelection?.preview.fileName ?? 'Ningún archivo seleccionado'}
                </Text>
                <Text style={[styles.description, { color: palette.textSecondary }]}>
                  {backupSelection
                    ? new Date(backupSelection.preview.createdAt).toLocaleString() +
                      ' · ' + backupSelection.preview.medicationCount + ' medicamentos'
                    : 'Elegí un archivo para continuar'}
                </Text>
              </View>
              {backupSelection ? (
                <MaterialCommunityIcons
                  name="check-circle"
                  size={22}
                  color={palette.primary}
                />
              ) : null}
            </View>
            <Button
              mode="outlined"
              icon="folder-open-outline"
              onPress={() => void chooseBackupFile()}
              loading={backupBusy}
              disabled={saving || backupBusy}
            >
              {backupSelection ? 'Cambiar archivo' : 'Seleccionar archivo'}
            </Button>
            {backupSelection ? (
              <>
                <Text style={[styles.description, { color: palette.textSecondary }]}>
                  Respaldo del {new Date(backupSelection.preview.createdAt).toLocaleString()}.
                  {' '}Incluye {backupSelection.preview.scheduleCount} horarios y {backupSelection.preview.doseLogCount} registros de tomas.
                </Text>
                <Button
                  mode="contained"
                  icon="backup-restore"
                  onPress={requestBackupRestore}
                  loading={backupBusy}
                  disabled={saving || backupBusy}
                >
                  Restaurar copia
                </Button>
              </>
            ) : null}
            {backupError ? (
              <HelperText type="error" visible>{backupError}</HelperText>
            ) : null}
          </Surface>

          {settingsError ? (
            <HelperText type="error" visible>{settingsError}</HelperText>
          ) : null}
          <Text style={[styles.footer, { color: palette.textSecondary }]}>
            Los cambios se guardan automáticamente.
          </Text>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: {
    paddingHorizontal: 20,
    paddingBottom: 32,
    gap: 16,
  },
  loading: { marginTop: 40 },
  card: {
    padding: 16,
    borderRadius: 24,
    gap: 12,
  },
  sectionHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  sectionTitle: {
    fontFamily: fontFamilies.semiBold,
    fontSize: 16,
  },
  description: {
    fontFamily: fontFamilies.regular,
    fontSize: 13,
    lineHeight: 19,
  },
  fieldTitle: {
    fontFamily: fontFamilies.semiBold,
    fontSize: 14,
  },
  choiceGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  choice: {
    minWidth: 64,
    flexGrow: 1,
    borderWidth: 1,
    borderRadius: 14,
    paddingVertical: 11,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  choiceText: {
    fontFamily: fontFamilies.semiBold,
    fontSize: 13,
  },
  fieldDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: '#88888855',
    marginVertical: 2,
  },
  soundName: {
    fontFamily: fontFamilies.medium,
    fontSize: 14,
  },
  backupInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 16,
    backgroundColor: '#88888812',
  },
  backupInfoText: {
    flex: 1,
    gap: 3,
  },
  backupFile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: 16,
    padding: 12,
  },
  soundActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 4,
  },
  footer: {
    fontFamily: fontFamilies.regular,
    fontSize: 12,
    textAlign: 'center',
    paddingVertical: 4,
  },
});
