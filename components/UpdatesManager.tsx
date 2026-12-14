import { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import { Snackbar } from 'react-native-paper';
import Storage from 'expo-sqlite/kv-store';
import * as Updates from 'expo-updates';

import { useAppTheme } from '@/components/AppThemeProvider';

const UPDATE_NOTICE_KEY = 'mis-medicamentos.pending-update-notice';

export function UpdatesManager() {
  const { isUpdatePending } = Updates.useUpdates();
  const { palette } = useAppTheme();
  const [storageReady, setStorageReady] = useState(false);
  const [noticeVisible, setNoticeVisible] = useState(false);

  useEffect(() => {
    let active = true;

    async function readPendingNotice() {
      try {
        const pendingNotice = await Storage.getItem(UPDATE_NOTICE_KEY);

        if (pendingNotice === 'true') {
          await Storage.removeItem(UPDATE_NOTICE_KEY);
          if (active) setNoticeVisible(true);
        }
      } catch (error) {
        console.warn('No se pudo consultar el aviso de actualización:', error);
      } finally {
        if (active) setStorageReady(true);
      }
    }

    void readPendingNotice();

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!storageReady || !Updates.isEnabled || !isUpdatePending) return;

    let active = true;

    async function applyDownloadedUpdate() {
      try {
        await Storage.setItem(UPDATE_NOTICE_KEY, 'true');
        if (active) {
          await Updates.reloadAsync();
        }
      } catch (error) {
        try {
          await Storage.removeItem(UPDATE_NOTICE_KEY);
        } catch {
          // El aviso pendiente no debe impedir el uso de la aplicación.
        }
        console.warn('No se pudo aplicar la actualización descargada:', error);
      }
    }

    void applyDownloadedUpdate();

    return () => {
      active = false;
    };
  }, [isUpdatePending, storageReady]);

  return (
    <Snackbar
      visible={noticeVisible}
      onDismiss={() => setNoticeVisible(false)}
      duration={4500}
      style={[
        styles.snackbar,
        { backgroundColor: palette.surfaceContainer },
      ]}
      theme={{
        colors: {
          inverseSurface: palette.surfaceContainer,
          inverseOnSurface: palette.textPrimary,
          inversePrimary: palette.primary,
        },
      }}
    >
      Actualización instalada. Mis Medicamentos se actualizó automáticamente.
    </Snackbar>
  );
}

const styles = StyleSheet.create({
  snackbar: {
    borderRadius: 18,
    marginHorizontal: 12,
    marginBottom: 8,
  },
});
