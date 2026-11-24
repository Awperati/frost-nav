// House numbers for the map at high zoom: a small read-only index of every numbered address point, built on the PC from geocode.db (never on the Pi).
// Usage: node src/addr.ts <geocode db> <new geocode-addr.db>
// Query: addressesIn(db, bbox, limit) -> [{ hn, lat, lon }] for the numbers in a box (the phone asks for the part of the map it shows, at zoom 17 and closer).
import { rmSync } from 'node:fs';
import { openDb } from './core.ts';
import type { DatabaseSync } from 'node:sqlite';

export interface Box { south: number; west: number; north: number; east: number }
export interface AddrPoint { hn: string; lat: number; lon: number }
export const MAX_BOX_DEG = 0.01;   // about 1.1 km: a zoom 17 screen is 0.004 deg wide; anything bigger is refused (no scanning the country)
export const MAX_POINTS = 800;

/** The box the phone sent, or null when it is broken or too large. */
export function parseBox(q: URLSearchParams): Box | null {
  const b = { south: Number(q.get('s')), west: Number(q.get('w')), north: Number(q.get('n')), east: Number(q.get('e')) };
  if (![b.south, b.west, b.north, b.east].every(Number.isFinite) || q.get('s') === null || q.get('w') === null || q.get('n') === null || q.get('e') === null) return null;
  if (b.south >= b.north || b.west >= b.east || b.north - b.south > MAX_BOX_DEG || b.east - b.west > MAX_BOX_DEG) return null;
  if (Math.abs(b.south) > 90 || Math.abs(b.north) > 90 || Math.abs(b.west) > 180 || Math.abs(b.east) > 180) return null;
  return b;
}
/** One point per house number and street position (flats of one building share a point and a number: the index keeps one). */
export function buildAddrIndex(src: DatabaseSync, out: DatabaseSync, log: (m: string) => void = () => {}) {
  out.exec('PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;');
  out.exec('CREATE VIRTUAL TABLE addr USING rtree(id, minlat, maxlat, minlon, maxlon, +hn TEXT, +lat REAL, +lon REAL)');
  const ins = out.prepare('INSERT INTO addr (minlat, maxlat, minlon, maxlon, hn, lat, lon) VALUES (?, ?, ?, ?, ?, ?, ?)');
  let n = 0; out.exec('BEGIN');
  for (const r of src.prepare("SELECT hn, lat, lon FROM places WHERE hn != '' AND street != '' AND length(hn) <= 8").iterate() as Iterable<{ hn: string; lat: number; lon: number }>) {
    ins.run(r.lat, r.lat, r.lon, r.lon, r.hn, r.lat, r.lon); if (++n % 500000 === 0) { out.exec('COMMIT; BEGIN'); log(`${n} points`); }
  }
  out.exec('COMMIT'); log(`${n} points in total`); return n;
}
export function addressesIn(db: DatabaseSync, b: Box, limit = MAX_POINTS): AddrPoint[] {
  const rows = db.prepare('SELECT hn, lat, lon FROM addr WHERE minlat >= ? AND maxlat <= ? AND minlon >= ? AND maxlon <= ? LIMIT ?').all(b.south, b.north, b.west, b.east, Math.min(limit, MAX_POINTS)) as unknown as AddrPoint[];
  return rows.map((r) => ({ hn: r.hn, lat: Math.round(r.lat * 1e6) / 1e6, lon: Math.round(r.lon * 1e6) / 1e6 }));
}
if (process.argv[1]?.endsWith('addr.ts')) {
  const [srcPath, outPath] = process.argv.slice(2);
  if (!srcPath || !outPath) { console.error('usage: addr.ts <geocode db> <new geocode-addr.db>'); process.exit(1); }
  rmSync(outPath, { force: true }); const t0 = Date.now();
  const out = openDb(outPath); buildAddrIndex(openDb(srcPath, true), out, (m) => console.log(`${Math.round((Date.now() - t0) / 1000)}s ${m}`)); out.exec('VACUUM'); console.log('done');
}
