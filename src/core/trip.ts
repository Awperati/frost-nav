// A trip that is on the screen is remembered on the phone, so if Android kills the app (screen off, low memory) reopening it can offer to carry on.
// What is kept is small: the mode and where to. The route is planned again from where you are now (after a kill you are somewhere along the way, not at the start).
import type { Mode, Place } from './intents';

export interface TripPoint { lat: number; lon: number; label?: string; street?: string; /** a pin the user moved (corrections.ts): where the address data had it, so a later move replaces the correction */ orig?: { lat: number; lon: number }; corrected?: boolean }
export interface TripRecord { v: 1; mode: Mode; dest: TripPoint; savedAt: number }

/** An offer older than this is not made: you are not still on that trip. */
export const TRIP_MAX_AGE_MS = 6 * 3600_000;
const MODES: Mode[] = ['drive', 'walk', 'run'];
const point = (p: Place | TripPoint): TripPoint => ({ lat: Math.round(p.lat * 1e6) / 1e6, lon: Math.round(p.lon * 1e6) / 1e6, ...(p.label ? { label: p.label.slice(0, 80) } : {}), ...(p.street ? { street: p.street.slice(0, 80) } : {}), ...(p.corrected && p.orig ? { corrected: true, orig: { lat: Math.round(p.orig.lat * 1e6) / 1e6, lon: Math.round(p.orig.lon * 1e6) / 1e6 } } : {}) });

export function makeTrip(mode: Mode, dest: Place, now: number): TripRecord {
  return { v: 1, mode, dest: point(dest), savedAt: now };
}
export const serializeTrip = (t: TripRecord): string => JSON.stringify(t);

const okPoint = (p: any): p is TripPoint => !!p && typeof p.lat === 'number' && typeof p.lon === 'number' && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180 && (p.label === undefined || typeof p.label === 'string') && (p.street === undefined || typeof p.street === 'string') && (p.orig === undefined || (typeof p.orig?.lat === 'number' && typeof p.orig?.lon === 'number' && Math.abs(p.orig.lat) <= 90 && Math.abs(p.orig.lon) <= 180));
/** The saved trip, or null when there is none, it is broken, from the future, or too old. Never throws. */
export function parseTrip(raw: string | null | undefined, now: number): TripRecord | null {
  if (!raw) return null;
  let j: any; try { j = JSON.parse(raw); } catch { return null; }
  if (!j || j.v !== 1 || !MODES.includes(j.mode) || !okPoint(j.dest) || typeof j.savedAt !== 'number') return null;
  if (j.savedAt > now + 60_000 || now - j.savedAt > TRIP_MAX_AGE_MS) return null;
  return { v: 1, mode: j.mode, dest: point(j.dest), savedAt: j.savedAt };
}
export const resumeText = (t: TripRecord): string => `Resume your trip to ${t.dest.label || 'your destination'}?`;
