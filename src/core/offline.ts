// No network mid-drive or while searching: say it quietly, keep what works on the phone working.
import type { Failure } from './failure';
import type { SearchResult } from './geocode';
import { toPlace, type PlacesState } from './places';

export const OFFLINE_NOTE = 'Offline: using the saved route';
export const OFFLINE_SEARCH = 'No connection. Saved places still work.';
/** Cannot reach the server (no signal, VPN down) or it took too long. */
export const isOffline = (f: Failure) => f.kind === 'offline' || f.kind === 'timeout';
/** During a trip a lost connection is a small note, not a message with a Retry button: the route on the phone keeps guiding. */
export const quietWhileNavigating = (f: Failure, navigating: boolean) => navigating && isOffline(f);

/** Saved places (Home, Work, recent destinations) whose name contains every word typed, for when the search server cannot be reached. */
export function localMatches(q: string, places: PlacesState, max = 8): SearchResult[] {
  const words = q.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (!words.length) return [];
  const rows: { title: string; subtitle: string; s: { lat: number; lon: number; label: string } }[] = [];
  if (places.home) rows.push({ title: 'Home', subtitle: places.home.label, s: places.home });
  if (places.work) rows.push({ title: 'Work', subtitle: places.work.label, s: places.work });
  for (const r of places.recent) rows.push({ title: r.label, subtitle: 'Recent', s: r });
  const seen = new Set<string>(), out: SearchResult[] = [];
  for (const r of rows) {
    const hay = `${r.title} ${r.subtitle} ${r.s.label}`.toLowerCase(); if (!words.every((w) => hay.includes(w))) continue;
    const k = `${r.s.lat.toFixed(5)},${r.s.lon.toFixed(5)}`; if (seen.has(k)) continue; seen.add(k);
    out.push({ title: r.title, subtitle: r.subtitle, place: toPlace(r.s) }); if (out.length >= max) break;
  }
  return out;
}
