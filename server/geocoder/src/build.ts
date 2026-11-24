// Builds geocode.db from a Photon JSON dump of Australia (OpenStreetMap data), on the PC. The Pi only serves the finished file.
// Usage: node --max-old-space-size=4096 src/build.ts <photon-dump.jsonl.zst> <out geocode.db>
import { createReadStream, rmSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { createZstdDecompress } from 'node:zlib';
import { Builder, openDb, type Doc } from './core.ts';

/** One Photon dump record -> one Doc, or null when it is not worth indexing. */
export function toDoc(c: any): Doc | null {
  const name: string = typeof c?.name?.name === 'string' ? c.name.name : '';
  const hn: string = typeof c?.housenumber === 'string' ? c.housenumber : '';
  const a = c?.address ?? {};
  const street: string = typeof a.street === 'string' ? a.street : c?.address_type === 'street' ? name : '';
  if (!name && !(hn && street)) return null;
  const ll = c?.centroid;
  if (!Array.isArray(ll) || typeof ll[0] !== 'number' || typeof ll[1] !== 'number') return null;
  if (c?.country_code && c.country_code !== 'au') return null;
  const str = (...ks: string[]) => { for (const k of ks) if (typeof a[k] === 'string' && a[k]) return a[k] as string; return ''; };
  return {
    name, hn, street,
    locality: str('suburb', 'neighbourhood', 'city_district', 'district'),
    city: str('city', 'town', 'village', 'hamlet', 'county'),
    state: str('state'),
    postcode: typeof c.postcode === 'string' ? c.postcode : '',
    lon: ll[0], lat: ll[1],
    imp: typeof c.importance === 'number' ? c.importance : 0.0001,
    kind: `${c.osm_key ?? ''}:${c.osm_value ?? ''}`,
  };
}

async function main() {
  const [src, out] = process.argv.slice(2);
  if (!src || !out) { console.error('usage: build.ts <dump.jsonl.zst> <geocode.db>'); process.exit(1); }
  rmSync(out, { force: true });
  const db = openDb(out);
  db.exec('PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA temp_store=FILE;');
  const b = new Builder(db);
  const t0 = Date.now();
  let lines = 0, kept = 0;
  b.begin();
  const rl = createInterface({ input: createReadStream(src).pipe(createZstdDecompress()), crlfDelay: Infinity });
  for await (const line of rl) {
    lines++;
    if (!line.trimStart().startsWith('{"type":"Place"')) continue;
    let rec: any; try { rec = JSON.parse(line); } catch { continue; }
    for (const c of rec.content ?? []) { const d = toDoc(c); if (d) { b.add(d); kept++; } }
    if (kept % 200000 === 0 && kept) { b.commit(); b.begin(); console.log(`${kept} kept of ${lines} lines, ${Math.round((Date.now() - t0) / 1000)}s`); }
  }
  b.commit();
  console.log(`read ${lines} lines, kept ${kept}, ${Math.round((Date.now() - t0) / 1000)}s; building index...`);
  b.finish();
  db.exec('VACUUM');
  console.log(`done in ${Math.round((Date.now() - t0) / 1000)}s`);
}
if (process.argv[1]?.endsWith('build.ts')) await main();
