// Address and place search through Photon (open data, our own server). Pure helpers so they can be tested.
import type { Place } from './intents';

export interface SearchResult { title: string; subtitle: string; place: Place; /** metres from you, set when we know where you are */ distM?: number; /** not the address that was typed (number not found, or none near you): the words that say so */ inexact?: string; /** the server already put these in nearest-first order (it sends distance_m) */ ranked?: boolean }

export function buildSearchUrl(base: string, q: string, near?: Place | null, limit = 10): string {
  const p = new URLSearchParams({ q: q.trim(), limit: String(limit), lang: 'en' });
  if (near) { p.set('lat', near.lat.toFixed(5)); p.set('lon', near.lon.toFixed(5)); }
  return `${base}?${p.toString()}`;
}
/** Too short to be worth a request (saves server work while typing). */
export const worthSearching = (q: string) => q.trim().length >= 3;
/** Search starts this long after the last key (typing again restarts the wait). */
export const SEARCH_DEBOUNCE_MS = 300;
/** The server said "too many": wait as long as it asks, between 2 and 15 seconds, then search again. */
export const busyWaitMs = (retryAfterS: number) => Math.min(15, Math.max(2, retryAfterS || 5)) * 1000;
/** Where the search for the typed text stands. `q` is the text it is for. */
export type SearchState = { q: string; kind: 'searching' | 'done' | 'busy' | 'failed' } | null;
/** The one line under the box while there is nothing else to say: never a blank screen. Null = nothing to add (short text, results, or an error message already shows). */
export function searchRowText(q: string, st: SearchState, resultCount: number): string | null {
  const t = q.trim();
  if (!worthSearching(t) || !st || st.q !== t) return null;
  if (st.kind === 'searching') return 'Searching…';
  if (st.kind === 'busy') return 'Lots of searches just now. One moment…';
  if (st.kind === 'done' && resultCount === 0) return `No places found for “${t}”. Check the spelling, or try the street or suburb.`;
  return null;
}

export function mapPhoton(resp: any): SearchResult[] {
  const out: SearchResult[] = [];
  for (const f of resp?.features ?? []) {
    const c = f?.geometry?.coordinates, p = f?.properties ?? {};
    if (!Array.isArray(c) || typeof c[0] !== 'number' || typeof c[1] !== 'number') continue;
    const street = [p.housenumber, p.street].filter(Boolean).join(' ');
    const title = p.name ?? (street || p.city || p.state || 'Place');
    const missing = typeof p.number_not_found === 'string' ? `No number ${p.number_not_found} found here` : '', note = typeof p.note === 'string' ? p.note : '';
    const where = [missing, note, p.name ? street : '', p.locality ?? p.district, p.city, p.state].filter((x, i, a) => x && a.indexOf(x) === i && x !== title);
    out.push({ title, subtitle: where.join(', '), place: { lat: c[1], lon: c[0], label: title, ...(p.housenumber && typeof p.street === 'string' && p.street ? { street: p.street } : {}) }, ranked: typeof p.distance_m === 'number', ...(missing || note ? { inexact: missing || note } : {}) });
  }
  return out;
}

/** The answer to take without asking (a shared address): the first one, unless it is not the address that was asked for. */
export const autoPick = (r: SearchResult[]): SearchResult | null => (r[0] && !r[0].inexact ? r[0] : null);

/** Straight-line metres between two places (good enough for a list). */
export function distanceM(a: Place, b: Place): number {
  const R = 6371000, rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
/** "850 m", "2.4 km", "23 km". */
export function formatDistance(m: number): string {
  if (m < 1000) return `${Math.max(10, Math.round(m / 10) * 10)} m`;
  if (m < 10000) return `${(m / 1000).toFixed(1)} km`;
  return `${Math.round(m / 1000)} km`;
}
/** With a GPS fix: add the distance to every row and put the nearest first (unless the server already did, with its exact-name rule).
 *  Without a fix: leave the order alone and show no distances. */
export function rankByDistance(results: SearchResult[], near: Place | null): SearchResult[] {
  if (!near) return results.map((r) => ({ ...r, distM: undefined }));
  const withD = results.map((r) => ({ ...r, distM: distanceM(near, r.place) }));
  if (withD.some((r) => r.ranked)) return withD;
  return withD.map((r, i) => ({ r, i })).sort((a, b) => a.r.distM! - b.r.distM! || a.i - b.i).map((x) => x.r);
}
