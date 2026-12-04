# mis-medicamentos
Aplicación Android para recordatorios y seguimiento de medicamentos.

## Preparación Android antes de la Development Build

La inicialización de la app abre SQLite, registra las acciones de notificación y
sincroniza los próximos siete días. La generación usa fechas de calendario
locales; las frecuencias por intervalo toman la fecha de inicio y el primer
horario habilitado como ancla. Las tomas realizadas conservan la copia de dosis
registrada en `dose_logs`; las tomas pendientes que coinciden con un horario
vigente se actualizan con sus datos actuales.

`dose_logs` no identifica si una toma pendiente fue generada por un horario o
creada manualmente. Por eso, al cambiar un horario se conservan las tomas
pendientes antiguas para no borrar registros manuales; sus recordatorios se
cancelan cuando ya no coinciden con la configuración activa. Una migración que
permita depurar esos registros automáticamente requiere primero modelar su
origen sin alterar el historial existente.

`expo-notifications` agrega `RECEIVE_BOOT_COMPLETED` a la configuración Android
de forma automática y reconstruye las notificaciones programadas después de un
reinicio. No se declara nuevamente en `app.json`. La app verifica el permiso de
notificaciones y el permiso real de alarmas exactas; si Android no concede este
último, programa con `bestEffort`, que el sistema o el fabricante pueden
retrasar. La solicitud del permiso de alarma exacta está disponible en el
servicio, pero debe iniciarse desde una acción explícita del usuario porque
Android abre la configuración del sistema y puede reiniciar la app.

El canal `medication-reminders-v1` configura importancia máxima, sonido
predeterminado, vibración y uso de audio de alarma. Android conserva los cambios
que el usuario realice en un canal ya creado. `bypassDnd` es solo una solicitud
del canal: Expo SDK 58 no expone una consulta del permiso especial de acceso a
No molestar. La app puede abrir la configuración del sistema, pero no puede
garantizar que el fabricante o la política de silencio permitan el aviso.

La tarea de acciones en segundo plano cubre las acciones de notificaciones
locales en Android. En iOS, Expo ejecuta esa tarea para acciones de
notificaciones remotas, no para estas locales; las respuestas locales se
procesan al abrir la app o mediante el listener en primer plano.

### Verificaciones en dispositivo Android

- Conceder y revocar `POST_NOTIFICATIONS`, y comprobar el comportamiento tras
  volver a la app.
- Probar una acción «Tomada» con stock suficiente e insuficiente, y verificar
  que las repeticiones no cambien el inventario más de una vez.
- Posponer una toma y verificar que quede un único aviso 15 minutos después.
- Probar con y sin permiso de alarmas exactas, y comprobar la revocación del
  permiso desde Ajustes.
- Revisar el canal, el sonido, la vibración y No molestar en Ajustes Android;
  las preferencias del canal pueden prevalecer sobre la configuración de la app.
- Reiniciar el dispositivo y comprobar la recuperación de los avisos.
- Cambiar la zona horaria del dispositivo, reabrir la app y comprobar que las
  tomas diarias y por días específicos coincidan con el horario local.

La primera Development Build puede generarse con:

```sh
npx eas-cli@latest build --profile development --platform android
```

Ese comando no se ejecutó como parte de esta preparación.
