// Serves geocode.db read-only. GET /api?q=...&lat=..&lon=..&limit=.. -> Photon-shaped GeoJSON. Caddy puts the login in front.
import http from 'node:http';
import { existsSync } from 'node:fs';
import { attachCategories } from './categories.ts';
import { attachVocab, openDb, search, toGeoJson } from './core.ts';
import { loadVocab } from './vocab.ts';

const db = openDb(process.env.GEOCODE_DB ?? '/data/geocode.db', true);
// the small category file (hospital, servo, atm ...) sits next to the big one; optional
const catPath = process.env.GEOCODE_CAT ?? '/data/geocode-cat.db';
if (existsSync(catPath)) attachCategories(db, openDb(catPath, true));
// the word list for spelling help (vocab.ts); optional
const vocabPath = process.env.GEOCODE_VOCAB ?? '/data/vocab.txt';
if (existsSync(vocabPath)) attachVocab(db, loadVocab(vocabPath));
http.createServer((req, res) => {
  try {
    const u = new URL(req.url ?? '/', 'http://x');
    if (u.pathname === '/health') { res.writeHead(200); return void res.end('ok'); }
    if (u.pathname !== '/api') { res.writeHead(404); return void res.end(); }
    const q = (u.searchParams.get('q') ?? '').slice(0, 120);
    const lat = Number(u.searchParams.get('lat')), lon = Number(u.searchParams.get('lon'));
    const near = u.searchParams.has('lat') && Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
    const limit = Math.min(10, Math.max(1, Number(u.searchParams.get('limit')) || 6));
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(toGeoJson(search(db, q, near, limit))));
  } catch { res.writeHead(400); res.end(); }
}).listen(2322, '0.0.0.0', () => console.log('frost-nav-geocoder on 2322'));
