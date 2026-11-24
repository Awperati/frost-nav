// The speed shown on the sign and used by the voice: the phone's own reading, or (when it gives none) worked out from the last two fixes, and never a jump.
import { distanceM } from './loop';
export interface Fix { lat: number; lon: number; t: number }
/** Faster than this (m/s, 250 km/h) is a GPS glitch, not driving. */
export const MAX_SPEED_MS = 70;
/** The most a car gains in a second (m/s per second); more than that in one fix is a glitch and is ramped, not shown at once. */
export const MAX_ACCEL_MS2 = 10;
/** Metres a second. `reported` is the phone's speed (null or negative when it has none); otherwise the distance between fixes over the time, when the fixes are 0.5 to 10 s apart. */
export function fixSpeed(reported: number | null | undefined, prev: Fix | null, cur: Fix): number {
  if (typeof reported === 'number' && Number.isFinite(reported) && reported >= 0) return reported;
  if (!prev) return 0;
  const s = (cur.t - prev.t) / 1000;
  if (s < 0.5 || s > 10) return 0;
  return distanceM({ lat: prev.lat, lon: prev.lon }, { lat: cur.lat, lon: cur.lon }) / s;
}
/** Keeps the last fix and the last speed. The first reading is taken as it is. After that a glitch (over 250 km/h) keeps the last speed, and so does ONE reading that rises faster than a car can; if the next one says the same, the speed ramps up at that rate. Braking is not limited. */
export class SpeedFilter {
  private prev: Fix | null = null; private last = 0; private pending = 0;
  next(reported: number | null | undefined, cur: Fix): number {
    const first = !this.prev, raw = fixSpeed(reported, this.prev, cur), dt = this.prev ? Math.min(5, Math.max(0.5, (cur.t - this.prev.t) / 1000)) : 1;
    this.prev = cur;
    if (!Number.isFinite(raw) || raw > MAX_SPEED_MS) return this.last;
    if (first) { this.last = raw; return raw; }
    const cap = this.last + MAX_ACCEL_MS2 * dt + 1; // (+1 m/s of GPS noise)
    if (raw <= cap) { this.pending = 0; this.last = raw; return raw; }
    if (++this.pending < 2) return this.last; // one odd reading: not shown
    this.last = cap; return cap;
  }
  reset() { this.prev = null; this.last = 0; this.pending = 0; }
}
