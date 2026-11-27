// A running loop of a chosen length: waypoints on a rough circle through the start, for the router to join up.
import type { Place } from './intents';
import type { Route } from './valhalla';
import { PlainError, RateLimitedError, TimeoutError } from './failure';
const R = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

export function distanceM(a: Place, b: Place): number {
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
export function destination(a: Place, bearingDeg: number, meters: number): Place {
  const d = meters / R, br = rad(bearingDeg), la = rad(a.lat), lo = rad(a.lon);
  const lat = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(br));
  const lon = lo + Math.atan2(Math.sin(br) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(lat));
  return { lat: deg(lat), lon: ((deg(lon) + 540) % 360) - 180 };
}
/**
 * Waypoints start -> p1..pN -> start. Real road loops run longer than a circle, so `scale` (default 0.7)
 * shrinks the circle; callers measure the routed length and call again with a corrected scale.
 */
export function loopWaypoints(start: Place, targetM: number, headingDeg = 0, points = 4, scale = 0.7): Place[] {
  if (!(targetM > 0)) throw new Error('loop distance must be positive');
  const radius = (targetM * scale) / (2 * Math.PI);
  const pts: Place[] = [start];
  const centre = destination(start, headingDeg, radius);
  for (let i = 1; i <= points; i++) {
    const bearing = headingDeg + 180 + (360 / (points + 1)) * i;
    pts.push(destination(centre, bearing, radius));
  }
  pts.push(start);
  return pts;
}
/** Past this far ahead the way back onto a loop starts; points then follow about every LOOP_VIA_M of what is left. */
const LOOP_SKIP_M = 120, LOOP_VIA_M = 300, LOOP_HOME_M = 250;
/** Off a loop: where to route through. Points of the loop still ahead of `alongM`, then its end (where it began). Asking for the end alone is the short cut home. */
export function loopRejoin(shape: [number, number][], cum: number[], alongM: number): Place[] {
  const pt = (c: [number, number]): Place => ({ lat: c[1], lon: c[0] }), end = pt(shape[shape.length - 1]);
  const from = alongM + LOOP_SKIP_M, left = cum[cum.length - 1] - from;
  if (!(left > LOOP_HOME_M)) return [end];
  const n = Math.min(16, Math.max(3, Math.round(left / LOOP_VIA_M))) // (tried on the real router: 300 m keeps 92 to 100% of what was left, 800 m as little as 31%);
  const via = Array.from({ length: n }, (_, k) => { const want = from + (left * k) / n; return pt(shape[cum.findIndex((m) => m >= want)]); });
  return [...via, end];
}
/** New scale after a measured route: moves the circle so the next try lands near the target. */
export function correctScale(scale: number, targetM: number, routedM: number): number {
  if (!(routedM > 0)) return scale;
  return Math.min(1.5, Math.max(0.2, scale * (targetM / routedM)));
}

/** How good a routed loop is: length error (fraction of the target), share of it walked twice, and U-turns. */
export interface LoopQuality { err: number; retrace: number; uturns: number }
export function loopQuality(r: Route, targetM: number): LoopQuality {
  const key = (p: [number, number]) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`;
  const seen = new Set<string>();
  let dup = 0, tot = 0;
  for (let i = 1; i < r.shape.length; i++) {
    const a = r.shape[i - 1], b = r.shape[i];
    const d = distanceM({ lat: a[1], lon: a[0] }, { lat: b[1], lon: b[0] });
    tot += d;
    const ka = key(a), kb = key(b), k = ka < kb ? ka + '|' + kb : kb + '|' + ka;
    if (seen.has(k)) dup += d; else seen.add(k);
  }
  return { err: (r.distanceM - targetM) / targetM, retrace: tot ? dup / tot : 0, uturns: r.maneuvers.filter((m) => m.type === 12 || m.type === 13).length };
}
/** The loop we are happy with: within 10% of the length, at most 15% retraced, no U-turn. */
export const loopGood = (q: LoopQuality) => Math.abs(q.err) <= 0.1 && q.retrace <= 0.15 && q.uturns === 0;
/** Lower is better; a miss on length or retracing outweighs any number of U-turns. */
export const loopCost = (q: LoopQuality) =>
  (Math.abs(q.err) > 0.1 ? 12 + Math.abs(q.err) * 20 : Math.abs(q.err) * 2) + (q.retrace > 0.15 ? 12 + q.retrace * 10 : q.retrace * 2) + q.uturns * 3;

/** Direction offsets (degrees from the asked heading) and number of waypoints tried, in order. */
export const LOOP_TRIES: [number, number][] = [[0, 4], [30, 4], [-30, 4], [0, 3], [0, 5], [60, 4], [-60, 4], [90, 4], [-90, 4], [120, 4], [-120, 4], [180, 4]];
/** At most this many server calls per loop (route and contour calls; the server allows bursts of 20). */
export const LOOP_BUDGET = 20;
/** With a contour service: this many circle tries first, the rest of the budget goes to road-network loops. */
/** A slow connection ends the search after this long with the best loop so far (each call has its own limit too). */
export const LOOP_MAX_MS = 45000;
export const CIRCLE_TRIES = 10;
/** The last calls of the budget are kept for repairing a U-turn. */
const REPAIR_CALLS = 4;
const ISO_OFFSETS = [0, 25, -25, 50, -50, 90, -90, 150];

export function bearingDeg(a: Place, b: Place): number {
  const y = Math.sin(rad(b.lon - a.lon)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lon - a.lon));
  return (deg(Math.atan2(y, x)) + 360) % 360;
}
const angDiff = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
/** A point of a "this far along the roads" contour in the given direction, at the middle distance of that direction (not a spike along a highway). */
export function pickOnContour(start: Place, contour: Place[], bearing: number): Place | null {
  if (!contour.length) return null;
  const win = contour.filter((p) => angDiff(bearingDeg(start, p), bearing) <= 25 && distanceM(start, p) > 30);
  if (win.length < 3) {
    let best: Place | null = null, bs = Infinity;
    for (const p of contour) { const d = angDiff(bearingDeg(start, p), bearing); if (d < bs) { bs = d; best = p; } }
    return best;
  }
  const ds = win.map((p) => distanceM(start, p)).sort((x, y) => x - y);
  const mid = ds[Math.floor(ds.length / 2)];
  let best: Place | null = null, bs = Infinity;
  for (const p of win) { const sc = Math.abs(distanceM(start, p) - mid) + 5 * angDiff(bearingDeg(start, p), bearing); if (sc < bs) { bs = sc; best = p; } }
  return best;
}

/** Where the first U-turn happens, as a shape index. */
function firstUTurnIndex(r: Route): number {
  const m = r.maneuvers.find((x) => x.type === 12 || x.type === 13);
  return m && r.shape[m.shapeStart] ? m.shapeStart : -1;
}

/**
 * Finds a loop of about targetM metres and keeps the best one. Three kinds of tries, in order, each stopping at the first good loop:
 * 1. circles of waypoints around the start (different directions and point counts),
 * 2. if a contour service is given: waypoints on the "targetM / 3.5 along the roads" contour, which are always on real roads and reachable,
 * 3. if the best still has a U-turn next to a waypoint: move that waypoint along the route, away from the turn.
 * A server limit or network error ends the search with the best loop so far (or throws if there is none). A missing contour service is skipped.
 */
export async function searchLoop(
  start: Place, targetM: number, headingDeg: number,
  route: (points: Place[]) => Promise<Route>,
  contour?: (start: Place, km: number) => Promise<Place[]>,
  budget = LOOP_BUDGET,
  maxMs = LOOP_MAX_MS,
  now: () => number = Date.now,
): Promise<Route> {
  const t0 = now();
  const timedOut = () => now() - t0 > maxMs;
  type Cand = { cost: number; q: LoopQuality; r: Route; pts: Place[] };
  let best: Cand | null = null;
  let calls = 0, stop = false, haveContour = !!contour;
  /** One route try; null when this shape has no route (or the search must stop). */
  const tryRoute = async (pts: Place[]): Promise<Cand | null> => {
    calls++;
    let r: Route;
    try { r = await route(pts); }
    catch (e) {
      if (e instanceof PlainError) return null;
      if (best) { stop = true; return null; }
      throw e;
    }
    const q = loopQuality(r, targetM), c: Cand = { cost: loopCost(q), q, r, pts };
    if (!best || c.cost < best.cost) best = c;
    return c;
  };
  const searchBudget = Math.max(1, budget - Math.min(REPAIR_CALLS, Math.floor(budget / 3)));
  const done = () => stop || timedOut() || calls >= searchBudget || (best !== null && loopGood(best.q));

  // 1. circles
  let nearest: { err: number; scale: number; m: number } | null = null;
  let scale = 0.7;
  let next = 0; // the next entry of LOOP_TRIES
  const circles = async (upTo: number) => {
    while (next < LOOP_TRIES.length && !done() && calls < upTo) {
      const [off, n] = LOOP_TRIES[next++];
      const c = await tryRoute(loopWaypoints(start, targetM, headingDeg + off, n, scale));
      if (!c) continue;
      if (!nearest || Math.abs(c.q.err) < Math.abs(nearest.err)) nearest = { err: c.q.err, scale, m: c.r.distanceM };
      // the road network is much longer or shorter than the circle: resize it (only when far off, resizing a near miss made things worse)
      scale = Math.abs(nearest.err) > 0.2 ? correctScale(nearest.scale, targetM, nearest.m) : nearest.scale;
    }
  };
  await circles(contour ? CIRCLE_TRIES : searchBudget);

  // 2. loops through points on the road network
  if (contour && !done()) {
    let km = targetM / 1000 / 3.5;
    let under: { km: number; m: number } | null = null, over: { km: number; m: number } | null = null;
    for (let it = 0; it < 7 && !done() && haveContour; it++) {
      let pts: Place[] = [];
      calls++;
      try { pts = await contour(start, km); }
      catch (e) {
        if (e instanceof RateLimitedError) stop = true;
        else haveContour = false; // service missing or refusing: carry on without it
        break;
      }
      if (pts.length < 8) { km *= 1.3; continue; }
      let first: number | null = null;
      for (const off of ISO_OFFSETS) {
        if (done()) break;
        const a = pickOnContour(start, pts, headingDeg + off - 60), b = pickOnContour(start, pts, headingDeg + off + 60);
        if (!a || !b || distanceM(a, b) < 50) continue;
        const c = await tryRoute([start, a, b, start]);
        if (!c) continue;
        if (first === null) first = c.r.distanceM;
        if (Math.abs(c.q.err) > 0.1 || (off !== 0 && off !== 25 && off !== -25)) break; // wrong size: resize; otherwise a couple of turns at this size
      }
      if (first === null) { km *= 0.8; continue; }
      if (first < targetM) { if (!under || first > under.m) under = { km, m: first }; } else if (!over || first < over.m) over = { km, m: first };
      km = under && over && over.km > under.km ? under.km + (over.km - under.km) * (targetM - under.m) / (over.m - under.m) : km * Math.min(1.6, Math.max(0.6, targetM / first));
    }
  }

  if (!haveContour) await circles(searchBudget); // no contour service: the rest of the budget goes to circles

  // 3. a waypoint right at a U-turn: move it along the route, away from the turn
  for (let round = 0; round < 2 && !stop && !timedOut() && best && (best as Cand).q.uturns > 0 && calls < budget; round++) {
    const cur = best as Cand;
    const iAt = firstUTurnIndex(cur.r);
    if (iAt < 0) break;
    const at = { lat: cur.r.shape[iAt][1], lon: cur.r.shape[iAt][0] };
    let wi = -1, wd = Infinity;
    cur.pts.forEach((p, i) => { if (i === 0 || i === cur.pts.length - 1) return; const d = distanceM(p, at); if (d < wd) { wd = d; wi = i; } });
    if (wi < 0 || wd > 700) break;
    const along = (dir: number, want: number): Place => {
      let d = 0, i = iAt;
      while (i + dir >= 0 && i + dir < cur.r.shape.length && d < want) { const a = cur.r.shape[i], b = cur.r.shape[i + dir]; d += distanceM({ lat: a[1], lon: a[0] }, { lat: b[1], lon: b[0] }); i += dir; }
      return { lat: cur.r.shape[i][1], lon: cur.r.shape[i][0] };
    };
    let improved = false;
    for (const want of [150, 300]) for (const dir of [-1, 1]) {
      if (improved || stop || calls >= budget) continue;
      const moved = cur.pts.map((p, i) => (i === wi ? along(dir, want) : p));
      const c = await tryRoute(moved);
      if (c && c.cost < cur.cost) improved = true;
    }
    if (!improved) break;
  }
  if (!best) throw timedOut() ? new TimeoutError() : new PlainError('No route found for a loop from here.');
  return (best as Cand).r;
}
