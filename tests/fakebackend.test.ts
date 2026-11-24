import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { TEST_TOKEN, makeHandler, type Req } from '../tools/fake-backend/handler';
import { MARKERS, findMarkers } from '../scripts/check-no-test-backend.mjs';
import { mapRoute } from '../src/core/valhalla';
import { encodePolyline6, mapSpeedLimits } from '../src/core/progress';
import { mapPhoton } from '../src/core/geocode';
import { loadRoute } from './helpers/sim';

const root = process.cwd();
const tile = new Uint8Array([0x1f, 0x8b, 1, 2, 3]);
const handle = makeHandler(join(root, 'tools', 'fake-backend', 'recorded'), (z, x, y) => (z === 10 && x === 5 && y === 6 ? { data: tile, gzip: true } : null));
const auth = { authorization: `Bearer ${TEST_TOKEN}` };
const req = (method: string, path: string, body: unknown = null, headers: Record<string, string> = auth): Req => { const u = new URL(path, 'http://x'); return { method, path: u.pathname, query: u.searchParams, headers, body }; };
const mater = loadRoute('mackay-drive-mater'), airport = loadRoute('mackay-drive-airport');
const at = (r: { shape: [number, number][] }, end = false) => { const p = r.shape[end ? r.shape.length - 1 : 0]; return { lat: p[1], lon: p[0], type: 'break' }; };

describe('the fake backend (testing only)', () => {
  it('refuses everything without the fixed test token, and has no login', () => {
    for (const [m, p] of [['POST', '/route'], ['GET', '/search?q=x'], ['POST', '/isochrone'], ['POST', '/trace_attributes'], ['GET', '/tiles/australia/10/5/6'], ['GET', '/auth/verify']] as const) expect(handle(req(m, p, {}, {})).status, p).toBe(401);
    expect(handle(req('GET', '/auth/verify', null, { authorization: 'Bearer something-else' })).status).toBe(401);
    expect(handle(req('POST', '/auth/login', { username: 'a', password: 'b', code: '123456' }, {})).status).toBe(401);
    expect(handle(req('GET', '/auth/verify')).status).toBe(204);
  });
  it('a drive request gets the recorded route that matches its start and end', () => {
    const a = handle(req('POST', '/route', { locations: [at(mater), at(mater, true)], costing: 'auto' }));
    const b = handle(req('POST', '/route', { locations: [at(airport), at(airport, true)], costing: 'auto' }));
    expect(a.status).toBe(200); const ra = mapRoute(a.json), rb = mapRoute(b.json);
    expect(Math.abs(ra.distanceM - mater.distanceM)).toBeLessThan(5); expect(Math.abs(rb.distanceM - airport.distanceM)).toBeLessThan(5);
  });
  it('a walking loop request (three or more points, or back to the start) gets the recorded loop', () => {
    const l = loadRoute('mackay-walk-loop5k'); const s = at(l);
    for (const locations of [[s, { ...s, lat: s.lat + 0.01, type: 'through' }, s], [s, s]]) {
      const r = handle(req('POST', '/route', { locations, costing: 'pedestrian' })); expect(r.status).toBe(200); const got = mapRoute(r.json); expect(got.distanceM).toBeGreaterThan(2000); expect(got.shape[0]).toEqual(got.shape[got.shape.length - 1]);
    }
  });
  it('a bad route request is a 400, not a crash', () => { expect(handle(req('POST', '/route', { locations: [{ lat: 1, lon: 2 }] })).status).toBe(400); expect(handle(req('POST', '/route', null)).status).toBe(400); });
  it('the isochrone is centred on where the app asked from, with the nearest recorded distance', () => {
    const s = at(loadRoute('mackay-walk-loop5k')); const moved = { lat: s.lat + 0.05, lon: s.lon - 0.05 };
    const r = handle(req('POST', '/isochrone', { locations: [moved], costing: 'pedestrian', contours: [{ distance: 1.4 }] })); const pts: number[][] = (r.json as any).features[0].geometry.coordinates;
    const lat = pts.reduce((m, p) => m + p[1], 0) / pts.length, lon = pts.reduce((m, p) => m + p[0], 0) / pts.length;
    expect(Math.abs(lat - moved.lat)).toBeLessThan(0.02); expect(Math.abs(lon - moved.lon)).toBeLessThan(0.02);
  });
  it('speed limits come back for the recorded driving routes and nothing (no sign) for others', () => {
    // exactly what the app does: plan the route, then ask for the limits of the shape it got
    for (const r of [mater, airport]) { const got = mapRoute(handle(req('POST', '/route', { locations: [at(r), at(r, true)], costing: 'auto' })).json); const known = handle(req('POST', '/trace_attributes', { encoded_polyline: encodePolyline6(got.shape) })); expect(mapSpeedLimits(known.json).filter((l) => l.kph >= 40).length).toBeGreaterThan(1); }
    expect(mapSpeedLimits(handle(req('POST', '/trace_attributes', { encoded_polyline: 'xyz' })).json)).toEqual([]);
  });
  it('searches answer in the Photon shape, by name, prefix or part of a name; unknown words give no results', () => {
    for (const q of ['mater hospital', 'Mater', 'bunnings', 'harvey']) { const r = handle(req('GET', `/search?q=${encodeURIComponent(q)}&lat=-21.14&lon=149.19`)); expect(mapPhoton(r.json).length, q).toBeGreaterThan(0); }
    expect(mapPhoton(handle(req('GET', '/search?q=zzzzqq')).json)).toEqual([]);
  });
  it('tiles: the stored tile with its gzip header, an empty answer for the rest', () => {
    const t = handle(req('GET', '/tiles/australia/10/5/6')); expect(t.status).toBe(200); expect(t.headers?.['content-encoding']).toBe('gzip'); expect(t.raw).toBe(tile);
    expect(handle(req('GET', '/tiles/australia/10/5/7')).status).toBe(204);
  });
  it('anything else is a 404', () => expect(handle(req('GET', '/nothing')).status).toBe(404));
});

describe('the test build can never end up in a release', () => {
  const files = (dir: string, out: string[] = []) => { for (const f of readdirSync(dir)) { const p = join(dir, f); if (statSync(p).isDirectory()) files(p, out); else if (/\.(ts|tsx)$/.test(f)) out.push(p); } return out; };
  it('the app source holds no test address or token, only the names of the build variables', () => {
    for (const f of [...files(join(root, 'src')), join(root, 'App.tsx'), join(root, 'index.ts')]) { const code = readFileSync(f, 'utf8'); expect(code, f).not.toContain(TEST_TOKEN); expect(code, f).not.toContain('10.0.2.2:8798'); }
  });
  it('the markers the release check looks for are the real token and address', () => { expect(TEST_TOKEN.startsWith('frostnav-test-token')).toBe(true); expect(MARKERS).toContain('frostnav-test-token'); expect(MARKERS).toContain('10.0.2.2:8798'); });
  it('findMarkers sees a token or address in text, in UTF-16 text and in binary', () => {
    expect(findMarkers(Buffer.from('xx http://10.0.2.2:8798/route yy'))).toEqual(['10.0.2.2:8798']);
    expect(findMarkers(Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from(TEST_TOKEN, 'utf8'), Buffer.from([255])]))).toEqual(['frostnav-test-token']);
    expect(findMarkers(Buffer.from('frostnav-test-token', 'utf16le'))).toContain('frostnav-test-token');
    expect(findMarkers(Buffer.from('EXPO_PUBLIC_FROSTNAV_TEST_BACKEND'))).toEqual(['EXPO_PUBLIC_FROSTNAV_TEST']);
  });
  it('findMarkers passes a normal release: the dev address 8799, the live address and random bytes are fine', () => {
    expect(findMarkers(Buffer.from('http://10.0.2.2:8799 https://nav.frosttechnology.com.au'))).toEqual([]);
    expect(findMarkers(Buffer.alloc(5000, 7))).toEqual([]);
  });
  it('release.sh drops the flag, then runs the check before the file is kept', () => {
    const sh = readFileSync(join(root, 'scripts', 'release.sh'), 'utf8'); const unset = sh.indexOf('unset EXPO_PUBLIC_FROSTNAV_TEST_BACKEND EXPO_PUBLIC_FROSTNAV_TEST_TOKEN');
    const gradle = sh.indexOf('gradlew'), check = sh.indexOf('check-no-test-backend.mjs'), keep = sh.indexOf('cp android/app/build/outputs/apk/release/app-release.apk frost-nav.apk');
    expect(unset).toBeGreaterThan(-1); expect(unset).toBeLessThan(gradle); expect(check).toBeGreaterThan(gradle); expect(check).toBeLessThan(keep);
  });
  it('the test build script sets the flag, names the file clearly, signs with the debug key and checks the flag got in', () => {
    const sh = readFileSync(join(root, 'scripts', 'build-test-x86.sh'), 'utf8');
    expect(sh).toContain('EXPO_PUBLIC_FROSTNAV_TEST_BACKEND="http://10.0.2.2:8798"'); expect(sh).toContain('TEST-ONLY.apk'); expect(sh).toContain('--expect'); expect(sh).not.toContain('injected.signing'); expect(sh).toContain('x86_64');
  });
  it('the config reads the test variables and nothing else turns the test backend on', () => {
    const cfg = readFileSync(join(root, 'src', 'config.ts'), 'utf8'); expect(cfg).toContain('process.env.EXPO_PUBLIC_FROSTNAV_TEST_BACKEND'); expect(cfg).toContain('process.env.EXPO_PUBLIC_FROSTNAV_TEST_TOKEN');
    expect(readFileSync(join(root, 'src', 'auth.ts'), 'utf8')).toContain('if (TEST_BACKEND && TEST_TOKEN)');
  });
});
