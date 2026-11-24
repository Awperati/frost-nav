// The destination pin: where the router ends the route, on the street the address is on, with the house number above it.
// The raw address point (a property centroid, often 30 m or more behind the house) is not where the pin goes: the end of the route is.
import type { Place } from './intents';

export interface DestMarker { lat: number; lon: number; /** the house number ("49", "49A", "49-51"), or '' for a named place or a suburb */ text: string }

/** "49 Bridge Road" -> "49"; "Mater Hospital" -> "" . Only numbered addresses (they carry their street) get a number. */
export function houseNumberOf(dest: Place): string {
  if (!dest.street || !dest.label) return '';
  const m = /^(\d+[A-Za-z]?(?:\s*[-–]\s*\d+[A-Za-z]?)?)\s/.exec(dest.label.trim());
  return m ? m[1].replace(/\s+/g, '') : '';
}
/** Where to draw the pin: the last point of the route. No pin for a loop (no destination) or an empty route. */
export function destinationMarker(shape: [number, number][] | null | undefined, dest: Place | null): DestMarker | null {
  if (!dest || !shape || shape.length === 0) return null;
  const end = shape[shape.length - 1];
  if (!Number.isFinite(end[0]) || !Number.isFinite(end[1])) return null;
  return { lat: end[1], lon: end[0], text: houseNumberOf(dest) };
}
