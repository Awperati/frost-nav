// "Wrong spot? Move pin": a personal correction for one address, kept on this phone only (never sent anywhere).
// The G-NAF point of an address is a property centroid and can be a lot or two off. The user moves it once; later searches and routes use the corrected point.
// Key = the address as typed on the result (normalised) + the original G-NAF point to about 10 m. The server sends no address id, so the point stands in for it:
// it is the same for the same address until the data is rebuilt, and it keeps two different addresses with the same words apart.
import type { Place } from './intents';

export interface Correction { key: string; lat: number; lon: number; /** where G-NAF had it */ origLat: number; origLon: number; label: string; savedAt: number }
export interface CorrectionsState { v: 1; items: Correction[] }
export const MAX_CORRECTIONS = 40;
/** A correction can only move the pin this far from where the address data had it (a lot or two, not another suburb). */
export const MAX_MOVE_M = 300;
export const emptyCorrections = (): CorrectionsState => ({ v: 1, items: [] });

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** The address text and where G-NAF has it. For a corrected place, `orig` is that point. */
export function addressKey(label: string, lat: number, lon: number): string { return `${norm(label)}|${lat.toFixed(4)}|${lon.toFixed(4)}`; }
const originOf = (p: Place) => p.orig ?? { lat: p.lat, lon: p.lon };
export function keyOf(p: Place): string | null {
  if (!p.street || !p.label) return null; // only numbered addresses (they carry their street)
  const o = originOf(p); return addressKey(p.label, o.lat, o.lon);
}
export function distanceM(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const r = (d: number) => (d * Math.PI) / 180; return Math.hypot(r(bLon - aLon) * Math.cos(r((aLat + bLat) / 2)), r(bLat - aLat)) * 6371008.8;
}
/** Is this a move we accept? Only for a numbered address, a real point, and not far from where the data had it. */
export function canMove(p: Place, lat: number, lon: number): boolean {
  const key = keyOf(p); if (!key || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return false;
  const o = originOf(p); return distanceM(o.lat, o.lon, lat, lon) <= MAX_MOVE_M;
}
/** Save (or replace) the correction for this address. Returns the same state when the move is not accepted. */
export function setCorrection(s: CorrectionsState, p: Place, lat: number, lon: number, now: number): CorrectionsState {
  if (!canMove(p, lat, lon)) return s;
  const key = keyOf(p)!, o = originOf(p);
  const items = [{ key, lat, lon, origLat: o.lat, origLon: o.lon, label: p.label!.slice(0, 80), savedAt: now }, ...s.items.filter((c) => c.key !== key)].slice(0, MAX_CORRECTIONS);
  return { v: 1, items };
}
/** Undo: the address goes back to where the data had it. */
export function resetCorrection(s: CorrectionsState, p: Place): CorrectionsState {
  const key = keyOf(p); return key && s.items.some((c) => c.key === key) ? { v: 1, items: s.items.filter((c) => c.key !== key) } : s;
}
/** The place as it should be used now: moved to the corrected point if there is one (with `corrected` and the original kept), else unchanged. */
export function applyCorrection(p: Place, s: CorrectionsState): Place {
  const key = keyOf(p); if (!key) return p;
  const o = originOf(p), c = s.items.find((x) => x.key === key);
  if (!c) return p.corrected ? { ...p, lat: o.lat, lon: o.lon, corrected: undefined, orig: undefined } : p;
  return { ...p, lat: c.lat, lon: c.lon, orig: o, corrected: true };
}
export const serializeCorrections = (s: CorrectionsState): string => JSON.stringify(s);
export function parseCorrections(raw: string | null | undefined): CorrectionsState {
  if (!raw) return emptyCorrections();
  let j: any; try { j = JSON.parse(raw); } catch { return emptyCorrections(); }
  if (!j || j.v !== 1 || !Array.isArray(j.items)) return emptyCorrections();
  const num = (x: any) => typeof x === 'number' && Number.isFinite(x);
  const items = j.items.filter((c: any) => c && typeof c.key === 'string' && typeof c.label === 'string' && [c.lat, c.lon, c.origLat, c.origLon, c.savedAt].every(num) && Math.abs(c.lat) <= 90 && Math.abs(c.lon) <= 180)
    .slice(0, MAX_CORRECTIONS).map((c: any) => ({ key: c.key, lat: c.lat, lon: c.lon, origLat: c.origLat, origLon: c.origLon, label: c.label.slice(0, 80), savedAt: c.savedAt }));
  return { v: 1, items };
}

/** The point moved by metres east and north (for the arrow buttons). */
export function nudge(lat: number, lon: number, eastM: number, northM: number): { lat: number; lon: number } {
  const dLat = northM / 111320; const dLon = eastM / (111320 * Math.cos((lat * Math.PI) / 180));
  return { lat: lat + dLat, lon: lon + dLon };
}
/** What the arrow buttons say, for the screen reader. */
export const MOVE_STEPS = [5, 20] as const;
export const DIRECTIONS = [{ id: 'north', label: 'North', east: 0, north: 1 }, { id: 'south', label: 'South', east: 0, north: -1 }, { id: 'east', label: 'East', east: 1, north: 0 }, { id: 'west', label: 'West', east: -1, north: 0 }] as const;
export const moveLabel = (dir: string, step: number) => `Move pin ${step} metres ${dir.toLowerCase()}`;
export const CORRECTION_TAG = 'Your correction';
