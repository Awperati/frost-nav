// The "me" arrow, the part of the route still ahead, and the GPS update rate. Pure maths so it can be tested.
import type { Place } from './intents';
import { angleDiff, norm360 } from './camera';

/** GPS updates: half the old distance filter (2 m -> 1 m) and half the old time between updates (1 s -> 0.5 s). */
export const GPS_OLD = { distanceInterval: 2, timeInterval: 1000 } as const;
export const GPS_UPDATES = { distanceInterval: GPS_OLD.distanceInterval / 2, timeInterval: GPS_OLD.timeInterval / 2 } as const;

/** Heading for the arrow: the GPS course while moving, the last heading when slow, stopped or the GPS gives no course. */
export function arrowHeading(prev: number, course: number | null | undefined, speedMs: number | null | undefined): number {
  return course != null && Number.isFinite(course) && course >= 0 && (speedMs ?? 0) > 1 ? norm360(course) : prev;
}

/** Metres on the ground per screen pixel at a map zoom (MapLibre, 512 px tiles) and latitude. */
export function metersPerPixel(zoom: number, lat: number): number {
  return (78271.516 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom;
}

/** The arrow as a GeoJSON polygon around `at`, pointing along `headingDeg` (0 = north), `lengthM` metres tip to tail. */
export function arrowPolygon(at: Place, headingDeg: number, lengthM: number) {
  // x east, y north, in units of lengthM, tip at (0, 0.5): a chevron with a notch in the tail
  const shape: [number, number][] = [[0, 0.5], [0.36, -0.42], [0, -0.2], [-0.36, -0.42]];
  const h = (headingDeg * Math.PI) / 180, sin = Math.sin(h), cos = Math.cos(h);
  const mLat = 111_320, mLon = 111_320 * Math.cos((at.lat * Math.PI) / 180);
  const ring = shape.map(([x, y]) => {
    // rotate clockwise by the heading: east' = x cos + y sin, north' = -x sin + y cos
    const e = (x * cos + y * sin) * lengthM, n = (-x * sin + y * cos) * lengthM;
    return [at.lon + e / mLon, at.lat + n / mLat] as [number, number];
  });
  ring.push(ring[0]);
  return { type: 'Feature' as const, properties: {}, geometry: { type: 'Polygon' as const, coordinates: [ring] } };
}

/** The route still ahead: from your snapped position to the end. Never fewer than two points. */
export function remainingLine(shape: [number, number][], cum: number[], alongM: number, snapped: Place): [number, number][] {
  let i = 0;
  while (i < cum.length && cum[i] <= alongM) i++;
  const rest = shape.slice(i);
  const start: [number, number] = [snapped.lon, snapped.lat];
  if (!rest.length) return [start, shape[shape.length - 1] ?? start];
  return [start, ...rest];
}

/** A point part of the way (t 0..1) between two positions, and the same for a heading (the short way round). */
export function lerpPlace(a: Place, b: Place, t: number): Place {
  return { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t };
}
export function lerpHeading(a: number, b: number, t: number): number {
  return norm360(a + angleDiff(a, b) * t);
}
/** How long the arrow takes to glide to a new fix: about the time since the last fix, kept between 0.2 and 1 s. */
export function glideMs(sinceLastFixMs: number): number {
  return Math.min(1000, Math.max(200, sinceLastFixMs));
}
