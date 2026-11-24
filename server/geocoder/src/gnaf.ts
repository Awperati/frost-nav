// Merges the open G-NAF (Geoscape's national address file, Open G-NAF EULA) into geocode.db, on the PC.
// Usage: node --max-old-space-size=6144 src/gnaf.ts <old geocode.db> <folder with the Standard/*.psv files> <new geocode.db>
// One document per street number in a street and suburb (flats and units share their building), skipping addresses OpenStreetMap already has.
import { createReadStream, rmSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { Builder, openDb, tokens, type Doc } from './core.ts';

export const STATES: Record<string, string> = { ACT: 'Australian Capital Territory', NSW: 'New South Wales', NT: 'Northern Territory', QLD: 'Queensland', SA: 'South Australia', TAS: 'Tasmania', VIC: 'Victoria', WA: 'Western Australia' };
export const GNAF_IMPORTANCE = 0.00005; // below every OpenStreetMap address, so named places and OSM addresses stay first
const SUFFIX: Record<string, string> = { N: 'North', S: 'South', E: 'East', W: 'West', NE: 'North East', NW: 'North West', SE: 'South East', SW: 'South West', CN: 'Central', EX: 'Extension', LR: 'Lower', UP: 'Upper' };

/** "ST KILDA" -> "St Kilda", "O'CONNELL" -> "O'Connell", "MC DONALD-SMITH" -> "Mc Donald-Smith". */
export function titleCase(s: string): string {
  return s.toLowerCase().replace(/(^|[\s'’-])(\p{L})/gu, (_m, a: string, b: string) => a + b.toUpperCase());
}
/** "BRIDGE", "ROAD", "W" -> "Bridge Road West". */
export function streetName(name: string, type: string, suffix: string): string {
  return [titleCase(name), titleCase(type), SUFFIX[suffix] ?? ''].filter(Boolean).join(' ');
}
/** "49", "A", "" ... -> "49A"; a range "49" to "51" -> "49-51". */
export function houseNumber(f: { fp: string; f: string; fs: string; lp: string; l: string; ls: string }): string {
  const first = `${f.fp}${f.f}${f.fs}`, last = `${f.lp}${f.l}${f.ls}`;
  return last ? `${first}-${last}` : first;
}
/** The key used to see whether OpenStreetMap already has this address. */
export function addrKey(hn: string, street: string, place: string): string {
  return `${hn.toLowerCase()}|${tokens(street).join(' ')}|${tokens(place).join(' ')}`;
}

type Row = Record<string, string>;
async function* psv(path: string): AsyncGenerator<Row> {
  const rl = createInterface({ input: createReadStream(path, { encoding: 'utf8' }), crlfDelay: Infinity });
  let head: string[] | null = null;
  for await (const line of rl) {
    if (!head) { head = line.replace(/^﻿/, '').split('|'); continue; }
    if (!line) continue;
    const c = line.split('|'), r: Row = {};
    for (let i = 0; i < head.length; i++) r[head[i]] = c[i] ?? '';
    yield r;
  }
}
const pidNum = (p: string) => Number(p.replace(/\D/g, ''));

async function main() {
  const [oldDb, dir, out] = process.argv.slice(2);
  if (!oldDb || !dir || !out) { console.error('usage: gnaf.ts <old geocode.db> <Standard folder> <new geocode.db>'); process.exit(1); }
  const t0 = Date.now(), log = (m: string) => console.log(`${Math.round((Date.now() - t0) / 1000)}s ${m}`);
  rmSync(out, { force: true });
  const db = openDb(out);
  db.exec('PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA temp_store=FILE;');
  const b = new Builder(db);

  // 1. everything OpenStreetMap already had; remember which numbered addresses exist
  const old = openDb(oldDb, true);
  const have = new Set<string>();
  b.begin();
  let kept = 0;
  for (const r of old.prepare('SELECT name, hn, street, locality, city, state, postcode, lat, lon, imp, kind FROM places').iterate() as Iterable<any>) {
    b.add(r as Doc); kept++;
    if (r.hn && r.street) { have.add(addrKey(r.hn, r.street, r.locality)); if (r.city) have.add(addrKey(r.hn, r.street, r.city)); }
    if (kept % 500000 === 0) { b.commit(); b.begin(); }
  }
  b.commit();
  log(`kept ${kept} OpenStreetMap rows, ${have.size} address keys`);

  // 2. G-NAF, one state at a time
  let added = 0, dupOsm = 0, noGeo = 0, retired = 0, noNum = 0;
  for (const [code, stateName] of Object.entries(STATES)) {
    const f = (t: string) => `${dir}/${code}_${t}_psv.psv`;
    const loc = new Map<string, string>(); // locality pid -> name
    for await (const r of psv(f('LOCALITY'))) if (!r.DATE_RETIRED) loc.set(r.LOCALITY_PID, titleCase(r.LOCALITY_NAME));
    const street = new Map<string, { name: string; loc: string }>(); // street pid -> street
    for await (const r of psv(f('STREET_LOCALITY'))) if (!r.DATE_RETIRED) street.set(r.STREET_LOCALITY_PID, { name: streetName(r.STREET_NAME, r.STREET_TYPE_CODE, r.STREET_SUFFIX_CODE), loc: r.LOCALITY_PID });
    const idx = new Map<number, number>(); const lat: number[] = [], lon: number[] = [];
    for await (const r of psv(f('ADDRESS_DEFAULT_GEOCODE'))) {
      if (r.DATE_RETIRED) continue;
      const la = Number(r.LATITUDE), lo = Number(r.LONGITUDE);
      if (!Number.isFinite(la) || !Number.isFinite(lo)) continue;
      idx.set(pidNum(r.ADDRESS_DETAIL_PID), lat.length); lat.push(la); lon.push(lo);
    }
    log(`${code}: ${loc.size} suburbs, ${street.size} streets, ${idx.size} points`);
    const seen = new Set<string>();
    b.begin(); let n = 0;
    for await (const r of psv(f('ADDRESS_DETAIL'))) {
      if (r.DATE_RETIRED) { retired++; continue; }
      if (r.ALIAS_PRINCIPAL && r.ALIAS_PRINCIPAL !== 'P') continue;
      if (!r.NUMBER_FIRST) { noNum++; continue; }
      const st = street.get(r.STREET_LOCALITY_PID);
      if (!st) continue;
      const suburb = loc.get(r.LOCALITY_PID) ?? loc.get(st.loc) ?? '';
      const hn = houseNumber({ fp: r.NUMBER_FIRST_PREFIX, f: r.NUMBER_FIRST, fs: r.NUMBER_FIRST_SUFFIX, lp: r.NUMBER_LAST_PREFIX, l: r.NUMBER_LAST, ls: r.NUMBER_LAST_SUFFIX });
      const key = addrKey(hn, st.name, suburb);
      if (seen.has(key)) continue; // flats and units of the same building
      seen.add(key);
      if (have.has(key)) { dupOsm++; continue; }
      const i = idx.get(pidNum(r.ADDRESS_DETAIL_PID));
      if (i === undefined) { noGeo++; continue; }
      b.add({ name: '', hn, street: st.name, locality: suburb, city: '', state: stateName, postcode: r.POSTCODE, lat: lat[i], lon: lon[i], imp: GNAF_IMPORTANCE, kind: 'place:house' });
      added++;
      if (++n % 300000 === 0) { b.commit(); b.begin(); }
    }
    b.commit();
    log(`${code}: done, ${added} added so far`);
  }
  log(`G-NAF added ${added}; skipped ${dupOsm} already in OpenStreetMap, ${noGeo} without a point, ${retired} retired, ${noNum} without a street number; building index...`);
  b.finish();
  db.exec('VACUUM');
  log('done');
}
if (process.argv[1]?.endsWith('gnaf.ts')) await main();
