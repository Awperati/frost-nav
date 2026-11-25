// Adds Overture Maps Places (open business data, CDLA-Permissive-2.0) to geocode.db, on the PC. The Pi only serves the finished file.
// Usage: node --max-old-space-size=6144 src/overture.ts <old geocode.db> <overture-au.jsonl> <new geocode.db> [min confidence, default 0.4]
// The jsonl is one Overture place per line (see ../docs or DATA-LICENCE.md for the DuckDB command that makes it): id, name, cat, top, basic, conf, st, lat, lon, addr, loc, pc, reg.
// Closed and low-confidence places are dropped, places OpenStreetMap already has (same name, within 250 m) are skipped, and every kept place gets the
// OpenStreetMap-style kind that the category words (dentist, pharmacy, servo ...) look for.
import { createReadStream, rmSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { Builder, openDb, tokens, type Doc } from './core.ts';
import { STATES } from './gnaf.ts';

/** Overture rows sit below every OpenStreetMap place and above the G-NAF addresses (0.00005); a surer place is a little higher. */
export const OVERTURE_BASE_IMPORTANCE = 0.00006;
export const OVERTURE_MIN_CONFIDENCE = 0.4;
export const importanceFor = (conf: number) => OVERTURE_BASE_IMPORTANCE + Math.max(0, Math.min(1, conf)) * 0.00003;

export interface OvRow { id?: string; name?: string | null; cat?: string | null; top?: string | null; basic?: string | null; conf?: number | null; st?: string | null; lat?: number; lon?: number; addr?: string | null; loc?: string | null; pc?: string | null; reg?: string | null }

/** The OpenStreetMap kind for an Overture category, so "dentist", "doctor", "servo" and the other category words find these places. */
export function kindFor(cat: string | null | undefined, top?: string | null, name?: string | null): string {
  const c = (cat ?? '').toLowerCase();
  // Overture files aged care, surgeries and shopping precincts under "hospital": only a place called a hospital is one (found on the Mackay data)
  if (c === 'hospital') return name === undefined || name === null || /hospital/i.test(name) ? 'amenity:hospital' : /clinic|medical|surg|health|unit|centre|center|care/i.test(name) ? 'amenity:clinic' : 'amenity:hospital_other';
  if (c === 'pharmacy' || c === 'drugstore') return 'amenity:pharmacy';
  if (c === 'gas_station') return 'amenity:fuel';
  if (c === 'atm') return 'amenity:atm';
  if (/^(bank|banks|bank_credit_union|credit_union)$/.test(c)) return 'amenity:bank';
  if (c === 'police_department') return 'amenity:police';
  if (/dent/.test(c) && !/supply|lab|school|insurance/.test(c)) return 'amenity:dentist';
  if (/^(psychiatry|child_psychiatry|psychology|sports_psychology|psychotherapy|behavioral_or_mental_health_clinic|counseling_and_mental_health|mental_health_service)$/.test(c)) return 'healthcare:psychotherapist';
  if (/^(doctors_office|primary_care_or_general_clinic|walk_in_clinic|urgent_care_clinic|general_practitioner|family_practice)$/.test(c)) return 'amenity:doctors';
  if (top === 'health_care' && /clinic$/.test(c) && !/^(cannabis|abortion|sperm|fertility)_/.test(c)) return 'amenity:clinic';
  if (c === 'cafe' || c === 'coffee_shop') return 'amenity:cafe';
  if (c === 'restaurant' || /_restaurant$/.test(c)) return 'amenity:restaurant';
  if (c === 'pub') return 'amenity:pub';
  if (c === 'bar') return 'amenity:bar';
  if (c === 'university' || c === 'college_university') return 'amenity:university';
  if (c === 'movie_theater' || c === 'cinema') return 'amenity:cinema';
  if (c === 'museum') return 'tourism:museum';
  if (c === 'shopping_center' || c === 'shopping_mall') return 'shop:mall';
  if (c === 'supermarket') return 'shop:supermarket';
  if (c === 'post_office') return 'amenity:post_office';
  if (c === 'parking') return 'amenity:parking';
  const word = c || 'place';
  return top === 'shopping' ? `shop:${word}` : `amenity:${word}`;
}

const STREET_END: Record<string, string> = { st: 'Street', rd: 'Road', ave: 'Avenue', av: 'Avenue', dr: 'Drive', ct: 'Court', pl: 'Place', cres: 'Crescent', hwy: 'Highway', pde: 'Parade', ln: 'Lane', blvd: 'Boulevard', tce: 'Terrace', cl: 'Close', sq: 'Square', cct: 'Circuit', esp: 'Esplanade', pkwy: 'Parkway', fwy: 'Freeway' };
/** "Nebo Rd" -> "Nebo Road" (the last word only: "St Kilda Rd" keeps its Saint), the way the other street names are stored. */
export function expandStreet(street: string): string {
  const w = street.trim().split(/\s+/);
  if (w.length > 1) { const e = STREET_END[w[w.length - 1].toLowerCase().replace(/\.$/, '')]; if (e) w[w.length - 1] = e; }
  return w.join(' ');
}
/** "Courts Corner, 142 Nebo Rd" -> 142 + Nebo Road; "Shop 6/67 Boundary Rd" -> 67 + Boundary Road; no number or street -> both empty. */
export function parseAddress(freeform: string | null | undefined): { hn: string; street: string } {
  const seg = (freeform ?? '').split(',').pop()?.trim() ?? '';
  const m = seg.match(/(?:^|\/|\s)(\d+[A-Za-z]?(?:-\d+[A-Za-z]?)?)\s+([A-Za-z][^,/]*)$/);
  if (!m) return { hn: '', street: '' };
  const street = expandStreet(m[2]);
  return street.length >= 3 ? { hn: m[1].toUpperCase(), street } : { hn: '', street: '' };
}

/** One Overture row -> one document, or null when it is closed, unsure, nameless, not a business or outside Australia. */
export function toDoc(r: OvRow, minConf = OVERTURE_MIN_CONFIDENCE): Doc | null {
  const name = (r.name ?? '').trim();
  if (!name || name.length > 120) return null;
  if (typeof r.lat !== 'number' || typeof r.lon !== 'number' || !Number.isFinite(r.lat) || !Number.isFinite(r.lon)) return null;
  if (r.st && r.st !== 'open') return null;
  const conf = typeof r.conf === 'number' ? r.conf : 0;
  if (conf < minConf) return null;
  if (r.top === 'geographic_entities') return null; // suburbs, beaches, parks: OpenStreetMap names those, and a business must never outrank a town
  const { hn, street } = parseAddress(r.addr);
  const reg = (r.reg ?? '').trim();
  return {
    name, hn, street, locality: (r.loc ?? '').trim(), city: '', state: STATES[reg.toUpperCase()] ?? reg, postcode: (r.pc ?? '').trim(),
    lat: r.lat, lon: r.lon, imp: importanceFor(conf), kind: kindFor(r.cat ?? r.basic, r.top, name),
  };
}

/** "Same place" test: the same name (as typed words) within about 250 m. Cells of 0.0025 degrees, checking the 3x3 around. */
const CELL = 400;
export class NameIndex {
  private m = new Map<string, number>();
  private key(name: string, la: number, lo: number) { return `${tokens(name).join(' ')}|${Math.floor(la * CELL)}|${Math.floor(lo * CELL)}`; }
  add(name: string, la: number, lo: number) { if (!tokens(name).length) return; const k = this.key(name, la, lo); this.m.set(k, (this.m.get(k) ?? 0) + 1); }
  has(name: string, la: number, lo: number): boolean {
    const t = tokens(name).join(' ');
    if (!t) return false;
    const y = Math.floor(la * CELL), x = Math.floor(lo * CELL);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (this.m.has(`${t}|${y + dy}|${x + dx}`)) return true;
    return false;
  }
}

/** Words that say what a business is, not which one it is: "National Dental Care" and "Advanced Dental Care" are two places. */
const GENERIC = new Set(['the', 'and', 'of', 'dental', 'dentist', 'dentists', 'dentistry', 'care', 'medical', 'centre', 'center', 'clinic', 'health', 'healthcare', 'group', 'services', 'service', 'practice', 'surgery', 'pharmacy', 'chemist', 'doctors', 'doctor', 'family', 'general', 'australia', 'pty', 'ltd', 'cafe', 'coffee', 'restaurant', 'shop', 'store', 'supermarket']);
/** pharmacy/chemist and doctors/clinic are the same kind of place for "is this the same business". */
export function kindFamily(kind: string): string {
  if (/^(amenity:pharmacy|shop:chemist|healthcare:pharmacy)$/.test(kind)) return 'pharmacy';
  if (/^(amenity:doctors|amenity:clinic|healthcare:doctor|healthcare:clinic)$/.test(kind)) return 'doctors';
  return kind;
}
/**
 * The same business listed twice under slightly different names ("Cairns GP Superclinic" / "Cairns GP Super Clinic", "Ramsay Pharmacy" / "Ramsay Pharmacy Cairns Medical Centre",
 * "TerryWhite Chemmart McLeod St" / "Calanna TerryWhite Chemmart"): same kind of place within about 120 m, and either the same letters run together, or the
 * distinctive words (not "dental", "care", "clinic" ...) of the shorter name are nearly all in the longer one.
 */
const FCELL = 1000;
interface Seen { compact: string; words: string[]; fam: string }
export class SimilarIndex {
  private m = new Map<string, Seen[]>();
  private static seen(name: string, kind: string): Seen | null {
    const t = tokens(name);
    if (!t.length) return null;
    return { compact: t.join(''), words: [...new Set(t.filter((w) => !GENERIC.has(w) && w.length > 1))], fam: kindFamily(kind) };
  }
  static same(a: Seen, b: Seen): boolean {
    if (a.fam !== b.fam) return false;
    if (a.compact === b.compact) return true;
    const [s, l] = a.words.length <= b.words.length ? [a, b] : [b, a];
    if (!s.words.length) return false;
    const inter = s.words.filter((w) => l.words.includes(w)).length;
    return inter / s.words.length >= 0.66 && inter >= 1;
  }
  add(name: string, kind: string, la: number, lo: number) {
    const e = SimilarIndex.seen(name, kind); if (!e) return;
    const k = `${Math.floor(la * FCELL)}|${Math.floor(lo * FCELL)}`;
    const l = this.m.get(k); if (l) l.push(e); else this.m.set(k, [e]);
  }
  has(name: string, kind: string, la: number, lo: number): boolean {
    const e = SimilarIndex.seen(name, kind); if (!e) return false;
    const y = Math.floor(la * FCELL), x = Math.floor(lo * FCELL);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) for (const o of this.m.get(`${y + dy}|${x + dx}`) ?? []) if (SimilarIndex.same(e, o)) return true;
    return false;
  }
}

async function main() {
  const [oldDb, file, out, confArg] = process.argv.slice(2);
  if (!oldDb || !file || !out) { console.error('usage: overture.ts <old geocode.db> <overture-au.jsonl> <new geocode.db> [min confidence]'); process.exit(1); }
  const minConf = confArg ? Number(confArg) : OVERTURE_MIN_CONFIDENCE;
  const t0 = Date.now(), log = (m: string) => console.log(`${Math.round((Date.now() - t0) / 1000)}s ${m}`);
  rmSync(out, { force: true });
  const db = openDb(out);
  db.exec('PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA temp_store=FILE;');
  const b = new Builder(db);

  // 1. every row the old file had; remember the named places so a business OpenStreetMap already has is not added twice
  const old = openDb(oldDb, true);
  const have = new NameIndex(), like = new SimilarIndex();
  b.begin();
  let kept = 0;
  for (const r of old.prepare('SELECT name, hn, street, locality, city, state, postcode, lat, lon, imp, kind FROM places').iterate() as Iterable<any>) {
    b.add(r as Doc); kept++;
    if (r.name && !/^(highway|place|boundary|waterway|railway|natural|landuse):/.test(r.kind)) { have.add(r.name, r.lat, r.lon); like.add(r.name, r.kind, r.lat, r.lon); }
    if (kept % 500000 === 0) { b.commit(); b.begin(); }
  }
  b.commit();
  log(`kept ${kept} old rows`);

  // 2. Overture
  let read = 0, added = 0, dropped = 0, dupOsm = 0;
  b.begin();
  const rl = createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue;
    read++;
    let row: OvRow; try { row = JSON.parse(line); } catch { continue; }
    const d = toDoc(row, minConf);
    if (!d) { dropped++; continue; }
    if (have.has(d.name, d.lat, d.lon) || like.has(d.name, d.kind, d.lat, d.lon)) { dupOsm++; continue; }
    have.add(d.name, d.lat, d.lon); like.add(d.name, d.kind, d.lat, d.lon); // also stops the same business listed twice by Overture
    b.add(d); added++;
    if (added % 300000 === 0) { b.commit(); b.begin(); log(`${added} added`); }
  }
  b.commit();
  log(`Overture read ${read}: added ${added}, dropped ${dropped} (closed, unsure, nameless, not a business), skipped ${dupOsm} with the same or nearly the same name close to a place we already had (OpenStreetMap or an earlier Overture row); building index...`);
  b.finish();
  db.exec('VACUUM');
  log('done');
}
if (process.argv[1]?.endsWith('overture.ts')) await main();
