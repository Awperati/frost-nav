// Generic words ("hospital", "servo", "atm") mean a kind of place. Rows of those kinds are copied into a small `cat` table,
// so the nearest ones can be found by position and put above places that only have the word in their name (Hospital Bridge).
import type { DatabaseSync } from 'node:sqlite';

export const CATEGORIES: Record<string, string[]> = {
  hospital: ['amenity:hospital', 'healthcare:hospital'],
  pharmacy: ['amenity:pharmacy', 'healthcare:pharmacy', 'shop:chemist'], chemist: ['amenity:pharmacy', 'healthcare:pharmacy', 'shop:chemist'],
  petrol: ['amenity:fuel'], servo: ['amenity:fuel'], fuel: ['amenity:fuel'], 'petrol station': ['amenity:fuel'], 'service station': ['amenity:fuel'], 'gas station': ['amenity:fuel'],
  atm: ['amenity:atm'], bank: ['amenity:bank'], police: ['amenity:police'], 'police station': ['amenity:police'],
  doctor: ['amenity:doctors', 'healthcare:doctor', 'amenity:clinic', 'healthcare:clinic'], doctors: ['amenity:doctors', 'healthcare:doctor', 'amenity:clinic', 'healthcare:clinic'], gp: ['amenity:doctors', 'healthcare:doctor', 'amenity:clinic', 'healthcare:clinic'],
  dentist: ['amenity:dentist', 'healthcare:dentist'], psychiatrist: ['healthcare:psychotherapist'], psychologist: ['healthcare:psychotherapist'], psychology: ['healthcare:psychotherapist'], 'mental health': ['healthcare:psychotherapist'], cafe: ['amenity:cafe'], coffee: ['amenity:cafe'], restaurant: ['amenity:restaurant'], pub: ['amenity:pub'],
  airport: ['aeroway:aerodrome'], university: ['amenity:university'], 'train station': ['railway:station'], 'railway station': ['railway:station'], cinema: ['amenity:cinema'], museum: ['tourism:museum'],
  mall: ['shop:mall'], 'shopping centre': ['shop:mall'], 'shopping center': ['shop:mall'],
  supermarket: ['shop:supermarket'], toilet: ['amenity:toilets'], toilets: ['amenity:toilets'], 'post office': ['amenity:post_office'], parking: ['amenity:parking'], 'car park': ['amenity:parking'],
};
export const CATEGORY_KINDS = [...new Set(Object.values(CATEGORIES).flat())];
const COLS = 'id, name, hn, street, locality, city, state, postcode, lat, lon, imp, kind';

/** (Re)creates the `cat` table in `target`, copying the category rows of `source` (the same db, or a separate small file). */
export function buildCategoryTable(source: DatabaseSync, target: DatabaseSync) {
  const marks = CATEGORY_KINDS.map(() => '?').join(',');
  target.exec('DROP TABLE IF EXISTS cat; CREATE TABLE cat (id INTEGER PRIMARY KEY, name TEXT, hn TEXT, street TEXT, locality TEXT, city TEXT, state TEXT, postcode TEXT, lat REAL, lon REAL, imp REAL, kind TEXT)');
  const ins = target.prepare(`INSERT INTO cat (${COLS}) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
  target.exec('BEGIN');
  for (const r of source.prepare(`SELECT ${COLS} FROM places WHERE kind IN (${marks})`).iterate(...CATEGORY_KINDS) as Iterable<any>) {
    ins.run(r.id, r.name, r.hn, r.street, r.locality, r.city, r.state, r.postcode, r.lat, r.lon, r.imp, r.kind);
  }
  target.exec('COMMIT; CREATE INDEX cat_kind ON cat (kind, lat)');
}

const extra = new WeakMap<DatabaseSync, DatabaseSync>();
/** Use a separate small file for the category rows (the big db stays untouched). */
export function attachCategories(db: DatabaseSync, cat: DatabaseSync) { extra.set(db, cat); }

/** Rows of the category named by the whole query, nearest first, searched in growing circles (km). Empty if the query is not a category. */
export function categoryRows(db: DatabaseSync, toks: string[], near: { lat: number; lon: number }, want = 10, enough?: (rows: any[]) => any[]): any[] {
  const kinds = CATEGORIES[toks.join(' ')];
  if (!kinds) return [];
  const src = extra.get(db) ?? db;
  let stmt;
  try { stmt = src.prepare(`SELECT ${COLS} FROM cat WHERE kind IN (${kinds.map(() => '?').join(',')}) AND lat BETWEEN ? AND ? AND lon BETWEEN ? AND ? LIMIT 2000`); } catch { return []; }
  let rows: any[] = [];
  for (const r of [10, 25, 100, 400, 4000]) {
    const dLat = r / 111, dLon = r / (111 * Math.max(0.05, Math.cos((near.lat * Math.PI) / 180)));
    try { rows = stmt.all(...kinds, near.lat - dLat, near.lat + dLat, near.lon - dLon, near.lon + dLon) as any[]; } catch { rows = []; }
    if (enough) rows = enough(rows); // keep only the wanted ones; stop growing the circle once there are some
    if (rows.length >= want) break;
  }
  return rows;
}

const words = (s: string) => (s.toLowerCase().replace(/['’‘`]/g, '').match(/[\p{L}\p{N}]+/gu) ?? []);
/**
 * A kind of place plus other words ("bp servo", "hospital mackay"): the rows of that kind, nearest first, whose name, street or suburb
 * start with each of the other words. Empty when the query is not like that.
 */
export function categoryRowsWithRest(db: DatabaseSync, toks: string[], near: { lat: number; lon: number }, want = 10): any[] {
  for (const len of [2, 1]) {
    for (const atEnd of [true, false]) {
      if (toks.length <= len) continue;
      const catToks = atEnd ? toks.slice(toks.length - len) : toks.slice(0, len);
      const rest = atEnd ? toks.slice(0, toks.length - len) : toks.slice(len);
      if (!CATEGORIES[catToks.join(' ')]) continue;
      const rows = categoryRows(db, catToks, near, 1, (rs) => rs.filter((r) => {
        const w = words(`${r.name} ${r.locality} ${r.city}`);
        return rest.every((t) => w.some((x) => x.startsWith(t)));
      }));
      if (rows.length) return rows.sort((a, b) => dist(near, a) - dist(near, b)).slice(0, want);
    }
  }
  return [];
}
const dist = (n: { lat: number; lon: number }, r: any) => Math.hypot((r.lat - n.lat) * 111, (r.lon - n.lon) * 111 * Math.cos((n.lat * Math.PI) / 180));
