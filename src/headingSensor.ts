// The phone's compass from the rotation-vector sensor (modules/heading-sensor): fast, steady, tilt-compensated. Without the native module
// (tests, other platforms, a phone without the sensor) watchCompass gives null and the app uses the older expo-location compass instead.
import { requireOptionalNativeModule } from 'expo';

export interface CompassSample { deg: number; /** 0 unreliable .. 3 high */ accuracy: number }
interface Event { mag: number; trueDeg: number; accuracy: number }
interface Native {
  available(): boolean; start(): boolean; stop(): boolean; setLocation(lat: number, lon: number, alt: number): boolean;
  addListener(name: 'onHeading', cb: (e: Event) => void): { remove(): void };
}
const native = requireOptionalNativeModule<Native>('HeadingSensor');

/** True north when the position is known (trueDeg >= 0), else magnetic north. */
export function compassSample(e: Event): CompassSample {
  const deg = Number.isFinite(e.trueDeg) && e.trueDeg >= 0 ? e.trueDeg : e.mag;
  return { deg, accuracy: Math.max(0, Math.min(3, Number.isFinite(e.accuracy) ? Math.round(e.accuracy) : 0)) };
}

/** Listen to the compass (about 25 a second). Returns the function that stops it, or null when this phone has no such sensor. */
export function watchCompass(cb: (c: CompassSample) => void): (() => void) | null {
  try {
    if (!native || !native.available()) return null;
    const sub = native.addListener('onHeading', (e) => cb(compassSample(e)));
    if (!native.start()) { sub.remove(); return null; }
    return () => { try { sub.remove(); native.stop(); } catch { /* already gone */ } };
  } catch { return null; }
}

/** Where you are, for the difference between magnetic and true north. Cheap; the module only recalculates after about 10 km. */
export function setSensorLocation(lat: number, lon: number, alt: number | null | undefined): void {
  try { native?.setLocation(lat, lon, alt ?? 0); } catch { /* no module */ }
}
