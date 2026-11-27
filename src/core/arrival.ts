// When have you arrived? Pure and testable. Fed once per GPS fix by RouteTracker.
export interface ArrivalOpts {
  /** metres: you are this close to the end of the route (along the snapped route) */
  arriveM: number;
  /** metres: you stopped this close to the destination (straight line) after passing the final approach */
  stopNearM: number;
  /** metres of route still ahead that still counts as "passed the last turn" */
  finalApproachM: number;
  /** below this speed (m/s) you count as stopped */
  stopSpeedMs: number;
  /** how long you must be stopped (ms) */
  stopHoldMs: number;
  /** how many fixes in a row must agree for the plain "close enough" rule (GPS jitter) */
  confirmFixes: number;
}
export const ARRIVAL_DEFAULTS: Record<'drive' | 'walk' | 'run', ArrivalOpts> = {
  drive: { arriveM: 30, stopNearM: 60, finalApproachM: 40, stopSpeedMs: 1, stopHoldMs: 3000, confirmFixes: 2 },
  walk: { arriveM: 15, stopNearM: 30, finalApproachM: 20, stopSpeedMs: 0.5, stopHoldMs: 3000, confirmFixes: 2 },
  run: { arriveM: 15, stopNearM: 30, finalApproachM: 20, stopSpeedMs: 0.5, stopHoldMs: 3000, confirmFixes: 2 },
};

export interface ArrivalInput {
  /** metres of route left, measured along the snapped route */
  remainingM: number;
  /** metres along the route so far, and its total length */
  alongM: number; totalM: number;
  /** straight-line metres to the place you asked for */
  endDistM: number;
  /** set only when the road stops well short of that place: straight-line metres to where the road ends */
  roadEndM?: number;
  /** m/s, if known */
  speedMs?: number | null;
  /** time of this fix in ms, if known */
  nowMs?: number;
  /** a numbered address: its point is only good to a lot or two, so arriving is called later (see ArrivalDetector) */
  lenient?: boolean;
  /** metres you are beyond the end of the route (0 while on it) */
  pastEndM?: number;
}
/** Lenient arrival: close means this fraction of arriveM along the route (not 30 m short of the end), and having driven this far past the end counts as arriving too (stopped is not needed). */
export const LENIENT_CLOSE = 0.4, LENIENT_PAST_M = 35, LENIENT_NEAR_M = 150;

export class ArrivalDetector {
  private close = 0; private stoppedSince: number | null = null; private done = false; private lastPast = 0;
  constructor(private o: ArrivalOpts) {}
  get arrived() { return this.done; }

  /** true once, when you have arrived; it stays true (and never "re-arrives") afterwards. */
  step(i: ArrivalInput): boolean {
    if (this.done) return true;
    const farEnough = i.totalM <= 0 || i.alongM >= i.totalM * 0.5; // a loop that ends where it began must not arrive at the start

    // 1. Close enough: the route is nearly done (arriveM along the route) and the place is near, or you are within arriveM of the place
    //    on the last part of the route. Needs several fixes in a row so one jumpy fix cannot do it.
    const aM = i.lenient ? this.o.arriveM * LENIENT_CLOSE : this.o.arriveM;
    const byRoute = i.remainingM <= aM && i.endDistM <= this.o.arriveM * 2;
    const byDistance = i.endDistM <= aM && i.remainingM <= Math.max(this.o.arriveM * 5, 150);
    // the road stops short of the place: being at its very end is as near as the route can take you
    const atRoadEnd = i.roadEndM !== undefined && i.remainingM <= this.o.arriveM * LENIENT_CLOSE && i.roadEndM <= this.o.arriveM;
    this.close = farEnough && (byRoute || byDistance || atRoadEnd) ? this.close + 1 : 0;
    if (this.close >= this.o.confirmFixes) return (this.done = true);

    // 1b. A numbered address: you drove on past the end of the route, still near the place and still going away from the end: the house was not where the point said, nothing more to guide.
    const past = i.pastEndM ?? 0;
    const awayFromEnd = past > this.lastPast; this.lastPast = past;
    if (i.lenient && farEnough && past >= LENIENT_PAST_M && awayFromEnd && i.endDistM <= LENIENT_NEAR_M) return (this.done = true);

    // 2. Passed the last turn and stopped near the place (parked just past it, or on the other side of the street).
    const passed = i.remainingM <= this.o.finalApproachM && Math.min(i.endDistM, i.roadEndM ?? Infinity) <= this.o.stopNearM;
    const stopped = i.speedMs != null && i.speedMs < this.o.stopSpeedMs;
    if (farEnough && passed && stopped && i.nowMs !== undefined) {
      this.stoppedSince ??= i.nowMs;
      if (i.nowMs - this.stoppedSince >= this.o.stopHoldMs) return (this.done = true);
    } else this.stoppedSince = null;
    return false;
  }
}

/** "less than a minute", "12 min", "1 h 05 min". */
export function formatTrip(seconds: number): string {
  const m = Math.round(seconds / 60);
  if (seconds < 60) return 'less than a minute';
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}

/** The arrival card stays until you tap Done or drive off: this far (metres) from where you arrived counts as driving off. */
export const CARD_MOVE_OFF_M = 150;
export function movedOff(from: { lat: number; lon: number }, to: { lat: number; lon: number }, m = CARD_MOVE_OFF_M): boolean {
  const k = Math.cos(from.lat * Math.PI / 180), dy = (to.lat - from.lat) * 111320, dx = (to.lon - from.lon) * 111320 * k;
  return Math.hypot(dx, dy) >= m;
}
