package app.frosttechnology.nav.tripservice

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat

/**
 * Keeps the app a foreground app while a trip is on, so Android keeps delivering GPS fixes with the screen off.
 * Shows one ongoing notification: the next turn, and a Stop button. It runs only between start and stop calls from the app,
 * and ends with the app (stopWithTask + onTaskRemoved).
 */
class TripService : Service() {
  companion object {
    const val ACTION_SHOW = "app.frosttechnology.nav.tripservice.SHOW"
    const val ACTION_STOP = "app.frosttechnology.nav.tripservice.STOP"
    private const val CHANNEL = "frostnav_trip"
    private const val NOTIFICATION_ID = 4271

    /** Set by the module while the app is alive: tells the app that Stop was pressed in the notification. */
    @Volatile var onStopPressed: (() -> Unit)? = null
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      onStopPressed?.invoke()
      stopForeground(STOP_FOREGROUND_REMOVE)
      stopSelf()
      return START_NOT_STICKY
    }
    val title = intent?.getStringExtra("title") ?: "Frost Nav"
    val text = intent?.getStringExtra("text") ?: "Trip on"
    createChannel()
    val notification = build(title, text)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
    } else {
      startForeground(NOTIFICATION_ID, notification)
    }
    return START_NOT_STICKY // a killed app does not bring a trip service back by itself
  }

  override fun onTaskRemoved(rootIntent: Intent?) {
    stopSelf()
    super.onTaskRemoved(rootIntent)
  }

  private fun createChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = getSystemService(NotificationManager::class.java)
    if (manager.getNotificationChannel(CHANNEL) == null) {
      manager.createNotificationChannel(NotificationChannel(CHANNEL, "Trip in progress", NotificationManager.IMPORTANCE_LOW))
    }
  }

  private fun build(title: String, text: String): Notification {
    val open = packageManager.getLaunchIntentForPackage(packageName)?.apply { flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_NEW_TASK }
    val openPending = open?.let { PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT) }
    val stop = Intent(this, TripService::class.java).setAction(ACTION_STOP)
    val stopPending = PendingIntent.getService(this, 1, stop, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    return NotificationCompat.Builder(this, CHANNEL)
      .setSmallIcon(android.R.drawable.ic_menu_mylocation)
      .setContentTitle(title)
      .setContentText(text)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setCategory(NotificationCompat.CATEGORY_NAVIGATION)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setContentIntent(openPending)
      .addAction(0, "Stop", stopPending)
      .build()
  }
}
