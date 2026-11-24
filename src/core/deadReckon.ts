// While the GPS says nothing (a tunnel, a bad patch) the arrow keeps moving along the route at the last good speed, then eases back to the real position and never goes backwards.
// It is only the picture: progress, off-route and arrival still use real fixes only.
export const DR_AFTER_MS = 2000;   // the arrow holds this long after the last fix before it starts to move (fixes come every second)
export const DR_MAX_MS = 20000;    // after this long with no fix it stops (the speed may have changed, and it could be anywhere)
export const DR_CATCH_UP = 1.5;    // the arrow eases back to a late fix at up to this times your speed (at least 3 m/s)
export const DR_HOLD_MS = 5000;    // if the arrow ran ahead of where the fix says you are, it waits this long for you to catch up, then gives in
export const DR_LIMIT_ROOM = 1.1;  // you may be a little over the limit

/** The point `s` metres along a route (shape is [lon, lat] pairs, cum the running length). */
export function pointAlong(shape: [number, number][], cum: number[], s: number): { lat: number; lon: number } {
  if (shape.length === 0) return { lat: 0, lon: 0 };
  if (shape.length === 1 || s <= 0) return { lat: shape[0][1], lon: shape[0][0] };
  let i = 1; while (i < cum.length - 1 && cum[i] < s) i++;
  const f = Math.max(0, Math.min(1, (s - cum[i - 1]) / Math.max(1e-9, cum[i] - cum[i - 1])));
  return { lat: shape[i - 1][1] + (shape[i][1] - shape[i - 1][1]) * f, lon: shape[i - 1][0] + (shape[i][0] - shape[i - 1][0]) * f };
}

export class DeadReckoner {
  private lastT: number | null = null; private lastAlong = 0; private v = 0; private capMs: number | null = null;
  private shown: number | null = null; private tickT = 0; private recoverSince: number | null = null;
  constructor(private totalM: number) {}

  /** A real fix on the route: how far along you are, your speed (m/s), the speed limit (km/h) if known. */
  fix(alongM: number, speedMs: number | null | undefined, nowMs: number, limitKph?: number | null): void {
    this.lastT = nowMs; this.lastAlong = alongM; this.v = speedMs != null && speedMs >= 1 ? speedMs : 0;
    this.capMs = limitKph != null && limitKph > 0 ? (limitKph / 3.6) * DR_LIMIT_ROOM : null;
  }
  /** Back to nothing (a new route, the trip ended). */
  reset(totalM?: number): void { this.lastT = null; this.shown = null; this.recoverSince = null; this.v = 0; if (totalM !== undefined) this.totalM = totalM; }

  /** Where to draw the arrow now, metres along the route, or null to use the real fix as it is. Call about twice a second. */
  tick(nowMs: number): number | null {
    if (this.lastT === null) return null;
    const dtS = Math.max(0, (nowMs - this.tickT) / 1000); this.tickT = nowMs;
    const gap = nowMs - this.lastT, v = this.capMs !== null ? Math.min(this.v, this.capMs) : this.v;
    if (gap > DR_AFTER_MS) { // no fix: carry on at the last speed (not past the end)
      this.recoverSince = null;
      const predicted = Math.min(Math.max(0, this.totalM - 5), this.lastAlong + v * (Math.min(gap, DR_MAX_MS) - DR_AFTER_MS) / 1000);
      this.shown = Math.max(this.shown ?? predicted, predicted);
      return this.shown;
    }
    if (this.shown === null) return null; // fixes are coming and there was no gap: draw the fix itself
    // fixes are back: ease to the real position, never backwards
    if (this.recoverSince === null) this.recoverSince = nowMs;
    const target = this.lastAlong, rate = Math.max(this.v, 3) * DR_CATCH_UP;
    if (target >= this.shown) this.shown = Math.min(target, this.shown + rate * dtS);
    if (Math.abs(target - this.shown) < 3 || nowMs - this.recoverSince > DR_HOLD_MS) { this.shown = null; this.recoverSince = null; return null; }
    return this.shown;
  }
}
