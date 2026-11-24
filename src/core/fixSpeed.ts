// The speed shown on the sign: the phone's own reading, or (when it gives none) worked out from the last two fixes.
import { distanceM } from './loop';
export interface Fix { lat: number; lon: number; t: number }
/** Metres a second. `reported` is the phone's speed (null or negative when it has none); otherwise the distance between fixes over the time, when the fixes are 0.5 to 10 s apart. */
export function fixSpeed(reported: number | null | undefined, prev: Fix | null, cur: Fix): number {
  if (typeof reported === 'number' && Number.isFinite(reported) && reported >= 0) return reported;
  if (!prev) return 0;
  const s = (cur.t - prev.t) / 1000;
  if (s < 0.5 || s > 10) return 0;
  const v = distanceM({ lat: prev.lat, lon: prev.lon }, { lat: cur.lat, lon: cur.lon }) / s;
  return v < 70 ? v : 0; // over 250 km/h is a GPS jump, not driving
}
