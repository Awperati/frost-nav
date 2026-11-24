// Home, Work and the last destinations. Pure helpers: stored on the phone only, never sent anywhere.
export interface Saved { lat: number; lon: number; label: string }
export interface PlacesState { home: Saved | null; work: Saved | null; recent: Saved[] }
export const MAX_RECENT = 10;
export const MAX_BYTES = 1900; // SecureStore values should stay under about 2 KB
const LABEL_MAX = 60;

export const emptyPlaces = (): PlacesState => ({ home: null, work: null, recent: [] });

const r5 = (n: number) => Math.round(n * 1e5) / 1e5;
export function makeSaved(p: { lat: number; lon: number; label?: string }): Saved {
  const label = (p.label ?? '').trim().slice(0, LABEL_MAX) || `${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}`;
  return { lat: r5(p.lat), lon: r5(p.lon), label };
}
const okSaved = (x: any): x is Saved => !!x && Number.isFinite(x.lat) && Number.isFinite(x.lon) && Math.abs(x.lat) <= 90 && Math.abs(x.lon) <= 180 && typeof x.label === 'string';

/** Reads what was stored; anything odd gives an empty list rather than a crash. */
export function parsePlaces(raw: string | null | undefined): PlacesState {
  if (!raw) return emptyPlaces();
  try {
    const j = JSON.parse(raw);
    return {
      home: okSaved(j?.home) ? makeSaved(j.home) : null,
      work: okSaved(j?.work) ? makeSaved(j.work) : null,
      recent: (Array.isArray(j?.recent) ? j.recent : []).filter(okSaved).map(makeSaved).slice(0, MAX_RECENT),
    };
  } catch { return emptyPlaces(); }
}
/** JSON to store, dropping the oldest recent destinations until it fits. */
export function serializePlaces(s: PlacesState): string {
  const cur = { ...s, recent: [...s.recent].slice(0, MAX_RECENT) };
  let out = JSON.stringify(cur);
  while (out.length > MAX_BYTES && cur.recent.length) { cur.recent.pop(); out = JSON.stringify(cur); }
  return out;
}

const metres = (a: Saved, b: Saved) => Math.hypot((a.lat - b.lat) * 111_320, (a.lon - b.lon) * 111_320 * Math.cos((a.lat * Math.PI) / 180));
/** Newest first. The same place (within 40 m, or the same name) moves to the front instead of appearing twice. */
export function addRecent(s: PlacesState, p: { lat: number; lon: number; label?: string }): PlacesState {
  const n = makeSaved(p);
  const rest = s.recent.filter((r) => metres(r, n) > 40 && r.label.toLowerCase() !== n.label.toLowerCase());
  return { ...s, recent: [n, ...rest].slice(0, MAX_RECENT) };
}
export function setSlot(s: PlacesState, slot: 'home' | 'work', p: { lat: number; lon: number; label?: string }): PlacesState {
  return { ...s, [slot]: makeSaved(p) };
}
export const clearPlaces = (): PlacesState => emptyPlaces();
export const toPlace = (s: Saved) => ({ lat: s.lat, lon: s.lon, label: s.label });

/** What a long-press picked: Home, Work, or one entry of the recent list. */
export type PlaceRef = 'home' | 'work' | { recent: number };
export const refLabel = (s: PlacesState, r: PlaceRef): string | null => (r === 'home' || r === 'work' ? s[r]?.label ?? null : s.recent[r.recent]?.label ?? null);
/** Takes one saved place out (Home and Work become unset, a recent entry is dropped); nothing else moves. */
export function removePlace(s: PlacesState, r: PlaceRef): PlacesState {
  if (r === 'home' || r === 'work') return s[r] ? { ...s, [r]: null } : s;
  return r.recent >= 0 && r.recent < s.recent.length ? { ...s, recent: s.recent.filter((_, i) => i !== r.recent) } : s;
}
/** How long the Undo stays offered after a remove (ms). */
export const UNDO_MS = 6000;
