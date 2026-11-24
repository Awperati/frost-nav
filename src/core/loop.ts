// A running loop of a chosen length: waypoints on a rough circle through the start, for the router to join up.
import type { Place } from './intents';
import type { Route } from './valhalla';
import { PlainError } from './failure';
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
  (Math.abs(q.err) > 0.1 ? 5 + Math.abs(q.err) * 20 : Math.abs(q.err) * 2) + (q.retrace > 0.15 ? 5 + q.retrace * 10 : q.retrace * 2) + q.uturns * 3;

/** Direction offsets (degrees from the asked heading) and number of waypoints tried, in order. */
export const LOOP_TRIES: [number, number][] = [[0, 4], [30, 4], [-30, 4], [0, 3], [0, 5], [60, 4], [-60, 4], [90, 4], [-90, 4], [120, 4], [-120, 4], [180, 4]];
/** At most this many route calls per loop (the server allows bursts of 20; the list above has 12). */
export const LOOP_BUDGET = 14;

/**
 * Tries different directions and point counts and keeps the best loop. Stops at the first good one.
 * A server limit or network error ends the search with the best loop so far (or throws if there is none).
 */
export async function searchLoop(start: Place, targetM: number, headingDeg: number, route: (points: Place[]) => Promise<Route>, budget = LOOP_BUDGET): Promise<Route> {
  let best: { cost: number; q: LoopQuality; r: Route } | null = null;
  let nearest: { err: number; scale: number; m: number } | null = null;
  let scale = 0.7, calls = 0;
  for (const [off, n] of LOOP_TRIES) {
    if (calls >= budget) break;
    let r: Route;
    calls++;
    try { r = await route(loopWaypoints(start, targetM, headingDeg + off, n, scale)); }
    catch (e) {
      if (e instanceof PlainError) continue; // no route for this shape: try another
      if (best) break;
      throw e;
    }
    const q = loopQuality(r, targetM), cost = loopCost(q);
    if (!best || cost < best.cost) best = { cost, q, r };
    if (loopGood(best.q)) break;
    if (!nearest || Math.abs(q.err) < Math.abs(nearest.err)) nearest = { err: q.err, scale, m: r.distanceM };
    // the road network is much longer or shorter than the circle: resize it (only when far off, resizing a near miss made things worse)
    if (Math.abs(nearest.err) > 0.2) scale = correctScale(nearest.scale, targetM, nearest.m);
    else scale = nearest.scale;
  }
  if (!best) throw new PlainError('No route found for a loop from here.');
  return best.r;
}
