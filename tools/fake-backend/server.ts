// Runs the fake backend on this PC (TESTING ONLY):  node tools/fake-backend/server.mts
// The emulator reaches it at http://10.0.2.2:8798. Map tiles come from FAKE_MBTILES (default server/au/tiles/australia.mbtiles) when it exists.
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { makeHandler, TEST_TOKEN, type AddressSource, type TileSource } from './handler.ts';

const root = process.cwd(), port = Number(process.env.FAKE_PORT ?? 8798);
const mb = process.env.FAKE_MBTILES ?? join(root, 'server', 'au', 'tiles', 'australia.mbtiles');
let tiles: TileSource | null = null;
if (existsSync(mb)) {
  const db = new DatabaseSync(mb, { readOnly: true }); const q = db.prepare('select tile_data from tiles where zoom_level = ? and tile_column = ? and tile_row = ?');
  tiles = (z, x, y) => { const row = q.get(z, x, (1 << z) - 1 - y) as { tile_data: Uint8Array } | undefined; if (!row) return null; const d = row.tile_data; return { data: d, gzip: d[0] === 0x1f && d[1] === 0x8b }; };
}
// house numbers: from the address index built on this PC (server/geocoder/data/geocode-addr.db), when it is there
let addresses: AddressSource | null = null;
const addrPath = process.env.FAKE_ADDR ?? join(root, 'server', 'geocoder', 'data', 'geocode-addr.db');
if (existsSync(addrPath)) { const adb = new DatabaseSync(addrPath, { readOnly: true }); const q = adb.prepare('SELECT hn, lat, lon FROM addr WHERE minlat >= ? AND maxlat <= ? AND minlon >= ? AND maxlon <= ? LIMIT 800'); addresses = (b) => q.all(b.south, b.north, b.west, b.east) as unknown[]; }
const handle = makeHandler(join(root, 'tools', 'fake-backend', 'recorded'), tiles, addresses);

createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const u = new URL(req.url ?? '/', 'http://x'); let body: unknown = null;
    try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null; } catch { /* not JSON */ }
    const out = handle({ method: req.method ?? 'GET', path: u.pathname, query: u.searchParams, headers: req.headers as Record<string, string>, body });
    const t0 = out.status;
    if (out.raw) { res.writeHead(t0, out.headers); res.end(out.raw); }
    else if (out.json !== undefined) { res.writeHead(t0, { 'content-type': 'application/json' }); res.end(JSON.stringify(out.json)); }
    else { res.writeHead(t0); res.end(); }
    if (!u.pathname.startsWith('/tiles/')) console.log(req.method, u.pathname, t0);
  });
}).listen(port, '0.0.0.0', () => console.log(`fake Frost Nav backend (TEST ONLY) on :${port}, tiles ${tiles ? mb : 'none (blank map)'}, token ${TEST_TOKEN}`));
