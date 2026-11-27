// Parses what other apps hand us: geo:, google.navigation: and shared text. No network, no Google data.
export type Mode = 'drive' | 'walk' | 'run';
/** street = the street a house address is on ("Bridge Road"). Set for numbered addresses only: the route end is matched to that street, not to whichever road is nearest the property point. */
export interface Place { lat: number; lon: number; /** a stop on the way (the Flash pickup): the route may turn round here */ stop?: boolean; /** a reroute only: the way you are travelling (degrees), so the new route does not start with a U-turn */ heading?: number; label?: string; street?: string; /** the user moved the pin (see corrections.ts): the point is theirs, `orig` is where the address data had it */ corrected?: boolean; orig?: { lat: number; lon: number } }
export interface NavRequest { dest?: Place; query?: string; mode: Mode }

const num = (s: string) => (s !== '' && Number.isFinite(Number(s)) ? Number(s) : NaN);
const valid = (lat: number, lon: number) => Math.abs(lat) <= 90 && Math.abs(lon) <= 180;

/** geo:LAT,LON?q=... or geo:0,0?q=LAT,LON(Label) or geo:0,0?q=place name */
export function parseGeo(uri: string): NavRequest | null {
  const m = /^geo:([^?]*)(?:\?(.*))?$/i.exec(uri.trim());
  if (!m) return null;
  const [latS, lonS] = m[1].split(';')[0].split(',');
  const lat = num(latS ?? ''), lon = num(lonS ?? '');
  const q = new URLSearchParams(m[2] ?? '').get('q');
  if (q) {
    const p = /^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)(?:\((.*)\))?$/.exec(q.trim());
    if (p && valid(+p[1], +p[2])) return { dest: { lat: +p[1], lon: +p[2], label: p[3] }, mode: 'drive' };
    if (!(lat === 0 && lon === 0) && valid(lat, lon)) return { dest: { lat, lon, label: q }, mode: 'drive' };
    return { query: q, mode: 'drive' };
  }
  if (valid(lat, lon) && !(lat === 0 && lon === 0)) return { dest: { lat, lon }, mode: 'drive' };
  return null;
}

/** google.navigation:q=LAT,LON&mode=d|w|b  or q=address */
export function parseGoogleNavigation(uri: string): NavRequest | null {
  const m = /^google\.navigation:(.*)$/i.exec(uri.trim());
  if (!m) return null;
  const params = new URLSearchParams(m[1]);
  const q = params.get('q');
  if (!q) return null;
  const mode: Mode = params.get('mode') === 'w' ? 'walk' : 'drive';
  const p = /^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)$/.exec(q.trim());
  if (p) return valid(+p[1], +p[2]) ? { dest: { lat: +p[1], lon: +p[2] }, mode } : null;
  return { query: q, mode };
}

/** Text shared to us: a geo: link, a maps URL with coordinates, "lat, lon", or an address. */
export function parseShared(text: string): NavRequest | null {
  const t = text.trim();
  if (!t) return null;
  for (const word of t.split(/\s+/)) {
    const g = parseGeo(word) ?? parseGoogleNavigation(word);
    if (g) return g;
    const at = /[@=](-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/.exec(word) ?? /\/(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/.exec(word);
    if (at && valid(+at[1], +at[2])) return { dest: { lat: +at[1], lon: +at[2] }, mode: 'drive' };
  }
  const bare = /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/.exec(t);
  if (bare && valid(+bare[1], +bare[2])) return { dest: { lat: +bare[1], lon: +bare[2] }, mode: 'drive' };
  return { query: t, mode: 'drive' };
}

/** "Paste place": a point goes straight to the map, address words go into the search box. A link with no point in it, or a page of text, is neither. */
export function pasted(text: string): { dest: Place } | { search: string } | null {
  const r = parseIncoming(text);
  if (r?.dest) return { dest: r.dest };
  const q = (r?.query ?? '').replace(/\s+/g, ' ').trim();
  return q.length >= 3 && q.length <= 120 && !/[a-z]+:\/\//i.test(q) ? { search: q } : null;
}

/** Any incoming URL or text. */
export function parseIncoming(input: string): NavRequest | null {
  return parseGeo(input) ?? parseGoogleNavigation(input) ?? parseShared(input);
}
