import { ARRIVAL_DEFAULTS, ArrivalDetector, type ArrivalOpts } from './arrival';
// Where are we on the route? Snap the GPS fix to the line, find the next turn, spot off-route and arrival.
import type { Place } from './intents';
import type { Maneuver, Route } from './valhalla';
import { formatDistance } from './geocode';

/** Metres between where the road route ends and the place that was asked for (0 for a loop). */
export function roadGapM(route: Route): number {
  const last = route.shape[route.shape.length - 1];
  return route.target && last ? flat(last[1], last[0], route.target.lat, route.target.lon) : 0;
}
/** A pin in the bush or the sea gets a route that stops well short: say so. */
export const ROAD_SHORT_NOTE_M = 200;
export const roadEndsNote = (route: Route): string | null => { const g = roadGapM(route); return g > ROAD_SHORT_NOTE_M ? `Road ends ${formatDistance(g)} from the place` : null; };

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
const RESET_M = 100, JUMP_HOLD = 2.5;
const BACK_M = 200, BEHIND_M = 80, NEAR_BACK_M = 30;
export const TRACKER_DEFAULTS = { drive: { offRouteM: 50, offRouteFixes: 3, arriveM: 30, offRouteSec: 6, arrival: ARRIVAL_DEFAULTS.drive }, walk: { offRouteM: 30, offRouteFixes: 3, arriveM: 15, offRouteSec: 10, arrival: ARRIVAL_DEFAULTS.walk, maxSpeedMs: 8 }, run: { offRouteM: 30, offRouteFixes: 3, arriveM: 15, offRouteSec: 10, arrival: ARRIVAL_DEFAULTS.run, maxSpeedMs: 12 } } as const;

/** Heading fast path (see update): faster than 5 m/s, the course more than 35 degrees off the road for 2 s, more than 20 m from it, 25 m or more travelled since it began. */
export const HEAD_OFF_MIN_MS = 5, HEAD_OFF_DEG = 35, HEAD_OFF_MS = 2000, HEAD_OFF_DIST_M = 20, HEAD_OFF_MOVE_M = 25;
export class RouteTracker {
  route: Route; cum: number[]; opts: TrackerOpts;
  private anchor: Place | null = null; private heading: number | null = null; private onMs: number | null = null; private jumpTo: number | null = null; private along = 0; private maxAlong = 0; private offCount = 0; private offSince: number | null = null; private arrival: ArrivalDetector;
  private divSince: number | null = null; private divPos: Place | null = null;
  private suspects: { t: number; p: Place; along: number; dist: number }[] = []; private jumpedOff = false; private dipStreak = 0; private scatterM = 0; private vMax: number | null = null; private shownRemaining = Infinity; private shownT: number | null = null; private shownNext: { m: Maneuver | null; d: number } = { m: null, d: Infinity };
  constructor(route: Route, opts: TrackerOpts) {
    this.route = route; this.cum = cumulative(route.shape); this.opts = opts;
    this.arrival = new ArrivalDetector(opts.arrival ?? { arriveM: opts.arriveM, stopNearM: opts.arriveM * 2, finalApproachM: opts.arriveM * 1.3, stopSpeedMs: 1, stopHoldMs: 3000, confirmFixes: 2 });
  }

  get totalM() { return this.cum[this.cum.length - 1] ?? 0; }

  /** How far along the route you last were while on it. */
  get alongM() { return this.along; }
  /** nowMs is the time of this GPS fix; when given, being off route must also last offRouteSec. courseDeg is the way you are travelling (the fused heading) when it can be trusted: a clear, steady disagreement with the road is a quick off-route call. */
  update(p: Place, nowMs?: number, speedMs?: number | null, courseDeg?: number | null): Progress {
    // look near where you were last (a little behind, a window ahead); only when nothing on the route is close, look along the whole rest of it (after a tunnel)
    // how far you can have got since you were last on the route: after a tunnel or a stretch on a parallel road that is a long way, between two normal fixes it is not
    const dtS = nowMs === undefined || this.onMs === null ? 15 : Math.min(120, Math.max(0.5, (nowMs - this.onMs) / 1000));
    // how fast you can be going: the fastest the phone has reported lately, with room to speed up (a phone that gives no speed: the mode's top speed)
    if (speedMs != null && speedMs >= 0) this.vMax = Math.max(speedMs, (this.vMax ?? 0) * 0.98);
    const topMs = this.opts.maxSpeedMs ?? 45, canMs = this.vMax === null || this.onMs === null ? topMs : Math.min(topMs, this.jumpedOff ? 1.5 * this.vMax + 3 : Math.max(15, 2.5 * this.vMax + 8)); // after a jump (see below) only what you could really have driven

    const windowM = 40 + canMs * dtS;
    if (!this.anchor) this.anchor = p;
    else if (flat(this.anchor.lat, this.anchor.lon, p.lat, p.lon) >= HEADING_STEP_M) {
      this.heading = (Math.atan2(rad(p.lon - this.anchor.lon) * Math.cos(rad(p.lat)), rad(p.lat - this.anchor.lat)) * 180 / Math.PI + 360) % 360; this.anchor = p;
    }
    const expected = this.along + Math.min(speedMs ?? 0, this.opts.maxSpeedMs ?? 45) * dtS;
    let s = snap(this.route.shape, this.cum, p, 0, this.along - NEAR_BACK_M, this.along + windowM, expected, this.heading);
    if (s.distFromRouteM > this.opts.offRouteM && !this.jumpedOff) { // (after a jump the rest of the route is not searched: reflections can land next to another leg of a route that doubles back)
      const wide = snap(this.route.shape, this.cum, p, 0, this.along - BACK_M, Infinity, expected, this.heading);
      if (wide.distFromRouteM <= this.opts.offRouteM && wide.alongM > this.along + windowM) {
        // far ahead along the route (after a tunnel): one fix is not enough, a single jumpy fix near a later part of the route must not move you there
        if (this.jumpTo !== null && Math.abs(wide.alongM - this.jumpTo) < 150) { s = wide; this.jumpTo = null; } else this.jumpTo = wide.alongM;
      } else if (wide.distFromRouteM < s.distFromRouteM) s = wide;
    } else this.jumpTo = null;
    const rawRemainingM = Math.max(0, this.totalM - s.alongM);
    const next = this.route.maneuvers.find((m) => m.type !== 1 && this.cum[m.shapeStart] > s.alongM + 3) ?? this.route.maneuvers.filter((m) => m.type !== 1).pop() ?? null; // (in the last 3 m the arrival is still what comes next)
    const rawToNextM = next ? this.cum[next.shapeStart] - s.alongM : rawRemainingM;
    const after = next ? this.route.maneuvers.find((m) => m.type !== 1 && this.cum[m.shapeStart] > this.cum[next.shapeStart] + 3) ?? null : null;
    const last = this.route.shape[this.route.shape.length - 1];
    const tLat = this.route.target?.lat ?? last[1], tLon = this.route.target?.lon ?? last[0];
    const endDist = flat(p.lat, p.lon, tLat, tLon);
    // when the road itself stops short of the place, the end of the road counts as arriving too: no route can take you nearer
    const roadEndM = roadGapM(this.route) > this.opts.arriveM * 1.5 ? flat(p.lat, p.lon, last[1], last[0]) : undefined;

    // going back along the route (a U-turn where you were told to carry on) is as wrong as leaving it
    // Much further along than the speed lets you be since the last good fix. On its own that is only a hint (a tunnel, a start with a wrong speed); when a fix off the line was already such a jump,
    // a fix beside another leg of a route that runs close to itself, far from where the speed says you are, is more of the same reflections, not a position.
    const tooFar = speedMs != null && this.onMs !== null && s.alongM > this.along + 60 + 1.5 * Math.max(speedMs, 3) * dtS;
    if (tooFar && s.distFromRouteM > this.opts.offRouteM) this.jumpedOff = true;
    const wrongWay = (s.distFromRouteM <= this.opts.offRouteM && s.alongM < this.maxAlong - BEHIND_M) || (this.jumpedOff && speedMs != null && this.onMs !== null && s.distFromRouteM <= this.opts.offRouteM && Math.abs(s.alongM - (this.along + speedMs * dtS)) > 80 + 0.3 * speedMs * dtS);
    if (s.distFromRouteM <= this.opts.offRouteM && !wrongWay) { this.scatterM += 0.15 * (s.distFromRouteM - this.scatterM); this.offCount = 0; this.offSince = null; this.along = s.alongM; if (nowMs !== undefined) this.onMs = nowMs; this.maxAlong = Math.max(this.maxAlong, s.alongM); }
    else { this.offCount++; if (this.offSince === null && nowMs !== undefined) this.offSince = nowMs; }
    // A real wrong turn is told apart from GPS error early: several fixes in a row well off the line, moving away from it, while the way along the route hardly advances.
    // GPS error alone does not do that (it jumps about but does not keep going away), and an urban-canyon offset keeps moving along the road at a steady distance.
    const fastM = this.opts.offRouteM * 0.6;
    // (a fix much further off than you could have driven since the last good one is a jump, not a turn: reflections between tall buildings. It gets longer to come back, and no early call.)
    if (nowMs !== undefined && s.distFromRouteM >= fastM) { if (this.onMs !== null && s.distFromRouteM > 90 + Math.max(speedMs ?? 0, 5) * Math.max(1, (nowMs - this.onMs) / 1000)) this.jumpedOff = true; this.suspects.push({ t: nowMs, p, along: s.alongM, dist: s.distFromRouteM }); this.dipStreak = 0; if (this.suspects.length > 8) this.suspects.shift(); } else if (++this.dipStreak >= 3) { this.suspects = []; this.jumpedOff = false; }
    let fastOff = false;
    // (fixes pulled back near the line by jitter do not end the streak, three in a row do)
    if (this.suspects.length >= 3 && this.suspects[this.suspects.length - 1].t === nowMs) {
      const a = this.suspects[0], b = this.suspects[this.suspects.length - 1], moved = flat(a.p.lat, a.p.lon, b.p.lat, b.p.lon);
      // (the fast call is only made when the GPS has been clean: with a scatter of 20 m a fix 35 m out means nothing, the slower rule handles that)
      // moving away from the line, not jumping (a jump is flagged below), with the way along the route hardly advancing
      fastOff = b.t - a.t >= 2000 && !this.jumpedOff && b.dist >= Math.max(fastM + 5, 3 * this.scatterM + this.opts.offRouteM * 0.3) && b.dist - a.dist >= this.opts.offRouteM * 0.16 && moved >= this.opts.offRouteM * 0.5 && b.along - a.along < 0.35 * moved;
    }
    // Heading fast path: moving, a trustworthy course more than HEAD_OFF_DEG away from the road for HEAD_OFF_MS, over HEAD_OFF_DIST_M from the road and HEAD_OFF_MOVE_M from where it started: off route, without waiting for offRouteM (a shallow missed turn). It needs a course, so a standstill or a phone with none never uses it.
    let headOff = false;
    if (nowMs !== undefined && courseDeg != null && Number.isFinite(courseDeg) && speedMs != null && speedMs > HEAD_OFF_MIN_MS && !this.jumpedOff && s.distFromRouteM > HEAD_OFF_DIST_M && s.index < this.route.shape.length - 1) {
      const [aLon, aLat] = this.route.shape[s.index], [bLon, bLat] = this.route.shape[s.index + 1], road = (Math.atan2(rad(bLon - aLon) * Math.cos(rad((aLat + bLat) / 2)), rad(bLat - aLat)) * 180 / Math.PI + 360) % 360;
      if (Math.abs(angleDiff(courseDeg, road)) > HEAD_OFF_DEG) { if (this.divSince === null) { this.divSince = nowMs; this.divPos = p; } headOff = nowMs - this.divSince >= HEAD_OFF_MS && !!this.divPos && flat(this.divPos.lat, this.divPos.lon, p.lat, p.lon) >= HEAD_OFF_MOVE_M; } else { this.divSince = null; this.divPos = null; }
    } else { this.divSince = null; this.divPos = null; }
    const longEnough = nowMs === undefined || this.opts.offRouteSec === undefined || (this.offSince !== null && nowMs - this.offSince >= this.opts.offRouteSec * (this.jumpedOff ? JUMP_HOLD : 1) * 1000);

    // Arrival (see arrival.ts): close along the route for a couple of fixes, or past the last turn and stopped near the place.
    const pastEndM = s.alongM >= this.totalM - 1 ? flat(p.lat, p.lon, last[1], last[0]) : 0;
    this.arrival.step({ remainingM: rawRemainingM, alongM: s.alongM, totalM: this.totalM, endDistM: endDist, roadEndM, speedMs, nowMs, lenient: !!this.route.target?.street, pastEndM });
    // What the screen shows only counts down, and never faster than you can drive: GPS error moves the snapped point back and forth and sometimes a long way (reflections, a stretch with no signal), the numbers must not.
    // While the fix is off the line (not yet called off route) they stand still. Only a big disagreement (more than RESET_M) takes the raw value, as after a new route.
    const onRoute = s.distFromRouteM <= this.opts.offRouteM && !wrongWay;
    let remainingM = rawRemainingM, distToNextM = rawToNextM;
    if (onRoute) {
      const dt = nowMs === undefined || this.shownT === null ? 15 : Math.max(0.5, (nowMs - this.shownT) / 1000), cap = Math.max(speedMs ?? 0, 3) * 1.5 * dt + 15;
      const down = (shown: number, raw: number) => (raw > shown + RESET_M || !isFinite(shown) ? raw : Math.max(shown - cap, Math.min(shown, raw)));
      remainingM = down(this.shownRemaining, rawRemainingM); this.shownRemaining = remainingM;
      distToNextM = this.shownNext.m === next ? down(this.shownNext.d, rawToNextM) : rawToNextM; this.shownNext = { m: next, d: distToNextM };
      if (nowMs !== undefined) this.shownT = nowMs;
    } else if (isFinite(this.shownRemaining)) { remainingM = this.shownRemaining; if (this.shownNext.m === next) distToNextM = this.shownNext.d; }
    const state = this.arrival.arrived ? 'arrived' : (this.offCount >= this.opts.offRouteFixes && longEnough) || fastOff || headOff ? 'off' : 'on';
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
/** The router refuses a speed-limit question over 1000 km or 16000 points: stay under both. */
export const TRACE_MAX_KM = 900, TRACE_MAX_POINTS = 15000;
/** The route cut into pieces the router will answer; each starts on the last point of the one before (`from` = its index in the route). */
export function tracePieces(shape: [number, number][]): { from: number; shape: [number, number][] }[] {
  const cum = cumulative(shape), out: { from: number; shape: [number, number][] }[] = [];
  let from = 0;
  for (let i = 1; i < shape.length; i++) {
    if (i - from + 1 > TRACE_MAX_POINTS || cum[i] - cum[from] > TRACE_MAX_KM * 1000) {
      if (i - 1 > from) { out.push({ from, shape: shape.slice(from, i) }); from = i - 1; }
    }
  }
  out.push({ from, shape: from === 0 ? shape : shape.slice(from) });
  return out;
}
/** How many points an encoded line holds (each point is two numbers; the last character of a number is below 95). */
export const decodeCount = (encoded: string): number => { let ends = 0; for (let i = 0; i < encoded.length; i++) if (encoded.charCodeAt(i) < 95) ends++; return ends / 2; };

export function buildTraceRequest(shape: [number, number][]) {
  return { encoded_polyline: encodePolyline6(shape), costing: 'auto', shape_match: 'edge_walk', filters: { attributes: ['edge.speed_limit', 'edge.begin_shape_index', 'edge.end_shape_index'], action: 'include' } };
}

/** Over the limit by more than 1 km/h (GPS speed jitter). No limit data means never over. */
export function overLimit(speedKph: number, limitKph: number | null): boolean {
  return limitKph != null && speedKph > limitKph + 1;
}
