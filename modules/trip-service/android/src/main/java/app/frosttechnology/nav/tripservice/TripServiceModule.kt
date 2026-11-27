package app.frosttechnology.nav.tripservice

import android.content.Intent
import android.view.WindowManager
import androidx.core.content.ContextCompat
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** show(title, text): starts the trip service or changes its notification. stop(): ends it. keepScreenOn(on): the screen does not time out while the app is in front. Event "onStop": Stop was pressed in the notification. */
class TripServiceModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("TripService")
    Events("onStop")

    OnCreate { TripService.onStopPressed = { sendEvent("onStop") } }
    OnDestroy { TripService.onStopPressed = null }

    Function("show") { title: String, text: String ->
      val context = appContext.reactContext ?: return@Function false
      try {
        val intent = Intent(context, TripService::class.java).setAction(TripService.ACTION_SHOW).putExtra("title", title).putExtra("text", text)
        ContextCompat.startForegroundService(context, intent)
        true
      } catch (e: Exception) {
        false // Android refused (for example the app is not in front); the trip still runs, only without the screen-off keep-alive
      }
    }

    Function("keepScreenOn") { on: Boolean ->
      val activity = appContext.currentActivity ?: return@Function false
      activity.runOnUiThread {
        if (on) activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) else activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      }
      true
    }

    Function("stop") {
      val context = appContext.reactContext ?: return@Function false
      context.stopService(Intent(context, TripService::class.java))
    }
  }
}
