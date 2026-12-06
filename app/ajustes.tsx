import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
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
