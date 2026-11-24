// A fake Frost Nav backend for TESTING ONLY (emulator, no real account). It accepts one fixed test token and replays answers recorded from
// the real Valhalla and geocoder for Mackay (recorded/*.json) and map tiles from a local mbtiles file. Nothing here is used by release builds.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const TEST_TOKEN = 'frostnav-test-token-not-a-secret';
export interface Req { method: string; path: string; query: URLSearchParams; headers: Record<string, string | undefined>; body: any }
export interface Res { status: number; headers?: Record<string, string>; json?: unknown; raw?: Uint8Array }
export type TileSource = (z: number, x: number, y: number) => { data: Uint8Array; gzip: boolean } | null;
interface Pt { lat: number; lon: number }

/** Valhalla's polyline with 6 decimals, from [lon, lat] points. */
function encodePolyline6(shape: [number, number][]): string {
  let out = '', pLat = 0, pLon = 0;
  const enc = (v: number) => { let n = v < 0 ? ~(v << 1) : v << 1, r = ''; while (n >= 0x20) { r += String.fromCharCode((0x20 | (n & 0x1f)) + 63); n >>= 5; } return r + String.fromCharCode(n + 63); };
  for (const [lon, lat] of shape) { const la = Math.round(lat * 1e6), lo = Math.round(lon * 1e6); out += enc(la - pLat) + enc(lo - pLon); pLat = la; pLon = lo; }
  return out;
}
const rad = (d: number) => (d * Math.PI) / 180;
const metres = (a: Pt, b: Pt) => Math.hypot(rad(b.lon - a.lon) * Math.cos(rad((a.lat + b.lat) / 2)), rad(b.lat - a.lat)) * 6371008.8;
const load = (dir: string, f: string) => JSON.parse(readFileSync(join(dir, f), 'utf8'));

/** House numbers in a box (the real server reads its address index; the test one is handed a function, or has none). */
export type AddressSource = (box: { south: number; west: number; north: number; east: number }) => unknown[];
export function makeHandler(recordedDir: string, tiles: TileSource | null, addresses: AddressSource | null = null) {
  const routes: { name: string; costing: string; loop?: boolean; start: Pt; end: Pt; answer: unknown }[] = load(recordedDir, 'routes.json');
  const isos: { start: Pt; km: number; answer: any }[] = load(recordedDir, 'isochrones.json');
  const traces: Record<string, unknown> = load(recordedDir, 'traces.json');
  const searches: Record<string, unknown> = load(recordedDir, 'searches.json');
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

  function route(body: any): Res {
    const locs: Pt[] = (body?.locations ?? []).filter((l: any) => Number.isFinite(l?.lat) && Number.isFinite(l?.lon));
    if (locs.length < 2) return { status: 400, json: { error: 'a route needs two points' } };
    const costing = body.costing === 'pedestrian' ? 'pedestrian' : 'auto';
    const first = locs[0], last = locs[locs.length - 1];
    // 49 Bridge Road, Mackay (a numbered address the recordings do not cover): a straight made-up route along the street from the west, ending on the street 34 m north of the point, as the real router does
    if (metres(last, { lat: -21.16382, lon: 149.19018 }) < 400) {
      const end: [number, number] = [last.lon + 0.00005, last.lat + 0.000306], pts: [number, number][] = [0, 1, 2, 3, 4, 5, 6].map((i) => [end[0] - 0.0065 + (0.0065 * i) / 6, end[1]]);
      const total = metres({ lat: end[1], lon: pts[0][0] }, { lat: end[1], lon: end[0] });
      return { status: 200, json: { trip: { status: 0, summary: { length: total / 1000, time: total / 10 }, legs: [{ shape: encodePolyline6(pts), maneuvers: [{ instruction: 'Drive east on Bridge Road.', type: 1, length: total / 1000, time: total / 10, begin_shape_index: 0, end_shape_index: 6 }, { instruction: 'You have arrived at your destination.', type: 4, length: 0, time: 0, begin_shape_index: 6, end_shape_index: 6 }] }] } } };
    }
    const isLoop = locs.length > 2 || metres(first, last) < 50;
    const pool = routes.filter((r) => r.costing === costing && !!r.loop === (isLoop && costing === 'pedestrian'));
    const cands = pool.length ? pool : routes.filter((r) => r.costing === costing);
    // the recording whose start and end are closest to the asked ones (a loop has no end to match: its start decides)
    const best = [...cands].sort((a, b) => (metres(a.start, first) + (isLoop ? 0 : metres(a.end, last))) - (metres(b.start, first) + (isLoop ? 0 : metres(b.end, last))))[0];
    return best ? { status: 200, json: best.answer } : { status: 404, json: { error: 'nothing recorded' } };
  }
  function isochrone(body: any): Res {
    const at: Pt | undefined = body?.locations?.[0]; const km = Number(body?.contours?.[0]?.distance);
    if (!at || !Number.isFinite(km)) return { status: 400, json: { error: 'bad request' } };
    const best = [...isos].sort((a, b) => Math.abs(a.km - km) - Math.abs(b.km - km))[0];
    // the recorded contour, moved so it is centred on where the app asked from
    const dLat = at.lat - best.start.lat, dLon = at.lon - best.start.lon;
    const moved = JSON.parse(JSON.stringify(best.answer));
    const shift = (c: any): any => (typeof c[0] === 'number' ? [c[0] + dLon, c[1] + dLat] : c.map(shift));
    for (const f of moved.features ?? []) if (f.geometry?.coordinates) f.geometry.coordinates = shift(f.geometry.coordinates);
    return { status: 200, json: moved };
  }
  function search(q: string): Res {
    const n = norm(q);
    const hit = Object.keys(searches).find((k) => k === n) ?? Object.keys(searches).find((k) => k.startsWith(n) || n.startsWith(k) || k.includes(n));
    return { status: 200, json: hit ? searches[hit] : { type: 'FeatureCollection', features: [] } };
  }

  return function handle(r: Req): Res {
    const p = r.path.replace(/\/+$/, '') || '/';
    if (p === '/auth/login') return { status: 401, json: { error: 'this is the test backend: there is no login, the test build signs in by itself' } };
    if (r.headers.authorization !== `Bearer ${TEST_TOKEN}`) return { status: 401, json: { error: 'unauthorised' } };
    if (p === '/auth/verify') return { status: 204 };
    if (p === '/auth/logout') return { status: 204 };
    if (p === '/route' && r.method === 'POST') return route(r.body);
    if (p === '/isochrone' && r.method === 'POST') return isochrone(r.body);
    if (p === '/trace_attributes' && r.method === 'POST') return { status: 200, json: traces[r.body?.encoded_polyline] ?? { edges: [] } };
    if (p === '/search') return search(r.query.get('q') ?? '');
    if (p === '/addresses') { const b = { south: Number(r.query.get('s')), west: Number(r.query.get('w')), north: Number(r.query.get('n')), east: Number(r.query.get('e')) }; if (!addresses) return { status: 404 }; return Object.values(b).every(Number.isFinite) && b.north - b.south <= 0.01 && b.east - b.west <= 0.01 ? { status: 200, json: addresses(b) } : { status: 400 }; }
    const t = /^\/tiles\/[a-z]+\/(\d+)\/(\d+)\/(\d+)$/.exec(p);
    if (t) {
      const tile = tiles ? tiles(Number(t[1]), Number(t[2]), Number(t[3])) : null;
      if (!tile) return { status: 204 };
      return { status: 200, headers: { 'content-type': 'application/x-protobuf', ...(tile.gzip ? { 'content-encoding': 'gzip' } : {}) }, raw: tile.data };
    }
    return { status: 404, json: { error: 'not part of the test backend' } };
  };
}
