// A running loop of a chosen length: waypoints on a rough circle through the start, for the router to join up.
import type { Place } from './intents';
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
