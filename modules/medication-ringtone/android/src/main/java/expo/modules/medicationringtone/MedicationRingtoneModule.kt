package expo.modules.medicationringtone

import android.app.Activity
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.util.Log
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.functions.Queues
import java.security.MessageDigest

private const val RINGTONE_PICKER_REQUEST_CODE = 62041
// v1 channels may have bypassed Do Not Disturb; leave them untouched and use fresh IDs.
private const val CHANNEL_ID_PREFIX = "medication-reminders-v2-"
private const val CHANNEL_NAME = "Recordatorios de medicamentos"
private const val LOG_TAG = "MedicationRingtone"

private data class RingtoneSelection(
  val uri: Uri?,
  val name: String
)

class MedicationRingtoneModule : Module() {
  private var pickerPromise: Promise? = null

  override fun definition() = ModuleDefinition {
    Name("MedicationRingtone")

    AsyncFunction("openPicker") { currentUri: String?, promise: Promise ->
      val activity = appContext.currentActivity
      if (activity == null) {
        promise.reject("E_NO_ACTIVITY", "No hay una actividad disponible para abrir el selector.", null)
      } else if (pickerPromise != null) {
        promise.reject("E_PICKER_IN_PROGRESS", "El selector de tonos ya está abierto.", null)
      } else {
        val defaultUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
        val intent = Intent(RingtoneManager.ACTION_RINGTONE_PICKER).apply {
          putExtra(RingtoneManager.EXTRA_RINGTONE_TYPE, RingtoneManager.TYPE_ALARM)
          putExtra(RingtoneManager.EXTRA_RINGTONE_TITLE, "Sonido de recordatorios")
          putExtra(RingtoneManager.EXTRA_RINGTONE_SHOW_DEFAULT, true)
          putExtra(RingtoneManager.EXTRA_RINGTONE_DEFAULT_URI, defaultUri)
          putExtra(RingtoneManager.EXTRA_RINGTONE_SHOW_SILENT, false)
          putExtra(
            RingtoneManager.EXTRA_RINGTONE_EXISTING_URI,
            currentUri?.let(Uri::parse) ?: defaultUri
          )
        }

        pickerPromise = promise
        try {
          activity.startActivityForResult(intent, RINGTONE_PICKER_REQUEST_CODE)
        } catch (error: Exception) {
          takePickerPromise(promise)?.reject(
            "E_PICKER_LAUNCH_FAILED",
            "No se pudo abrir el selector de tonos.",
            error
          )
        }
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("ensureChannel") { uri: String? ->
      ensureChannel(uri?.let(Uri::parse))
    }

    OnActivityDestroys {
      takePickerPromise()?.reject(
        "E_ACTIVITY_DESTROYED",
        "La actividad se cerró antes de completar la selección del tono.",
        null
      )
    }

    OnActivityResult { _, payload ->
      if (payload.requestCode == RINGTONE_PICKER_REQUEST_CODE) {
        val promise = takePickerPromise()

        if (promise != null) {
          if (payload.resultCode != Activity.RESULT_OK) {
            promise.resolve(null)
          } else {
            val pickedUri =
              payload.data?.getParcelableExtra<Uri>(RingtoneManager.EXTRA_RINGTONE_PICKED_URI)
                ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
            try {
              promise.resolve(ensureChannel(pickedUri))
            } catch (error: Exception) {
              promise.reject(
                "E_CHANNEL_CREATE_FAILED",
                "No se pudo preparar el canal de notificaciones para este tono.",
                error
              )
            }
          }
        }
      }
    }
  }

  private val context: Context
    get() = requireNotNull(appContext.reactContext)

  private fun takePickerPromise(expected: Promise? = null): Promise? {
    val pending = pickerPromise ?: return null
    if (expected != null && pending !== expected) return null

    pickerPromise = null
    return pending
  }

  private fun ensureChannel(requestedUri: Uri?): Map<String, Any?> {
    val selection = resolveSelection(requestedUri)
    val channelId = createChannelId(selection.uri)

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val notificationManager =
        context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

      if (notificationManager.getNotificationChannel(channelId) == null) {
        val audioAttributes = AudioAttributes.Builder()
          .setUsage(AudioAttributes.USAGE_ALARM)
          .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
          .build()
        val channel = NotificationChannel(
          channelId,
          "$CHANNEL_NAME · ${selection.name}",
          NotificationManager.IMPORTANCE_MAX
        ).apply {
          description = "Alarmas programadas para las tomas de medicamentos."
          enableVibration(true)
          vibrationPattern = longArrayOf(0, 400, 200, 400)
          setSound(selection.uri, audioAttributes)
        }
        notificationManager.createNotificationChannel(channel)
      }
    }

    return mapOf(
      "uri" to selection.uri?.toString(),
      "name" to selection.name,
      "channelId" to channelId
    )
  }

  private fun resolveSelection(requestedUri: Uri?): RingtoneSelection {
    val alarmDefaultUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
    val notificationDefaultUri =
      RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
    val defaultUris = listOfNotNull(alarmDefaultUri, notificationDefaultUri).distinct()
    val candidate = requestedUri ?: defaultUris.firstOrNull()

    if (candidate != null) {
      val title = getRingtoneTitle(candidate)
      if (title != null) {
        val name =
          if (candidate in defaultUris) "Predeterminado del sistema" else title
        return RingtoneSelection(candidate, name)
      }
    }

    for (defaultUri in defaultUris) {
      if (defaultUri != candidate && getRingtoneTitle(defaultUri) != null) {
        return RingtoneSelection(defaultUri, "Predeterminado del sistema")
      }
    }

    return RingtoneSelection(null, "Predeterminado del sistema")
  }

  private fun getRingtoneTitle(uri: Uri): String? {
    return try {
      val ringtone = RingtoneManager.getRingtone(context, uri) ?: return null
      val title = ringtone.getTitle(context)
      title.takeIf { it.isNotBlank() }
    } catch (error: RuntimeException) {
      Log.w(LOG_TAG, "No se pudo resolver la URI del tono; se usará el predeterminado.", error)
      null
    }
  }

  private fun createChannelId(uri: Uri?): String {
    val key = uri?.toString() ?: "system-default-unavailable"
    val digest = MessageDigest.getInstance("SHA-256")
      .digest(key.toByteArray(Charsets.UTF_8))
      .joinToString("") { byte -> "%02x".format(byte.toInt() and 0xff) }
    return "$CHANNEL_ID_PREFIX$digest"
  }
}
