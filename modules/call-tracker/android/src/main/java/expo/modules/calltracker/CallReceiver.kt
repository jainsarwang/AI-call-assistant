package expo.modules.calltracker

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.telephony.TelephonyManager
import androidx.core.app.NotificationCompat

/** Declared in the module manifest, so it fires even when the app is closed. */
class CallReceiver : BroadcastReceiver() {

  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != TelephonyManager.ACTION_PHONE_STATE_CHANGED) return
    val state = intent.getStringExtra(TelephonyManager.EXTRA_STATE) ?: return
    @Suppress("DEPRECATION")
    val number = intent.getStringExtra(TelephonyManager.EXTRA_INCOMING_NUMBER)
    val module = CallTrackerModule.instance

    when (state) {
      TelephonyManager.EXTRA_STATE_RINGING -> {
        // Android sends two RINGING broadcasts; the first often has no number, so skip empty ones.
        if (number.isNullOrEmpty()) return
        val name = CallTrackerModule.lookupName(context, number)
        lastNumber = number
        notifyIncoming(context, name, number)
        module?.emit("callRinging", mapOf("number" to number, "name" to name))
      }
      TelephonyManager.EXTRA_STATE_OFFHOOK ->
        module?.emit("callAnswered", mapOf("number" to lastNumber))
      TelephonyManager.EXTRA_STATE_IDLE -> {
        (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).cancel(NOTIF_ID)
        module?.emit("callEnded", mapOf("number" to lastNumber))
        lastNumber = null
      }
    }
  }

  private fun notifyIncoming(context: Context, name: String?, number: String) {
    if (Build.VERSION.SDK_INT >= 33 &&
      context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
    ) return
    val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= 26) {
      nm.createNotificationChannel(NotificationChannel(CHANNEL, "Incoming calls", NotificationManager.IMPORTANCE_HIGH))
    }
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
    val open = PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    val n = NotificationCompat.Builder(context, CHANNEL)
      .setSmallIcon(android.R.drawable.sym_call_incoming)
      .setContentTitle(name ?: "Unknown caller")
      .setContentText("Incoming call · $number")
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setContentIntent(open)
      .setAutoCancel(true)
      .build()
    nm.notify(NOTIF_ID, n)
  }

  companion object {
    private const val CHANNEL = "incoming_calls"
    private const val NOTIF_ID = 4201

    @Volatile
    private var lastNumber: String? = null
  }
}
