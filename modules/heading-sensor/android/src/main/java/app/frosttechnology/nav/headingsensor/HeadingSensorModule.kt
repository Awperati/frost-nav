package app.frosttechnology.nav.headingsensor

import android.content.Context
import android.hardware.GeomagneticField
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.view.Surface
import android.view.WindowManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.hypot

/**
 * The phone's compass from the rotation-vector sensor (accelerometer + gyroscope + magnetometer fused by Android): steady, tilt-compensated and fast.
 * start(): events "onHeading" {mag, trueDeg (-1 until a position is known), accuracy 0..3} at most 25 a second. stop(). setLocation(lat, lon, alt): for the declination.
 * available(): false when the phone has no rotation-vector sensor (the app then falls back to the older compass).
 */
class HeadingSensorModule : Module(), SensorEventListener {
  private var sm: SensorManager? = null
  private var running = false
  private var lastEmit = 0L
  private var lastMag = -999.0
  private var accuracy = SensorManager.SENSOR_STATUS_ACCURACY_MEDIUM
  private var declination: Float? = null
  private var declAt: DoubleArray? = null
  private val r = FloatArray(9)

  override fun definition() = ModuleDefinition {
    Name("HeadingSensor")
    Events("onHeading")

    Function("available") { sensorManager()?.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR) != null }

    Function("start") {
      val m = sensorManager() ?: return@Function false
      val s = m.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR) ?: return@Function false
      if (running) return@Function true
      running = true
      m.registerListener(this@HeadingSensorModule, s, SensorManager.SENSOR_DELAY_GAME)
      true
    }

    Function("stop") {
      if (running) { sensorManager()?.unregisterListener(this@HeadingSensorModule); running = false }
      true
    }

    Function("setLocation") { lat: Double, lon: Double, alt: Double ->
      val at = declAt
      if (at == null || abs(at[0] - lat) > 0.1 || abs(at[1] - lon) > 0.1) { // about 10 km: the declination barely changes
        declination = GeomagneticField(lat.toFloat(), lon.toFloat(), alt.toFloat(), System.currentTimeMillis()).declination
        declAt = doubleArrayOf(lat, lon)
      }
      true
    }

    OnDestroy { if (running) { sensorManager()?.unregisterListener(this@HeadingSensorModule); running = false } }
  }

  private fun sensorManager(): SensorManager? {
    if (sm == null) sm = appContext.reactContext?.getSystemService(Context.SENSOR_SERVICE) as? SensorManager
    return sm
  }

  override fun onAccuracyChanged(sensor: Sensor?, a: Int) { accuracy = a }

  override fun onSensorChanged(event: SensorEvent?) {
    event ?: return
    val now = System.currentTimeMillis()
    if (now - lastEmit < 40) return // 25 a second is plenty for a map
    SensorManager.getRotationMatrixFromVector(r, event.values)
    // directions of the screen's top and of the phone's back, as (east, north, up) in the world
    val rot = (appContext.reactContext?.getSystemService(Context.WINDOW_SERVICE) as? WindowManager)?.defaultDisplay?.rotation ?: Surface.ROTATION_0
    val up = when (rot) { // the screen's "up" in device axes
      Surface.ROTATION_90 -> floatArrayOf(-r[0], -r[3], -r[6])
      Surface.ROTATION_180 -> floatArrayOf(-r[1], -r[4], -r[7])
      Surface.ROTATION_270 -> floatArrayOf(r[0], r[3], r[6])
      else -> floatArrayOf(r[1], r[4], r[7])
    }
    val back = floatArrayOf(-r[2], -r[5], -r[8])
    // held flat the screen's top shows the way you face; held upright the back of the phone does. Use whichever is more level.
    val v = if (hypot(up[0], up[1]) >= hypot(back[0], back[1])) up else back
    if (hypot(v[0], v[1]) < 0.05f) return // pointing straight up or down: no direction
    val mag = (Math.toDegrees(atan2(v[0].toDouble(), v[1].toDouble())) + 360.0) % 360.0
    if (abs(mag - lastMag) < 0.3 && now - lastEmit < 500) return
    lastEmit = now; lastMag = mag
    val d = declination
    sendEvent("onHeading", mapOf("mag" to mag, "trueDeg" to (if (d == null) -1.0 else (mag + d + 360.0) % 360.0), "accuracy" to accuracy))
  }
}
