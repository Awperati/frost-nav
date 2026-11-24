import { ARRIVAL_DEFAULTS, ArrivalDetector, type ArrivalOpts } from './arrival';
// Where are we on the route? Snap the GPS fix to the line, find the next turn, spot off-route and arrival.
import type { Place } from './intents';
import type { Maneuver, Route } from './valhalla';

const R = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;

/** Flat-earth distance in metres: fine over the few hundred metres between neighbouring route points. */
function flat(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const x = rad(bLon - aLon) * Math.cos(rad((aLat + bLat) / 2));
  const y = rad(bLat - aLat);
  return Math.hypot(x, y) * R;
}

/** Smallest angle between two compass bearings, 0 to 180. */
const angleDiff = (a: number, b: number) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
/** A road driven twice (out and back) looks the same to a position; the way you are heading tells the legs apart. */
const HEADING_PENALTY_M = 12, HEADING_STEP_M = 20;
export interface Snap { index: number; distFromRouteM: number; alongM: number; lat: number; lon: number }

export function cumulative(shape: [number, number][]): number[] {
  const cum = [0];
  for (let i = 1; i < shape.length; i++) cum.push(cum[i - 1] + flat(shape[i - 1][1], shape[i - 1][0], shape[i][1], shape[i][0]));
  return cum;
}

/**
 * Closest point on the polyline to p. `fromIndex` and the along-route limits (metres from the start) keep the search to the part of the route
 * where you can be, so a loop that returns to its start, or a road that runs close to itself, does not pull you to the wrong place.
 */
export function snap(shape: [number, number][], cum: number[], p: Place, fromIndex = 0, loAlongM = -Infinity, hiAlongM = Infinity, expectedAlongM?: number, headingDeg?: number | null): Snap {
  let best: Snap = { index: fromIndex, distFromRouteM: Infinity, alongM: cum[fromIndex] ?? 0, lat: p.lat, lon: p.lon };
  let bestCost = Infinity;
  for (let i = Math.max(0, fromIndex); i < shape.length - 1; i++) {
    if (cum[i] > hiAlongM) break;
    if (cum[i + 1] < loAlongM) continue;
    const [aLon, aLat] = shape[i], [bLon, bLat] = shape[i + 1];
    const kx = Math.cos(rad((aLat + bLat) / 2));
    const ax = 0, ay = 0;
    const bx = rad(bLon - aLon) * kx * R, by = rad(bLat - aLat) * R;
    const px = rad(p.lon - aLon) * kx * R, py = rad(p.lat - aLat) * R;
    const len2 = bx * bx + by * by;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * bx + (py - ay) * by) / len2));
    const d = Math.hypot(px - (ax + t * bx), py - (ay + t * by));
    // where a road is driven twice (out and back) both legs are equally close: the one nearest where you should be by now wins
    const alongHere = cum[i] + t * Math.sqrt(len2), cost = d + (expectedAlongM === undefined ? 0 : 0.03 * Math.abs(alongHere - expectedAlongM)) + (headingDeg == null || len2 < 1 ? 0 : angleDiff(headingDeg, Math.atan2(bx, by) * 180 / Math.PI) > 110 ? HEADING_PENALTY_M : 0);
    if (cost < bestCost) { bestCost = cost; best = { index: i, distFromRouteM: d, alongM: cum[i] + t * Math.sqrt(len2), lat: aLat + (t * by / R) * 180 / Math.PI, lon: aLon + (t * bx / (R * kx)) * 180 / Math.PI }; }
  }
  return best;
}

export interface SpeedLimit { fromIndex: number; toIndex: number; kph: number }
export function limitAt(limits: SpeedLimit[], index: number): number | null {
  const l = limits.find((x) => index >= x.fromIndex && index < x.toIndex);
  return l ? l.kph : null;
}

export interface Progress {
  state: 'on' | 'off' | 'arrived';
  alongM: number;
  remainingM: number;
  index: number;
  distFromRouteM: number;
  next: Maneuver | null;
  distToNextM: number;
  /** The turn after next and how far it is from next: for calling two close turns as one. */
  then: { m: Maneuver; gapM: number } | null;
  /** The GPS fix moved onto the route line (use this for the dot and the camera while on route). */
  snapped: Place;
}

/** offRouteSec: how long you must stay away from the route before it counts (GPS jitter and short detours do not reroute). */
export interface TrackerOpts { offRouteM: number; offRouteFixes: number; arriveM: number; offRouteSec?: number; arrival?: ArrivalOpts; /** fastest you can move, m/s: a fix this far ahead along the route is believed at once, further needs two fixes in a row (default 45) */ maxSpeedMs?: number }
/** You can be this far back along the route (GPS noise, a short stop) and still be on it; further back than BEHIND_M counts as going the wrong way. */
const BACK_M = 200, BEHIND_M = 80, NEAR_BACK_M = 30;
export const TRACKER_DEFAULTS = { drive: { offRouteM: 50, offRouteFixes: 3, arriveM: 30, offRouteSec: 6, arrival: ARRIVAL_DEFAULTS.drive }, walk: { offRouteM: 30, offRouteFixes: 3, arriveM: 15, offRouteSec: 10, arrival: ARRIVAL_DEFAULTS.walk, maxSpeedMs: 8 }, run: { offRouteM: 30, offRouteFixes: 3, arriveM: 15, offRouteSec: 10, arrival: ARRIVAL_DEFAULTS.run, maxSpeedMs: 12 } } as const;

export class RouteTracker {
  route: Route; cum: number[]; opts: TrackerOpts;
  private anchor: Place | null = null; private heading: number | null = null; private onMs: number | null = null; private jumpTo: number | null = null; private along = 0; private maxAlong = 0; private offCount = 0; private offSince: number | null = null; private arrival: ArrivalDetector;
  constructor(route: Route, opts: TrackerOpts) {
    this.route = route; this.cum = cumulative(route.shape); this.opts = opts;
    this.arrival = new ArrivalDetector(opts.arrival ?? { arriveM: opts.arriveM, stopNearM: opts.arriveM * 2, finalApproachM: opts.arriveM * 1.3, stopSpeedMs: 1, stopHoldMs: 3000, confirmFixes: 2 });
  }

  get totalM() { return this.cum[this.cum.length - 1] ?? 0; }

  /** nowMs is the time of this GPS fix; when given, being off route must also last offRouteSec. */
  update(p: Place, nowMs?: number, speedMs?: number | null): Progress {
    // look near where you were last (a little behind, a window ahead); only when nothing on the route is close, look along the whole rest of it (after a tunnel)
    // how far you can have got since you were last on the route: after a tunnel or a stretch on a parallel road that is a long way, between two normal fixes it is not
    const dtS = nowMs === undefined || this.onMs === null ? 15 : Math.min(120, Math.max(0.5, (nowMs - this.onMs) / 1000));
    const windowM = 40 + (this.opts.maxSpeedMs ?? 45) * dtS;
    if (!this.anchor) this.anchor = p;
    else if (flat(this.anchor.lat, this.anchor.lon, p.lat, p.lon) >= HEADING_STEP_M) {
      this.heading = (Math.atan2(rad(p.lon - this.anchor.lon) * Math.cos(rad(p.lat)), rad(p.lat - this.anchor.lat)) * 180 / Math.PI + 360) % 360; this.anchor = p;
    }
    const expected = this.along + Math.min(speedMs ?? 0, this.opts.maxSpeedMs ?? 45) * dtS;
    let s = snap(this.route.shape, this.cum, p, 0, this.along - NEAR_BACK_M, this.along + windowM, expected, this.heading);
    if (s.distFromRouteM > this.opts.offRouteM) {
      const wide = snap(this.route.shape, this.cum, p, 0, this.along - BACK_M, Infinity, expected, this.heading);
      if (wide.distFromRouteM <= this.opts.offRouteM && wide.alongM > this.along + windowM) {
        // far ahead along the route (after a tunnel): one fix is not enough, a single jumpy fix near a later part of the route must not move you there
        if (this.jumpTo !== null && Math.abs(wide.alongM - this.jumpTo) < 150) { s = wide; this.jumpTo = null; } else this.jumpTo = wide.alongM;
      } else if (wide.distFromRouteM < s.distFromRouteM) s = wide;
    } else this.jumpTo = null;
    const remainingM = Math.max(0, this.totalM - s.alongM);
    const next = this.route.maneuvers.find((m) => m.type !== 1 && this.cum[m.shapeStart] > s.alongM + 3) ?? null;
    const distToNextM = next ? this.cum[next.shapeStart] - s.alongM : remainingM;
    const after = next ? this.route.maneuvers.find((m) => m.type !== 1 && this.cum[m.shapeStart] > this.cum[next.shapeStart] + 3) ?? null : null;
    const last = this.route.shape[this.route.shape.length - 1];
    const tLat = this.route.target?.lat ?? last[1], tLon = this.route.target?.lon ?? last[0];
    const endDist = flat(p.lat, p.lon, tLat, tLon);

    // going back along the route (a U-turn where you were told to carry on) is as wrong as leaving it
    const wrongWay = s.distFromRouteM <= this.opts.offRouteM && s.alongM < this.maxAlong - BEHIND_M;
    if (s.distFromRouteM <= this.opts.offRouteM && !wrongWay) { this.offCount = 0; this.offSince = null; this.along = s.alongM; if (nowMs !== undefined) this.onMs = nowMs; this.maxAlong = Math.max(this.maxAlong, s.alongM); }
    else { this.offCount++; if (this.offSince === null && nowMs !== undefined) this.offSince = nowMs; }
    const longEnough = nowMs === undefined || this.opts.offRouteSec === undefined || (this.offSince !== null && nowMs - this.offSince >= this.opts.offRouteSec * 1000);

    // Arrival (see arrival.ts): close along the route for a couple of fixes, or past the last turn and stopped near the place.
    this.arrival.step({ remainingM, alongM: s.alongM, totalM: this.totalM, endDistM: endDist, speedMs, nowMs });
    const state = this.arrival.arrived ? 'arrived' : this.offCount >= this.opts.offRouteFixes && longEnough ? 'off' : 'on';
    return { state, alongM: s.alongM, remainingM, index: s.index, distFromRouteM: s.distFromRouteM, next, distToNextM, then: next && after ? { m: after, gapM: this.cum[after.shapeStart] - this.cum[next.shapeStart] } : null, snapped: { lat: s.lat, lon: s.lon } };
  }
}

/** Google polyline encoding with 6 decimals, the format Valhalla's trace_attributes takes. */
export function encodePolyline6(shape: [number, number][]): string {
  let out = '', pLat = 0, pLon = 0;
  const enc = (v: number) => {
    let n = v < 0 ? ~(v << 1) : v << 1, s = '';
    while (n >= 0x20) { s += String.fromCharCode((0x20 | (n & 0x1f)) + 63); n >>= 5; }
    return s + String.fromCharCode(n + 63);
  };
  for (const [lon, lat] of shape) {
    const la = Math.round(lat * 1e6), lo = Math.round(lon * 1e6);
    out += enc(la - pLat) + enc(lo - pLon); pLat = la; pLon = lo;
  }
  return out;
}

/** Valhalla trace_attributes answer -> speed limit stretches along our shape. */
export function mapSpeedLimits(resp: any): SpeedLimit[] {
  const edges: any[] = resp?.edges ?? [];
  return edges
    .filter((e) => typeof e.speed_limit === 'number' && e.speed_limit > 0 && e.speed_limit < 255)
    .map((e) => ({ fromIndex: e.begin_shape_index, toIndex: e.end_shape_index, kph: e.speed_limit }));
}
export function buildTraceRequest(shape: [number, number][]) {
  return { encoded_polyline: encodePolyline6(shape), costing: 'auto', shape_match: 'edge_walk', filters: { attributes: ['edge.speed_limit', 'edge.begin_shape_index', 'edge.end_shape_index'], action: 'include' } };
}

/** Over the limit by more than 1 km/h (GPS speed jitter). No limit data means never over. */
export function overLimit(speedKph: number, limitKph: number | null): boolean {
  return limitKph != null && speedKph > limitKph + 1;
}
