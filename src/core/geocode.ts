// Address and place search through Photon (open data, our own server). Pure helpers so they can be tested.
import type { Place } from './intents';

export interface SearchResult { title: string; subtitle: string; place: Place }

export function buildSearchUrl(base: string, q: string, near?: Place | null, limit = 6): string {
  const p = new URLSearchParams({ q: q.trim(), limit: String(limit), lang: 'en' });
  if (near) { p.set('lat', near.lat.toFixed(5)); p.set('lon', near.lon.toFixed(5)); }
  return `${base}?${p.toString()}`;
}
/** Too short to be worth a request (saves server work while typing). */
export const worthSearching = (q: string) => q.trim().length >= 3;

export function mapPhoton(resp: any): SearchResult[] {
  const out: SearchResult[] = [];
  for (const f of resp?.features ?? []) {
    const c = f?.geometry?.coordinates, p = f?.properties ?? {};
    if (!Array.isArray(c) || typeof c[0] !== 'number' || typeof c[1] !== 'number') continue;
    const street = [p.housenumber, p.street].filter(Boolean).join(' ');
    const title = p.name ?? (street || p.city || p.state || 'Place');
    const where = [p.name ? street : '', p.locality ?? p.district, p.city, p.state].filter((x, i, a) => x && a.indexOf(x) === i && x !== title);
    out.push({ title, subtitle: where.join(', '), place: { lat: c[1], lon: c[0], label: title } });
  }
  return out;
}
