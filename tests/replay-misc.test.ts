import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RouteTracker, TRACKER_DEFAULTS, cumulative } from '../src/core/progress';
import { buildRouteRequest, type Route } from '../src/core/valhalla';
import { RerouteGate } from '../src/core/failure';
import { bearingDeg, destination, distanceM } from '../src/core/loop';
import { nextPrompt } from '../src/core/guidance';
import { makeHandler, TEST_TOKEN } from '../tools/fake-backend/handler';
import { mapRoute } from '../src/core/valhalla';

// More replays through the real navigation code, with a realistic GPS (1 Hz, 8 m noise).
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
const noisy = (r: () => number, p: { lat: number; lon: number }) => { const n = () => Math.max(-8, Math.min(8, gauss(r) * 4)); return destination(destination(p, 90, n()), 0, n()); };
const pointAt = (shape: [number, number][], cum: number[], s: number) => { // the point s metres along a route
  let i = 1; while (i < cum.length - 1 && cum[i] < s) i++;
  const f = Math.max(0, Math.min(1, (s - cum[i - 1]) / Math.max(1e-9, cum[i] - cum[i - 1])));
  return { lat: shape[i - 1][1] + (shape[i][1] - shape[i - 1][1]) * f, lon: shape[i - 1][0] + (shape[i][0] - shape[i - 1][0]) * f };
};
const mater: Route = JSON.parse(readFileSync('tests/fixtures/mackay-drive-mater.json', 'utf8'));
const KMH = 50, V = KMH / 3.6;

for (const [road, maxS] of [['Sams Road', 8], ['Willetts Road', 5]] as const) describe(`a missed left turn onto ${road} (driving straight on at 50 km/h)`, () => {
  const turn = mater.maneuvers.find((m) => m.text.startsWith(`Turn left onto ${road}`))!;
  const cum = cumulative(mater.shape), turnS = cum[turn.shapeStart], P = pointAt(mater.shape, cum, turnS);
  const before = pointAt(mater.shape, cum, turnS - 80), course = bearingDeg(before, P); // straight on = the way the road was heading
  const truthAt = (s: number) => (s <= turnS ? pointAt(mater.shape, cum, s) : destination(P, course, s - turnS));
  const forward = (from: { lat: number; lon: number }): Route => { // the kind of route a good router gives from here: carry on, then turn left onto the next road
    const a = destination(from, course, 350), b = destination(a, course - 90, 600);
    return { distanceM: 950, timeS: 80, shape: [[from.lon, from.lat], [a.lon, a.lat], [b.lon, b.lat]], maneuvers: [{ text: 'Drive on.', type: 1, lengthM: 350, timeS: 25, shapeStart: 0, shapeEnd: 1 }, { text: 'Turn left.', type: 15, lengthM: 600, timeS: 40, shapeStart: 1, shapeEnd: 2 }, { text: 'You have arrived.', type: 4, lengthM: 0, timeS: 0, shapeStart: 2, shapeEnd: 2 }] };
  };
  function run(seed: number) {
    const r = rng(seed), gate = new RerouteGate(); let tracker = new RouteTracker(mater, TRACKER_DEFAULTS.drive), fresh: Route | null = null;
    let offAtM: number | null = null, offAtS: number | null = null, starts = 0, readyAt = Infinity, newRouteFrom = 0; const states: string[] = [];
    let newTruth: ((s: number) => { lat: number; lon: number }) | null = null, offFixesAfterNew = 0, backUturns = 0;
    const start = turnS - 300;
    for (let sec = 0; sec < 90; sec++) {
      const s = start + V * sec, t = 1_000_000 + sec * 1000;
      const truth = newTruth ? newTruth(s) : truthAt(s), p = noisy(r, truth);
      if (fresh && t >= readyAt) { tracker = new RouteTracker(fresh, TRACKER_DEFAULTS.drive); gate.done(t, true); newRouteFrom = s; const f = fresh; const fc = cumulative(f.shape); newTruth = (ss) => pointAt(f.shape, fc, Math.min(f.distanceM, 30 + (ss - newRouteFrom))); fresh = null; readyAt = Infinity; }
      const a = truthAt(Math.max(start, s - 5)), z = truthAt(s + 5), brg = newTruth ? bearingDeg(newTruth(s - 5), newTruth(s + 5)) : bearingDeg(a, z); const prog = tracker.update(p, t, V + gauss(r) * 0.3, (brg + gauss(r) * 5 + 360) % 360); states.push(prog.state);
      if (newTruth && prog.state === 'off') offFixesAfterNew++;
      if (prog.state === 'off' && offAtM === null) { offAtM = s - turnS; offAtS = sec - Math.ceil((turnS - start) / V); }
      if (prog.state === 'off' && gate.canStart(t)) { gate.start(); starts++; readyAt = t + 2000; fresh = forward(p); }
      if (newTruth && prog.state === 'arrived') break;
    }
    void backUturns;
    return { offAtM, offAtS, starts, offFixesAfterNew, states };
  }
  const runs = Array.from({ length: 16 }, (_, i) => run(500 + i));
  it('is called off route after passing the turn, not before 25 m past it, and within a few seconds (Sams Road is only a 28 degree bend: 5-7 s, 75-103 m past; Willetts Road is a 90 degree turn)', () => {
    if (process.env.REPLAY_VERBOSE) console.log('off route at m past the turn:', runs.map((x) => Math.round(x.offAtM!)).join(' '), '| s after the turn:', runs.map((x) => x.offAtS).join(' '));
    for (const x of runs) { expect(x.offAtM, 'never off').not.toBeNull(); expect(x.offAtM!).toBeGreaterThanOrEqual(25); expect(x.offAtS!).toBeLessThanOrEqual(maxS); }
  });
  it('asks for one new route, not a storm of them, and the new route is followed without being called off again', () => {
    for (const x of runs) { expect(x.starts).toBe(1); expect(x.offFixesAfterNew).toBe(0); }
  });
  it('a reroute while moving tells the router which way you are heading, so it does not start with a U-turn', () => {
    const loc = (buildRouteRequest([{ ...P, heading: 91.4 }, { lat: -21.1, lon: 149.2 }], 'drive').locations as any[])[0];
    expect(loc).toMatchObject({ type: 'break', heading: 91, heading_tolerance: 60 });
    expect((buildRouteRequest([P, { lat: -21.1, lon: 149.2 }], 'drive').locations as any[])[0].heading).toBeUndefined(); // standing: no heading
    const app = readFileSync('App.tsx', 'utf8').replace(/\r\n/g, '\n'); expect(app).toContain('fetchRoute([speed.current > 3 ? { ...pos, heading } : pos,');
  });
});

describe('20 seconds with no GPS at 60 km/h on a straight road', () => {
  const A = { lat: -21.15, lon: 149.15 }, shape: [number, number][] = Array.from({ length: 31 }, (_, i) => { const p = destination(A, 90, i * 100); return [p.lon, p.lat]; });
  const route: Route = { distanceM: 3000, timeS: 180, shape, maneuvers: [{ text: 'Drive east.', type: 1, lengthM: 3000, timeS: 180, shapeStart: 0, shapeEnd: 30 }, { text: 'You have arrived.', type: 4, lengthM: 0, timeS: 0, shapeStart: 30, shapeEnd: 30 }] };
  const v = 60 / 3.6;
  it('holds while there is no fix, then picks up ahead of where it was: no off route, no step back', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const r = rng(seed), tr = new RouteTracker(route, TRACKER_DEFAULTS.drive); let lastAlong = -1, lastRemaining = Infinity, back = 0, off = 0, after: ReturnType<typeof tr.update> | null = null;
      for (let sec = 1; sec <= 100; sec++) {
        if (sec > 40 && sec <= 60) continue; // 20 s with nothing
        const prog = tr.update(noisy(r, destination(A, 90, 300 + v * sec)), 1_000_000 + sec * 1000, v + gauss(r) * 0.3);
        if (prog.state === 'off') off++;
        if (prog.alongM < lastAlong - 12) back++; // (12 m: GPS noise)
        if (prog.remainingM > lastRemaining + 1) back++; // the number on screen only counts down
        if (sec === 61) after = prog;
        lastAlong = prog.alongM; lastRemaining = prog.remainingM;
      }
      expect(off, `seed ${seed}`).toBe(0); expect(back, `seed ${seed}`).toBe(0);
      expect(Math.abs(after!.alongM - (300 + v * 61)), `seed ${seed}`).toBeLessThan(25); // the first fix back is believed at once
    }
  });
});

describe('what the voice says near a numbered address', () => {
  const west: Route = (() => { const h = makeHandler('tools/fake-backend/recorded', null, null); return mapRoute(h({ method: 'POST', path: '/route', query: new URLSearchParams(), headers: { authorization: `Bearer ${TEST_TOKEN}` }, body: { costing: 'auto', locations: [{ lat: -21.14, lon: 149.17 }, { lat: -21.16382192, lon: 149.19018121 }] } }).json); })();
  const arrive = west.maneuvers[west.maneuvers.length - 1];
  it('the "now" prompt at 25-40 m says the destination is ahead, not that you have arrived', () => {
    for (const [d, speed] of [[40, 20], [25, 14], [25, 9], [12, 5]]) expect(nextPrompt(arrive, d, speed, new Set())!.text, `${d} m at ${speed} m/s`).toBe('Your destination is ahead.');
    expect(nextPrompt(arrive, 40, 14, new Set())!.text).toBe('Your destination is in 40 metres'); // not yet the "now" distance at 50 km/h
    expect(nextPrompt(arrive, 300, 14, new Set())!.text).toBe('Your destination is in 300 metres');
  });
  it('through a whole drive, nothing is spoken about arriving before the real arrival', () => {
    const r = rng(7), tr = new RouteTracker({ ...west, target: { lat: -21.16382192, lon: 149.19018121, label: '49 Bridge Road', street: 'Bridge Road' } }, TRACKER_DEFAULTS.drive), said = new Set<string>(), spoken: { sec: number; text: string }[] = [];
    const cum = cumulative(west.shape), vv = 50 / 3.6; let arrivedAt = -1;
    for (let sec = 1; sec * vv < cum[cum.length - 1] + 100; sec++) {
      const prog = tr.update(noisy(r, pointAt(west.shape, cum, Math.min(cum[cum.length - 1] + 60, vv * sec))), 1_000_000 + sec * 1000, vv);
      if (prog.state === 'arrived') { arrivedAt = sec; spoken.push({ sec, text: 'You have arrived' }); break; }
      if (prog.next) { const pr = nextPrompt(prog.next, prog.distToNextM, vv, said, prog.then); if (pr) spoken.push({ sec, text: pr.text }); }
    }
    expect(arrivedAt).toBeGreaterThan(0);
    const early = spoken.filter((x) => x.sec < arrivedAt && /arrived/i.test(x.text)); expect(early).toEqual([]);
    expect(spoken.filter((x) => /destination/i.test(x.text)).length).toBeGreaterThan(0);
    expect(spoken[spoken.length - 1].text).toBe('You have arrived');
    void distanceM;
  });
});
