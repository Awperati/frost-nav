// Which way the map and the arrow point. Pure maths (no sensors here), so it is tested.
//
// Two sources: the phone's compass (rotation-vector sensor: tilt-compensated, steady, fast) and the GPS course (true direction of travel, only good when moving).
//  - below SPEED_STILL (about walking pace or slower) the position can not tell which way you face: the last trusted heading is held.
//    A compass change is only taken when it is large AND steady (so a wobbling magnetometer or a hand knock does not turn the map).
//  - between GPS_FROM and GPS_FULL the two are crossfaded; above GPS_FULL the GPS course drives.
//  - an unreliable compass (accuracy 0) or none at all: GPS course when moving, else hold.
import { angleDiff, norm360 } from './camera';

export const SPEED_STILL = 1.0;     // m/s: below this you are standing still as far as direction goes
export const GPS_FROM = 2.5;        // m/s: GPS course starts to count
export const GPS_FULL = 4.0;        // m/s: GPS course alone
export const COMPASS_TAU_MS = 120;  // low-pass time constant of the compass (about 0.3 s to 90 %)
export const GPS_TAU_MS = 150;      // low-pass time constant of the GPS course (a fix comes every 0.5-1 s: most of a turn is taken at the first fix)
export const STEADY_CHANGE_DEG = 20; // at a standstill a compass change must be at least this big ...
export const STEADY_HOLD_MS = 600;   // ... and stay put (within STEADY_BAND_DEG) this long to be believed
export const STEADY_BAND_DEG = 6;
export const SPIKE_DEG = 60;        // a compass sample this far from the filtered value needs a second one that agrees

/** Move `prev` towards `target` with a low-pass of time constant tauMs after dtMs, the short way round (350 -> 10 goes through 0). */
export function lowPass(prev: number, target: number, dtMs: number, tauMs: number): number {
  const a = 1 - Math.exp(-Math.max(0, dtMs) / tauMs);
  return norm360(prev + angleDiff(prev, target) * a);
}
/** Part of the way from a to b (w 0..1), the short way round. */
export function blendAngle(a: number, b: number, w: number): number { return norm360(a + angleDiff(a, b) * w); }
/** How much of the GPS course to use at this speed: 0 up to GPS_FROM, 1 from GPS_FULL, smooth in between. */
export function gpsWeight(speedMs: number): number {
  const x = Math.min(1, Math.max(0, (speedMs - GPS_FROM) / (GPS_FULL - GPS_FROM)));
  return x * x * (3 - 2 * x);
}

export type HeadingSource = 'gps' | 'compass' | 'blend' | 'hold';
export interface HeadingReading { heading: number; source: HeadingSource; still: boolean; /** compass accuracy 0..3 (3 best), null = no compass */ compassAccuracy: number | null }

export class HeadingFuser {
  private out: number | null = null; private outT = 0;
  private held = 0; private hasHeld = false;
  private compassF: number | null = null; private compassT = 0; private compassAcc: number | null = null; private pending: number | null = null;
  private gpsF: number | null = null; private gpsT = -Infinity; private speed = 0; private speedT = -Infinity;
  private cand: { ref: number; since: number } | null = null; private speedF = 0; private speedFT: number | null = null; private offF = 0; private offT: number | null = null; private ref: number | null = null;

  /** A compass sample: degrees clockwise from north (true north if known), accuracy 0 (unreliable) to 3 (high), time in ms. */
  onCompass(deg: number | null, accuracy: number, t: number): void {
    this.compassAcc = deg === null || !Number.isFinite(deg) ? null : accuracy;
    if (deg === null || !Number.isFinite(deg) || accuracy <= 0) { return; }
    const d = norm360(deg);
    if (this.compassF === null) { this.compassF = d; this.compassT = t; return; }
    if (Math.abs(angleDiff(this.compassF, d)) > SPIKE_DEG) { // one wild sample is not a turn: it needs a second that agrees with it
      if (this.pending === null || Math.abs(angleDiff(this.pending, d)) > 25) { this.pending = d; return; }
      this.compassF = d; this.pending = null; this.compassT = t; return;
    }
    this.pending = null;
    this.compassF = lowPass(this.compassF, d, t - this.compassT, accuracy === 1 ? COMPASS_TAU_MS * 2 : COMPASS_TAU_MS); this.compassT = t;
  }
  /** A GPS fix: course in degrees (null / negative = none), speed in m/s, time in ms. */
  onGps(course: number | null | undefined, speedMs: number | null | undefined, t: number): void {
    this.speed = Number.isFinite(speedMs as number) && (speedMs as number) > 0 ? (speedMs as number) : 0; this.speedT = t;
    if (course != null && Number.isFinite(course) && course >= 0 && this.speed >= GPS_FROM) {
      this.gpsF = this.gpsF === null || t - this.gpsT > 4000 ? norm360(course) : lowPass(this.gpsF, norm360(course), t - this.gpsT, GPS_TAU_MS); this.gpsT = t;
    }
  }
  /** The heading to show now. Call at the rate the screen should update; it also moves the output on a little each call. */
  read(t: number): HeadingReading {
    const fresh = t - this.speedT < 5000, speed = fresh ? this.speed : 0;
    // the speed the blend uses is itself smoothed: GPS speed arrives in steps, and a step in the blend would be a jump in the heading
    this.speedF = this.speedFT === null || t < this.speedFT ? speed : this.speedF + (speed - this.speedF) * (1 - Math.exp(-(t - this.speedFT) / 400)); this.speedFT = t;
    const gpsOk = this.gpsF !== null && t - this.gpsT < 4000, w = gpsOk ? gpsWeight(Math.min(speed, this.speedF)) : 0;
    const compassOk = this.compassF !== null && (this.compassAcc ?? 0) > 0;
    const still = speed < SPEED_STILL;
    // The compass faces the way the phone faces, the GPS course the way you travel: they differ when the phone sits crooked in its mount. Learn the difference while driving fast, apply it to the compass.
    if (compassOk && gpsOk && w >= 0.99 && t - this.gpsT < 1500) {
      const obs = norm360(this.gpsF! - this.compassF!); // (a difference far from the one learned means one of the two is wrong right now: not learned)
      if (this.offT === null || t - this.offT > 4000) this.offF = obs; else if (Math.abs(angleDiff(this.offF, obs)) < 45) this.offF = lowPass(this.offF, obs, t - this.offT, 2000);
      this.offT = t;
    }
    const cVal = compassOk ? norm360(this.compassF! + this.offF) : null;
    let compassPart: number | null = null, source: HeadingSource = 'hold';
    if (compassOk) {
      if (!still) { compassPart = cVal; this.cand = null; this.ref = this.compassF; }
      else {
        // standing still: hold, unless the compass has made a large, steady change
        if (!this.hasHeld) { this.held = cVal!; this.hasHeld = true; this.ref = this.compassF; }
        if (this.ref === null) this.ref = this.compassF;
        const change = angleDiff(this.ref!, this.compassF!); // how far the compass has turned since it was last in step with the held heading
        if (Math.abs(change) >= STEADY_CHANGE_DEG) {
          if (this.cand === null || Math.abs(angleDiff(this.cand.ref, this.compassF!)) > STEADY_BAND_DEG) this.cand = { ref: this.compassF!, since: t };
          else if (t - this.cand.since >= STEADY_HOLD_MS) { this.held = norm360(this.held + change); this.ref = this.compassF; this.cand = null; }
        } else this.cand = null;
        compassPart = this.held;
      }
    } else this.cand = null;
    if (compassPart === null && this.hasHeld) compassPart = this.held;
    let target: number | null = null;
    if (w > 0 && this.gpsF !== null) { target = compassPart === null ? this.gpsF : blendAngle(compassPart, this.gpsF, w); source = w >= 1 ? 'gps' : 'blend'; }
    else if (compassPart !== null) { target = compassPart; source = compassOk && !still ? 'compass' : 'hold'; }
    if (target === null) return { heading: this.out ?? 0, source: 'hold', still, compassAccuracy: this.compassAcc };
    if (this.out === null) { this.out = target; }
    else this.out = lowPass(this.out, target, t - this.outT, still ? 150 : 40);
    this.outT = t;
    if (!still && (compassOk || w > 0)) { this.held = this.out; this.hasHeld = true; } // the last trusted heading: what a stop will hold
    return { heading: this.out, source, still, compassAccuracy: this.compassAcc };
  }
}

/** Should the screen be told about this heading now? At most about 10 times a second, and only for a change you can see. */
export function shouldPublish(lastH: number | null, lastT: number, h: number, t: number): boolean {
  if (lastH === null) return true;
  const d = Math.abs(angleDiff(lastH, h));
  return (t - lastT >= 90 && d >= 0.6) || (t - lastT >= 1000 && d > 0);
}

/** A short note when the compass should not be trusted and the GPS course is not doing the steering (stopped or slow); null when all is well. */
export function compassNote(r: HeadingReading): string | null {
  if (r.compassAccuracy === null || r.source === 'gps' || r.source === 'blend') return null;
  if (r.compassAccuracy === 0) return 'Compass unreliable. Wave the phone in a figure 8.';
  if (r.compassAccuracy === 1) return 'Compass low accuracy. Wave the phone in a figure 8.';
  return null;
}
