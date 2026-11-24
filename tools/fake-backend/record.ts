// Records the answers the fake backend replays. Run once, with the Pi's Valhalla and geocoder reachable (read-only calls):
//   ssh -N -L 18002:<valhalla ip>:8002 -L 12322:<geocoder ip>:2322 pi      then   node tools/fake-backend/record.ts
// The answers are saved next to this file in recorded/*.json and committed: the fake backend works without the Pi.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const VAL = process.env.VAL ?? 'http://127.0.0.1:18002', GEO = process.env.GEO ?? 'http://127.0.0.1:12322/api';
const here = process.cwd().endsWith('frost-nav') ? join(process.cwd(), 'tools', 'fake-backend') : process.cwd();
const out = join(here, 'recorded'); mkdirSync(out, { recursive: true });
const fixture = (n: string) => JSON.parse(readFileSync(join(process.cwd(), 'tests', 'fixtures', `${n}.json`), 'utf8'));
const ends = (n: string) => { const s = fixture(n).shape; return { a: { lat: s[0][1], lon: s[0][0] }, b: { lat: s[s.length - 1][1], lon: s[s.length - 1][0] } }; };
const post = async (path: string, body: unknown) => { const r = await fetch(`${VAL}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(`${path} ${r.status}`); return r.json(); };
const loc = (p: { lat: number; lon: number }, type = 'break') => ({ lat: p.lat, lon: p.lon, type });

const routes: unknown[] = [];
for (const [name, costing] of [['mackay-drive-mater', 'auto'], ['mackay-drive-airport', 'auto'], ['mackay-drive-short', 'auto']] as const) {
  const { a, b } = ends(name); const req = { locations: [loc(a), loc(b)], costing, directions_options: { units: 'kilometers', language: 'en-AU' } };
  routes.push({ name, costing, start: a, end: b, answer: await post('/route', req) });
}
{ // a short walk and the 5 km walking loop
  const { a, b } = ends('mackay-drive-short'); routes.push({ name: 'walk-short', costing: 'pedestrian', start: a, end: b, answer: await post('/route', { locations: [loc(a), loc(b)], costing: 'pedestrian', directions_options: { units: 'kilometers', language: 'en-AU' } }) });
  const l = ends('mackay-walk-loop5k'); const f = fixture('mackay-walk-loop5k'); const mid = f.shape[Math.floor(f.shape.length / 3)], mid2 = f.shape[Math.floor((2 * f.shape.length) / 3)];
  routes.push({ name: 'walk-loop', costing: 'pedestrian', loop: true, start: l.a, end: l.a, answer: await post('/route', { locations: [loc(l.a), loc({ lat: mid[1], lon: mid[0] }, 'through'), loc({ lat: mid2[1], lon: mid2[0] }, 'through'), loc(l.a)], costing: 'pedestrian', directions_options: { units: 'kilometers', language: 'en-AU' } }) });
}
writeFileSync(join(out, 'routes.json'), JSON.stringify(routes));

const loopStart = ends('mackay-walk-loop5k').a; const iso: unknown[] = [];
for (const km of [0.9, 1.5, 3]) iso.push({ start: loopStart, km, answer: await post('/isochrone', { locations: [{ lat: loopStart.lat, lon: loopStart.lon }], costing: 'pedestrian', contours: [{ distance: km }], polygons: false, denoise: 0.2, generalize: 20 }) });
writeFileSync(join(out, 'isochrones.json'), JSON.stringify(iso));

// speed limits for each driving route, keyed by the polyline the app would send
const traces: Record<string, unknown> = {};
function encode(shape: [number, number][]) { let o = '', pLat = 0, pLon = 0; const enc = (v: number) => { let n = v < 0 ? ~(v << 1) : v << 1, s = ''; while (n >= 0x20) { s += String.fromCharCode((0x20 | (n & 0x1f)) + 63); n >>= 5; } return s + String.fromCharCode(n + 63); }; for (const [lon, lat] of shape) { const la = Math.round(lat * 1e6), lo = Math.round(lon * 1e6); o += enc(la - pLat) + enc(lo - pLon); pLat = la; pLon = lo; } return o; }
for (const n of ['mackay-drive-mater', 'mackay-drive-airport', 'mackay-drive-short']) {
  const poly = encode(fixture(n).shape);
  traces[poly] = await post('/trace_attributes', { encoded_polyline: poly, costing: 'auto', shape_match: 'edge_walk', filters: { attributes: ['edge.speed_limit', 'edge.begin_shape_index', 'edge.end_shape_index'], action: 'include' } });
}
writeFileSync(join(out, 'traces.json'), JSON.stringify(traces));

const near = ends('mackay-drive-short').a; const searches: Record<string, unknown> = {};
for (const q of ['mater hospital', 'mackay airport', 'bunnings', 'caneland central', 'harvey norman', 'mcdonalds', 'woolworths', 'mackay base hospital', 'queens park', 'harbour beach']) {
  const r = await fetch(`${GEO}?${new URLSearchParams({ q, limit: '10', lang: 'en', lat: near.lat.toFixed(5), lon: near.lon.toFixed(5) })}`); if (!r.ok) throw new Error(`search ${q} ${r.status}`); searches[q] = await r.json();
}
writeFileSync(join(out, 'searches.json'), JSON.stringify(searches));
console.log('recorded', routes.length, 'routes,', iso.length, 'isochrones,', Object.keys(traces).length, 'traces,', Object.keys(searches).length, 'searches into', out);
