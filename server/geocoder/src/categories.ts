// Generic words ("hospital", "servo", "atm") mean a kind of place. Rows of those kinds are copied into a small `cat` table,
// so the nearest ones can be found by position and put above places that only have the word in their name (Hospital Bridge).
import type { DatabaseSync } from 'node:sqlite';

export const CATEGORIES: Record<string, string[]> = {
  mechanic: ['amenity:automotive_repair', 'shop:car_repair', 'amenity:auto_electrical_repair', 'craft:mechanic'], mechanics: ['amenity:automotive_repair', 'shop:car_repair', 'amenity:auto_electrical_repair', 'craft:mechanic'],
  vet: ['amenity:veterinary', 'amenity:veterinarian'], vets: ['amenity:veterinary', 'amenity:veterinarian'], veterinary: ['amenity:veterinary', 'amenity:veterinarian'],
  hospital: ['amenity:hospital', 'healthcare:hospital'],
  pharmacy: ['amenity:pharmacy', 'healthcare:pharmacy', 'shop:chemist'], chemist: ['amenity:pharmacy', 'healthcare:pharmacy', 'shop:chemist'],
  petrol: ['amenity:fuel'], servo: ['amenity:fuel'], fuel: ['amenity:fuel'], 'petrol station': ['amenity:fuel'], 'service station': ['amenity:fuel'], 'gas station': ['amenity:fuel'],
  atm: ['amenity:atm'], bank: ['amenity:bank'], police: ['amenity:police'], 'police station': ['amenity:police'],
  doctor: ['amenity:doctors', 'healthcare:doctor', 'amenity:clinic', 'healthcare:clinic'], doctors: ['amenity:doctors', 'healthcare:doctor', 'amenity:clinic', 'healthcare:clinic'], gp: ['amenity:doctors', 'healthcare:doctor', 'amenity:clinic', 'healthcare:clinic'],
  dentist: ['amenity:dentist', 'healthcare:dentist'], psychiatrist: ['healthcare:psychiatrist', 'healthcare:psychotherapist'], psychiatry: ['healthcare:psychiatrist', 'healthcare:psychotherapist'], psychologist: ['healthcare:psychotherapist'], psychology: ['healthcare:psychotherapist'], 'mental health': ['healthcare:psychotherapist'], cafe: ['amenity:cafe'], coffee: ['amenity:cafe'], restaurant: ['amenity:restaurant'], pub: ['amenity:pub'],
  airport: ['aeroway:aerodrome'], university: ['amenity:university'], 'train station': ['railway:station'], 'railway station': ['railway:station'], cinema: ['amenity:cinema'], museum: ['tourism:museum'],
  mall: ['shop:mall'], 'shopping centre': ['shop:mall'], 'shopping center': ['shop:mall'],
  supermarket: ['shop:supermarket'], toilet: ['amenity:toilets'], toilets: ['amenity:toilets'], 'post office': ['amenity:post_office'], parking: ['amenity:parking'], 'car park': ['amenity:parking'],
};
const editOne = (a: string, b: string): boolean => {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2)); // one letter different, or two swapped
  const [s, l] = a.length < b.length ? [a, b] : [b, a];
  return s.slice(i) === l.slice(i + 1);
};
/** The category a typed phrase means: exact ("dentist"), or a single word that is the start of one ("dentis") or one letter off ("pharmacey", "dentst"). Words under 6 letters are never guessed ("park" is not "parking"). */
export function categoryKey(phrase: string): string | null {
  if (CATEGORIES[phrase]) return phrase;
  if (phrase.includes(' ') || phrase.length < 6) return null;
  const keys = Object.keys(CATEGORIES).filter((k) => !k.includes(' ') && k.length >= 5);
  const pre = keys.filter((k) => k.startsWith(phrase));
  if (pre.length === 1 || (pre.length > 1 && new Set(pre.map((k) => CATEGORIES[k].join())).size === 1)) return pre[0];
  { const near = keys.filter((k) => editOne(phrase, k)); if (near.length === 1) return near[0]; }
  return null;
}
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

/** How far a place that says psychiatry may be and still come before nearer general psychology places. */
export const SPECIALIST_KM = 50;
const asksPsychiatry = (toks: string[]) => toks.some((t) => { const k = categoryKey(t); return k === 'psychiatrist' || k === 'psychiatry'; });
const saysPsychiatry = (r: any) => /psychiatr/i.test(String(r.name)) || r.kind === 'healthcare:psychiatrist';
/** 0 = comes first. Only "psychiatrist"/"psychiatry" has a preference: places that say psychiatry, within SPECIALIST_KM, before other mental-health places. */
export function categoryRank(toks: string[], r: { name: string; kind: string; distKm?: number }): number {
  return asksPsychiatry(toks) && saysPsychiatry(r) && (r.distKm ?? 0) <= SPECIALIST_KM ? 0 : 1;
}
/** The same place filed twice ("Blooms The Chemist" as shop:chemist and as amenity:pharmacy): same name within about 100 m is listed once. */
export function oncePerPlace<T extends { name: string; lat: number; lon: number }>(rows: T[]): T[] {
  const out: T[] = [], seen = new Map<string, T[]>();
  for (const r of rows) {
    const k = words(r.name).join('');
    if (!k) { out.push(r); continue; }
    const same = seen.get(k) ?? [];
    if (same.some((o) => dist(o, r) <= 0.1)) continue;
    seen.set(k, [...same, r]); out.push(r);
  }
  return out;
}

/** Rows of the category named by the whole query, nearest first, searched in growing circles (km). Empty if the query is not a category. */
export function categoryRows(db: DatabaseSync, toks: string[], near: { lat: number; lon: number }, want = 10, enough?: (rows: any[]) => any[]): any[] {
  const key = categoryKey(toks.join(' '));
  const kinds = key ? CATEGORIES[key] : undefined;
  if (!kinds) return [];
  const src = extra.get(db) ?? db;
  const cos2 = Math.max(0.05, Math.cos((near.lat * Math.PI) / 180)) ** 2;
  // the 2000 cap must keep the NEAREST rows (a vet 4 km from Weipa was cut for ones 2000 km away). With other words to match (`enough`) there is no order: the wanted rows may be far from here.
  const order = enough ? '' : ` ORDER BY (lat - ${Number(near.lat)}) * (lat - ${Number(near.lat)}) + (lon - ${Number(near.lon)}) * (lon - ${Number(near.lon)}) * ${cos2}`;
  let stmt;
  try { stmt = src.prepare(`SELECT ${COLS} FROM cat WHERE kind IN (${kinds.map(() => '?').join(',')}) AND lat BETWEEN ? AND ? AND lon BETWEEN ? AND ?${order} LIMIT 2000`); } catch { return []; }
  let rows: any[] = [];
  for (const r of [10, 25, 100, 400, 4000]) {
    const dLat = r / 111, dLon = r / (111 * Math.max(0.05, Math.cos((near.lat * Math.PI) / 180)));
    try { rows = stmt.all(...kinds, near.lat - dLat, near.lat + dLat, near.lon - dLon, near.lon + dLon) as any[]; } catch { rows = []; }
    if (enough) rows = enough(rows); // keep only the wanted ones; stop growing the circle once there are some
    if (rows.length >= want) break;
  }
  if (key === 'psychiatrist' || key === 'psychiatry') { // those that say psychiatry are looked for farther out, so nearer psychologists do not crowd them out of the list
    const dLat = SPECIALIST_KM / 111, dLon = SPECIALIST_KM / (111 * Math.max(0.05, Math.cos((near.lat * Math.PI) / 180)));
    let wide: any[] = []; try { wide = (stmt.all(...kinds, near.lat - dLat, near.lat + dLat, near.lon - dLon, near.lon + dLon) as any[]).filter(saysPsychiatry); } catch { wide = []; }
    if (enough) wide = enough(wide);
    const have = new Set(rows.map((r) => r.id));
    rows = [...rows, ...wide.filter((r) => !have.has(r.id))];
  }
  return oncePerPlace(rows);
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
      if (!categoryKey(catToks.join(' '))) continue;
      const rows = categoryRows(db, catToks, near, 1, (rs) => rs.filter((r) => {
        const w = words(`${r.name} ${r.locality} ${r.city}`);
        return rest.every((t) => w.some((x) => x.startsWith(t)));
      }));
      if (rows.length) { const rank = (r: any) => categoryRank(catToks, { ...r, distKm: dist(near, r) }); return rows.sort((a, b) => rank(a) - rank(b) || dist(near, a) - dist(near, b)).slice(0, want); }
    }
  }
  return [];
}
const dist = (n: { lat: number; lon: number }, r: any) => Math.hypot((r.lat - n.lat) * 111, (r.lon - n.lon) * 111 * Math.cos((n.lat * Math.PI) / 180));
