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

export interface Snap { index: number; distFromRouteM: number; alongM: number; lat: number; lon: number }

export function cumulative(shape: [number, number][]): number[] {
  const cum = [0];
  for (let i = 1; i < shape.length; i++) cum.push(cum[i - 1] + flat(shape[i - 1][1], shape[i - 1][0], shape[i][1], shape[i][0]));
  return cum;
}

/** Closest point on the polyline to p. `fromIndex` limits the search so a loop that returns to its start does not jump back. */
export function snap(shape: [number, number][], cum: number[], p: Place, fromIndex = 0): Snap {
  let best: Snap = { index: fromIndex, distFromRouteM: Infinity, alongM: cum[fromIndex] ?? 0, lat: p.lat, lon: p.lon };
  for (let i = Math.max(0, fromIndex); i < shape.length - 1; i++) {
    const [aLon, aLat] = shape[i], [bLon, bLat] = shape[i + 1];
    const kx = Math.cos(rad((aLat + bLat) / 2));
    const ax = 0, ay = 0;
    const bx = rad(bLon - aLon) * kx * R, by = rad(bLat - aLat) * R;
    const px = rad(p.lon - aLon) * kx * R, py = rad(p.lat - aLat) * R;
    const len2 = bx * bx + by * by;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * bx + (py - ay) * by) / len2));
    const d = Math.hypot(px - (ax + t * bx), py - (ay + t * by));
    if (d < best.distFromRouteM) best = { index: i, distFromRouteM: d, alongM: cum[i] + t * Math.sqrt(len2), lat: aLat + (t * by / R) * 180 / Math.PI, lon: aLon + (t * bx / (R * kx)) * 180 / Math.PI };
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
  /** The GPS fix moved onto the route line (use this for the dot and the camera while on route). */
  snapped: Place;
}

/** offRouteSec: how long you must stay away from the route before it counts (GPS jitter and short detours do not reroute). */
export interface TrackerOpts { offRouteM: number; offRouteFixes: number; arriveM: number; offRouteSec?: number; arrival?: ArrivalOpts }
export const TRACKER_DEFAULTS = { drive: { offRouteM: 50, offRouteFixes: 3, arriveM: 30, offRouteSec: 6, arrival: ARRIVAL_DEFAULTS.drive }, walk: { offRouteM: 30, offRouteFixes: 3, arriveM: 15, offRouteSec: 10, arrival: ARRIVAL_DEFAULTS.walk }, run: { offRouteM: 30, offRouteFixes: 3, arriveM: 15, offRouteSec: 10, arrival: ARRIVAL_DEFAULTS.run } } as const;

export class RouteTracker {
  route: Route; cum: number[]; opts: TrackerOpts;
  private index = 0; private offCount = 0; private offSince: number | null = null; private arrival: ArrivalDetector;
  constructor(route: Route, opts: TrackerOpts) {
    this.route = route; this.cum = cumulative(route.shape); this.opts = opts;
    this.arrival = new ArrivalDetector(opts.arrival ?? { arriveM: opts.arriveM, stopNearM: opts.arriveM * 2, finalApproachM: opts.arriveM * 1.3, stopSpeedMs: 1, stopHoldMs: 3000, confirmFixes: 2 });
  }

  get totalM() { return this.cum[this.cum.length - 1] ?? 0; }

  /** nowMs is the time of this GPS fix; when given, being off route must also last offRouteSec. */
  update(p: Place, nowMs?: number, speedMs?: number | null): Progress {
    const s = snap(this.route.shape, this.cum, p, Math.max(0, this.index - 2));
    const remainingM = Math.max(0, this.totalM - s.alongM);
    const next = this.route.maneuvers.find((m) => m.type !== 1 && this.cum[m.shapeStart] > s.alongM + 3) ?? null;
    const distToNextM = next ? this.cum[next.shapeStart] - s.alongM : remainingM;
    const last = this.route.shape[this.route.shape.length - 1];
    const tLat = this.route.target?.lat ?? last[1], tLon = this.route.target?.lon ?? last[0];
    const endDist = flat(p.lat, p.lon, tLat, tLon);

    if (s.distFromRouteM <= this.opts.offRouteM) { this.offCount = 0; this.offSince = null; this.index = s.index; }
    else { this.offCount++; if (this.offSince === null && nowMs !== undefined) this.offSince = nowMs; }
    const longEnough = nowMs === undefined || this.opts.offRouteSec === undefined || (this.offSince !== null && nowMs - this.offSince >= this.opts.offRouteSec * 1000);

    // Arrival (see arrival.ts): close along the route for a couple of fixes, or past the last turn and stopped near the place.
    this.arrival.step({ remainingM, alongM: s.alongM, totalM: this.totalM, endDistM: endDist, speedMs, nowMs });
    const state = this.arrival.arrived ? 'arrived' : this.offCount >= this.opts.offRouteFixes && longEnough ? 'off' : 'on';
    return { state, alongM: s.alongM, remainingM, index: s.index, distFromRouteM: s.distFromRouteM, next, distToNextM, snapped: { lat: s.lat, lon: s.lon } };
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
