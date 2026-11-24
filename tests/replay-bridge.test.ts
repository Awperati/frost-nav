import { describe, expect, it } from 'vitest';
import { makeHandler, TEST_TOKEN } from '../tools/fake-backend/handler';
import { mapRoute, type Route } from '../src/core/valhalla';
import { mapPhoton } from '../src/core/geocode';
import { RouteTracker, TRACKER_DEFAULTS } from '../src/core/progress';
import { arrivalAhead, bannerText } from '../src/core/guidance';
import { HeadingFuser, SPEED_STILL } from '../src/core/orientation';
import { angleDiff, fitZoom, followPadding, PIN_TAG_PX } from '../src/core/camera';
import { cameraZoom, metresPerPixel, pickLabels, toPixels } from '../src/core/houseLabels';
import { destinationMarker } from '../src/core/marker';
import { bearingDeg, destination, distanceM } from '../src/core/loop';

// The owner's drive to 49 Bridge Road, replayed through the real navigation code with a realistic GPS:
// one fix a second, about 8 m of noise, a couple of 25 m jumps, a 3 s dropout, 40-60 km/h.
const h = makeHandler('tools/fake-backend/recorded', null, null);
const call = (path: string, body?: unknown, q = '') => h({ method: body ? 'POST' : 'GET', path, query: new URLSearchParams(q), headers: { authorization: `Bearer ${TEST_TOKEN}` }, body });
const dest = mapPhoton(call('/search', undefined, 'q=49 Bridge Road').json)[0].place; // 49 Bridge Road, with its street
const G_NAF = { lat: -21.16382192, lon: 149.19018121 };

const west: Route = { ...mapRoute(call('/route', { costing: 'auto', locations: [{ lat: -21.14, lon: 149.17 }, G_NAF] }).json), target: { ...dest } };
const E = { lat: west.shape[west.shape.length - 1][1], lon: west.shape[west.shape.length - 1][0] }; // the route end, in front of 49
const east: Route = (() => { // the same street driven the other way, from 680 m east
  const shape: [number, number][] = Array.from({ length: 8 }, (_, i) => { const p = i === 7 ? E : destination(E, 90, 680 - i * 680 / 7); return [p.lon, p.lat]; });
  return { distanceM: 680, timeS: 60, shape, maneuvers: [{ text: 'Drive west on Bridge Road.', type: 1, lengthM: 680, timeS: 60, shapeStart: 0, shapeEnd: 7 }, { text: 'You have arrived at your destination.', type: 4, lengthM: 0, timeS: 0, shapeStart: 7, shapeEnd: 7 }], target: { ...dest } };
})();

function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
const W = 411, H = 890, TOP = 140, BOTTOM = 110; // a phone: dp

interface Fix { s: number; state: string; banner: string; trueToEndM: number; arrivedAlongM: number | null; heading: number; routeBearing: number; pinOk: boolean; zoom: number }
function drive(route: Route, kmh: number, seed: number): Fix[] {
  const r = rng(seed), v = kmh / 3.6, total = route.distanceM, a = route.shape[0], b = route.shape[route.shape.length - 1];
  const A = { lat: a[1], lon: a[0] }, B = { lat: b[1], lon: b[0] }, course = bearingDeg(A, B);
  const tracker = new RouteTracker(route, TRACKER_DEFAULTS.drive), fuser = new HeadingFuser(), pin = destinationMarker(route.shape, dest)!;
  const noisy = (p: { lat: number; lon: number }) => { const n = () => Math.max(-8, Math.min(8, gauss(r) * 4)); return destination(destination(p, 90, n()), 0, n()); };
  const out: Fix[] = [], jumpAt = new Set([Math.round(300 / v), Math.round((total - 60) / v)]), dropFrom = Math.round((total - 150) / v);
  for (let sec = 1; sec * v < total + 120; sec++) {
    if (sec > dropFrom && sec <= dropFrom + 3) continue; // 3 s with no fix
    const s = v * sec, truth = destination(A, course, s);
    let p = noisy(truth); if (jumpAt.has(sec)) p = destination(p, course + 90, 25); // one wild fix, 25 m to the side
    const t = 1_000_000 + sec * 1000;
    fuser.onGps((course + gauss(r) * 5 + 360) % 360, v + gauss(r) * 0.3, t); fuser.onCompass(null as never, 0, t);
    const hd = fuser.read(t).heading, prog = tracker.update(p, t, v + gauss(r) * 0.3, hd);
    const shown = prog.state === 'on' ? prog.snapped : p, base = cameraZoom(16.5, prog.remainingM);
    const z = fitZoom(base, shown, pin, hd, W, H, TOP, BOTTOM), o = toPixels(pin, shown, z, hd), top = followPadding(H).top, puckY = top + (H - top) / 2, X = W / 2 + o.x, Y = puckY + o.y;
    const pinOk = X - PIN_TAG_PX / 2 >= 8 && X + PIN_TAG_PX / 2 <= W - 8 && Y - PIN_TAG_PX >= TOP && Y <= H - BOTTOM;
    out.push({ s, state: prog.state, banner: prog.next ? bannerText(prog.next, prog.distToNextM) : '', trueToEndM: Math.max(0, total - s), arrivedAlongM: prog.state === 'arrived' ? s : null, heading: hd, routeBearing: course, pinOk, zoom: z });
    if (prog.state === 'arrived') break;
  }
  return out;
}
const cases = [40, 50, 60].flatMap((kmh) => Array.from({ length: 12 }, (_, i) => ({ kmh, seed: 1000 * kmh + i })));

for (const [name, route] of [['from the west, numbers counting down', west], ['from the east, numbers counting up', east]] as const) {
  describe(`49 Bridge Road ${name}`, () => {
    const runs = cases.map((c) => ({ ...c, fixes: drive(route, c.kmh, c.seed) }));
    const total = route.distanceM;
    it('is never called off route and never sent to turn round', () => { for (const x of runs) expect(x.fixes.filter((f) => f.state === 'off'), `${x.kmh} km/h seed ${x.seed}`).toEqual([]); });
    it('says "Destination in ..." until within 30 m, and "arrived" only at the real arrival', () => {
      for (const x of runs) for (const f of x.fixes) {
        if (f.state === 'arrived') continue;
        if (f.trueToEndM > 45) expect(f.banner, `${x.kmh} km/h seed ${x.seed} at ${Math.round(f.s)} m`).toMatch(/^Destination in \d+ m$|^Destination in [\d.]+ km$|^Drive /);
        expect(f.banner).not.toMatch(/arrived/i);
      }
    });
    it('arrives at 49, not at the neighbour before it (47 / 51 are 20-24 m either side)', () => {
      for (const x of runs) {
        const arr = x.fixes.find((f) => f.state === 'arrived');
        expect(arr, `${x.kmh} km/h seed ${x.seed}: never arrived`).toBeTruthy();
        expect(arr!.s, `${x.kmh} km/h seed ${x.seed}`).toBeGreaterThanOrEqual(total - 16); expect(arr!.s, `${x.kmh} km/h seed ${x.seed}`).toBeLessThanOrEqual(total + 40);
        expect(x.fixes.filter((f) => f.state === 'arrived')).toHaveLength(1);
      }
    });
    it('keeps the pin in view from 200 m out, clear of the edges and panels', () => {
      for (const x of runs) for (const f of x.fixes) if (f.trueToEndM <= 200 && f.s <= total + 20) expect(f.pinOk, `${x.kmh} km/h seed ${x.seed} at ${Math.round(f.trueToEndM)} m to go`).toBe(true);
    });
    it('the map heading stays on the road, never behind, through the noise', () => {
      for (const x of runs) for (const f of x.fixes.slice(5)) expect(Math.abs(angleDiff(f.heading, f.routeBearing)), `${x.kmh} km/h seed ${x.seed}`).toBeLessThan(30);
    });
  });
}

describe('the house numbers along the approach', () => {
  // 51 is 20 m west of 49, 47 is 24 m east of it (G-NAF, at the frontage)
  const row = [{ hn: '51', ...destination(E, 270, 20) }, { hn: '49', ...E }, { hn: '47', ...destination(E, 90, 24) }];
  const ahead = (me: { lat: number; lon: number }, bearing: number) => pickLabels(row, me, 18, bearing, W, H).sort((a, b) => a.y - b.y).map((p) => p.hn); // first = furthest up the screen = furthest ahead
  it('from the west (heading east) they count down: 47 is furthest ahead, then 49, then 51', () => expect(ahead(destination(E, 270, 60), 90)).toEqual(['47', '49', '51']));
  it('from the east (heading west) they count up: 51 is furthest ahead, then 49, then 47', () => expect(ahead(destination(E, 90, 60), 270)).toEqual(['51', '49', '47']));
});

describe('standing still at the end with a noisy GPS', () => {
  it('the map does not spin or flip behind: bad GPS course and speed, a steady compass', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const r = rng(seed), f = new HeadingFuser(), road = 90;
      for (let i = 0; i < 6; i++) f.onGps(road + gauss(r) * 3, 13, 1000 + i * 1000); // arriving at speed
      let worst = 0;
      for (let t = 7000; t < 47000; t += 100) { // 40 s stopped: 10 compass samples a second, a GPS fix a second with a wild course and a little speed
        f.onCompass((road + gauss(r) * 3 + 360) % 360, 3, t);
        if (t % 1000 === 0) f.onGps(r() * 360, r() * 0.8, t);
        worst = Math.max(worst, Math.abs(angleDiff(f.read(t).heading, road)));
      }
      expect(worst, `seed ${seed}`).toBeLessThan(25);
      expect(SPEED_STILL).toBeGreaterThan(0.8);
    }
  });
  it('the distance maths used here agree with the route: 34 m from the G-NAF point to the route end', () => expect(Math.round(distanceM(E, G_NAF))).toBe(34));
});
void metresPerPixel;
