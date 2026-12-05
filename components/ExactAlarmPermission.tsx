import Storage from 'expo-sqlite/kv-store';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type PropsWithChildren,
} from 'react';
import {
  AppState,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Button, Dialog, Portal, Surface } from 'react-native-paper';

import { fontFamilies } from '@/constants/theme';
import { useAppTheme } from '@/components/AppThemeProvider';
import {
  checkExactAlarmPermission,
  requestExactAlarmPermission,
} from '@/src/services/notificationService';
import { initializeMedicationApp } from '@/src/services/appInitialization';

const INITIAL_PROMPT_HANDLED_KEY = 'mis-medicamentos.exact-alarm-prompt-handled';
const EXACT_ALARM_EXPLANATION =
  'Para recibir tus recordatorios de medicación a la hora programada, necesitamos habilitar las alarmas exactas.';

interface ExactAlarmPermissionContextValue {
  granted: boolean | null;
  openSettings: () => Promise<void>;
}

const ExactAlarmPermissionContext =
  createContext<ExactAlarmPermissionContextValue | null>(null);

export function ExactAlarmPermissionProvider({
  children,
}: PropsWithChildren) {
  const { palette } = useAppTheme();
  const [granted, setGranted] = useState<boolean | null>(null);
  const [promptVisible, setPromptVisible] = useState(false);
  const [requesting, setRequesting] = useState(false);

  const markInitialPromptHandled = useCallback(async (): Promise<void> => {
    setPromptVisible(false);
    try {
      await Storage.setItem(INITIAL_PROMPT_HANDLED_KEY, 'true');
    } catch (error) {
      console.error(
        'No se pudo guardar la preferencia del aviso de alarmas exactas:',
        error
      );
    }
  }, []);

  const openSettings = useCallback(async (): Promise<void> => {
    await markInitialPromptHandled();
    setRequesting(true);

    try {
      const isGranted = await requestExactAlarmPermission();
      setGranted(isGranted);
    } catch (error) {
      console.error('No se pudo abrir la configuración de alarmas exactas:', error);
    } finally {
      setRequesting(false);
    }
  }, [markInitialPromptHandled]);

  useEffect(() => {
    let mounted = true;

    const checkOnForeground = async (): Promise<void> => {
      const isGranted = await checkExactAlarmPermission();
      if (mounted) setGranted(isGranted);
    };

    async function initialize(): Promise<void> {
      try {
        await initializeMedicationApp();
      } catch (error) {
        console.error('No se pudo inicializar la lógica de medicamentos:', error);
      }

      const isGranted = await checkExactAlarmPermission();
      if (!mounted) return;

      setGranted(isGranted);
      if (!isGranted) {
        const promptHandled = await Storage.getItem(INITIAL_PROMPT_HANDLED_KEY);
        if (mounted && promptHandled !== 'true') {
          setPromptVisible(true);
        }
      }
    }

    void initialize().catch((error: unknown) => {
      console.error('No se pudo comprobar el permiso de alarmas exactas:', error);
    });

    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void checkOnForeground().catch((error: unknown) => {
          console.error(
            'No se pudo comprobar el permiso de alarmas exactas al volver a la app:',
            error
          );
        });
      }
    });

    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);

  const contextValue = useMemo(
    () => ({ granted, openSettings }),
    [granted, openSettings]
  );

  return (
    <ExactAlarmPermissionContext.Provider value={contextValue}>
      {children}
      {Platform.OS === 'android' ? (
        <Portal>
          <Dialog
            visible={promptVisible}
            dismissable
            onDismiss={() => void markInitialPromptHandled()}
          >
            <Dialog.Title>Alarmas exactas</Dialog.Title>
            <Dialog.Content>
              <Text
                style={[
                  styles.dialogText,
                  { color: palette.textPrimary },
                ]}
              >
                {EXACT_ALARM_EXPLANATION}
              </Text>
            </Dialog.Content>
            <Dialog.Actions>
              <Button onPress={() => void markInitialPromptHandled()}>
                Más tarde
              </Button>
              <Button
                onPress={() => void openSettings()}
                loading={requesting}
                disabled={requesting}
              >
                Configurar ahora
              </Button>
            </Dialog.Actions>
          </Dialog>
        </Portal>
      ) : null}
    </ExactAlarmPermissionContext.Provider>
  );
}

export function ExactAlarmPermissionBanner() {
  const context = useContext(ExactAlarmPermissionContext);
  const { palette } = useAppTheme();

  if (!context) {
    throw new Error(
      'ExactAlarmPermissionBanner debe usarse dentro de ExactAlarmPermissionProvider.'
    );
  }
  if (Platform.OS !== 'android' || context.granted !== false) return null;

  return (
    <Surface
      elevation={0}
      style={[
        styles.banner,
        { backgroundColor: palette.warningBackground },
      ]}
    >
      <MaterialCommunityIcons
        name="alarm-off"
        size={22}
        color={palette.warningText}
      />
      <View style={styles.bannerContent}>
        <Text style={[styles.bannerText, { color: palette.warningText }]}>
          Activa las alarmas exactas para recibir tus recordatorios a la hora
          programada.
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => void context.openSettings()}
          style={styles.bannerAction}
        >
          <Text style={[styles.bannerActionText, { color: palette.warningText }]}>
            Configurar
          </Text>
        </Pressable>
      </View>
    </Surface>
  );
}

const styles = StyleSheet.create({
  banner: {
    marginHorizontal: 20,
    marginTop: 10,
    padding: 14,
    borderRadius: 18,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  bannerContent: {
    flex: 1,
    gap: 6,
  },
  bannerText: {
    fontFamily: fontFamilies.medium,
    fontSize: 13,
    lineHeight: 18,
  },
  dialogText: {
    fontFamily: fontFamilies.regular,
    fontSize: 14,
    lineHeight: 20,
  },
  bannerAction: {
    alignSelf: 'flex-start',
    minHeight: 32,
    justifyContent: 'center',
  },
  bannerActionText: {
    fontFamily: fontFamilies.semiBold,
    fontSize: 13,
  },
});
