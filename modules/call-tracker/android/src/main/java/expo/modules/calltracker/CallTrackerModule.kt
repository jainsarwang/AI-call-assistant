package expo.modules.calltracker

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.CallLog
import android.provider.ContactsContract
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class CallTrackerModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw CodedException("E_NO_CONTEXT", "React context unavailable", null)

  override fun definition() = ModuleDefinition {
    Name("CallTracker")
    Events("callRinging", "callAnswered", "callEnded")

    OnCreate { instance = this@CallTrackerModule }
    OnDestroy { if (instance === this@CallTrackerModule) instance = null }

    AsyncFunction("getHistory") { limit: Int ->
      val ctx = context
      if (ctx.checkSelfPermission(Manifest.permission.READ_CALL_LOG) != PackageManager.PERMISSION_GRANTED) {
        throw CodedException("E_PERMISSION", "READ_CALL_LOG not granted", null)
      }
      val out = ArrayList<Map<String, Any?>>()
      val cols = arrayOf(
        CallLog.Calls._ID, CallLog.Calls.NUMBER, CallLog.Calls.CACHED_NAME,
        CallLog.Calls.TYPE, CallLog.Calls.DATE, CallLog.Calls.DURATION
      )
      ctx.contentResolver.query(CallLog.Calls.CONTENT_URI, cols, null, null, "${CallLog.Calls.DATE} DESC")
        ?.use { c ->
          while (c.moveToNext() && out.size < limit) {
            val number = c.getString(1) ?: ""
            val type = when (c.getInt(3)) {
              CallLog.Calls.INCOMING_TYPE -> "incoming"
              CallLog.Calls.OUTGOING_TYPE -> "outgoing"
              CallLog.Calls.MISSED_TYPE -> "missed"
              CallLog.Calls.REJECTED_TYPE -> "rejected"
              CallLog.Calls.VOICEMAIL_TYPE -> "voicemail"
              else -> "other"
            }
            out.add(
              mapOf(
                "id" to c.getString(0),
                "number" to number,
                "name" to (c.getString(2)?.takeIf { it.isNotEmpty() } ?: lookupName(ctx, number)),
                "type" to type,
                "timestamp" to c.getLong(4).toDouble(),
                "duration" to c.getInt(5)
              )
            )
          }
        }
      out
    }
  }

  fun emit(name: String, body: Map<String, Any?>) {
    sendEvent(name, body)
  }

  companion object {
    @Volatile
    var instance: CallTrackerModule? = null

    fun lookupName(ctx: Context, number: String?): String? {
      if (number.isNullOrEmpty()) return null
      if (ctx.checkSelfPermission(Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) return null
      return try {
        val uri = Uri.withAppendedPath(ContactsContract.PhoneLookup.CONTENT_FILTER_URI, Uri.encode(number))
        ctx.contentResolver.query(uri, arrayOf(ContactsContract.PhoneLookup.DISPLAY_NAME), null, null, null)
          ?.use { if (it.moveToFirst()) it.getString(0) else null }
      } catch (e: Exception) {
        null
      }
    }
  }
}
