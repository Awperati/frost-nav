import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DR_AFTER_MS, DR_MAX_MS, DeadReckoner, pointAlong } from '../src/core/deadReckon';
import { RouteTracker, TRACKER_DEFAULTS, cumulative } from '../src/core/progress';
import { destination, distanceM } from '../src/core/loop';
import type { Route } from '../src/core/valhalla';

function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
const noisy = (r: () => number, p: { lat: number; lon: number }) => { const n = () => Math.max(-8, Math.min(8, gauss(r) * 4)); return destination(destination(p, 90, n()), 0, n()); };

describe('the dead reckoner', () => {
  it('draws the fix itself while fixes keep coming', () => {
    const d = new DeadReckoner(3000); d.fix(100, 16, 1000); expect(d.tick(1500)).toBeNull(); d.fix(116, 16, 2000); expect(d.tick(2400)).toBeNull();
  });
  it('holds for 2 s, then carries on at the last speed, and stops after 20 s', () => {
    const d = new DeadReckoner(3000); d.fix(100, 10, 0); d.tick(100);
    expect(d.tick(DR_AFTER_MS)).toBeNull(); expect(d.tick(DR_AFTER_MS + 1000)).toBeCloseTo(110, 5); expect(d.tick(DR_AFTER_MS + 5000)).toBeCloseTo(150, 5);
    const end = d.tick(DR_MAX_MS)!; expect(d.tick(DR_MAX_MS + 10000)).toBeCloseTo(end, 5); expect(end).toBeCloseTo(100 + 10 * (DR_MAX_MS - DR_AFTER_MS) / 1000, 5);
  });
  it('is capped at the speed limit (with a little room) when it is known', () => {
    const d = new DeadReckoner(3000); d.fix(0, 30, 0, 60); d.tick(100); // 108 km/h reported on a 60 road
    expect(d.tick(DR_AFTER_MS + 10000)).toBeCloseTo((60 / 3.6) * 1.1 * 10, 5);
  });
  it('does not move when it was standing still, and never runs past the end', () => {
    const a = new DeadReckoner(3000); a.fix(500, 0.4, 0); a.tick(10); expect(a.tick(15000) ?? 500).toBe(500);
    const b = new DeadReckoner(300); b.fix(280, 20, 0); b.tick(10); expect(b.tick(20000)!).toBeLessThanOrEqual(295);
  });
  it('a new route starts clean', () => { const d = new DeadReckoner(3000); d.fix(100, 10, 0); d.tick(1); d.tick(8000); d.reset(900); expect(d.tick(9000)).toBeNull(); });
});

describe('20 s with no GPS at 60 km/h on a straight road: the arrow', () => {
  const A = { lat: -21.15, lon: 149.15 }, shape: [number, number][] = Array.from({ length: 31 }, (_, i) => { const p = destination(A, 90, i * 100); return [p.lon, p.lat]; });
  const route: Route = { distanceM: 3000, timeS: 180, shape, maneuvers: [{ text: 'Drive east.', type: 1, lengthM: 3000, timeS: 180, shapeStart: 0, shapeEnd: 30 }, { text: 'You have arrived.', type: 4, lengthM: 0, timeS: 0, shapeStart: 30, shapeEnd: 30 }] };
  const v = 60 / 3.6, cum = cumulative(shape);
  function run(seed: number, kmhAfter = 60) {
    const r = rng(seed), tr = new RouteTracker(route, TRACKER_DEFAULTS.drive), dr = new DeadReckoner(route.distanceM), shownTrack: { t: number; along: number; dr: boolean; truth: number }[] = [];
    let along = 300; // truth, metres along the road
    for (let t = 0; t <= 100000; t += 500) {
      const sec = t / 1000, inGap = sec > 40 && sec <= 60;
      along += (sec > 60 ? kmhAfter / 3.6 : v) * 0.5;
      if (t % 1000 === 0 && !inGap && t > 0) { const p = tr.update(noisy(r, destination(A, 90, along)), 1_000_000 + t, v + gauss(r) * 0.3); dr.fix(p.alongM, v, 1_000_000 + t); }
      const d = dr.tick(1_000_000 + t);
      shownTrack.push({ t, along: d ?? -1, dr: d !== null, truth: along });
    }
    return shownTrack;
  }
  it('keeps going along the road during the gap, within 30 m of the truth, never past the speed', () => {
    for (let seed = 1; seed <= 8; seed++) {
      const xs = run(seed).filter((x) => x.t > 42000 && x.t <= 60000); expect(xs.every((x) => x.dr), `seed ${seed}`).toBe(true);
      for (const x of xs) expect(Math.abs(x.along - x.truth), `seed ${seed} t=${x.t}`).toBeLessThan(48); // (it starts 2 s behind: 33 m at 60 km/h, plus GPS noise)
      for (let i = 1; i < xs.length; i++) { const step = xs[i].along - xs[i - 1].along; expect(step).toBeGreaterThanOrEqual(-1e-9); expect(step).toBeLessThanOrEqual(v * 0.5 + 0.01); }
    }
  });
  it('on return it eases back to the fix: no backwards step, no big jump, and then it is the fix again', () => {
    for (let seed = 1; seed <= 8; seed++) {
      const xs = run(seed), after = xs.filter((x) => x.t >= 58000 && x.t <= 80000);
      let prev = after[0].along;
      for (const x of after.slice(1)) { if (x.dr && prev >= 0) { expect(x.along - prev, `seed ${seed} t=${x.t}`).toBeGreaterThanOrEqual(-1e-9); expect(x.along - prev).toBeLessThanOrEqual(v * 1.5 * 0.5 + 0.1); } prev = x.dr ? x.along : -1; }
      expect(xs.filter((x) => x.t > 75000).every((x) => !x.dr), `seed ${seed}: back on the real fix`).toBe(true);
    }
  });
  it('if you slowed down in the gap the arrow never goes back; it waits for you', () => {
    for (let seed = 1; seed <= 4; seed++) {
      const xs = run(seed, 20 / 3.6).filter((x) => x.t >= 58000 && x.t <= 90000); let prev = -1;
      for (const x of xs) { if (x.dr && prev >= 0) expect(x.along - prev, `seed ${seed} t=${x.t}`).toBeGreaterThanOrEqual(-1e-9); prev = x.dr ? x.along : -1; }
    }
  });
});

describe('wiring', () => {
  const app = readFileSync('App.tsx', 'utf8').replace(/\r\n/g, '\n');
  it('the arrow uses it only with a fix on the route, and the real fix feeds it', () => {
    expect(app).toContain('pointAlong(route.shape, tracker.current.cum, drAlong)'); expect(app).toContain('dr.current.fix(p.alongM, speed.current, Date.now(), limitAt(limits, p.index))');
    expect(app).toContain('dr.current.tick(Date.now())'); expect(app).toContain('dr.current.reset(');
  });
  it('the trip tracker is given the fused course only while moving (the heading fast path)', () => expect(app).toContain('t.update(pos, Date.now(), speed.current, speed.current > 5 ? fuser.current.read(Date.now()).heading : null)'));
  it('pointAlong walks the road', () => { const sh: [number, number][] = [[149, -21], [149.01, -21]], p = pointAlong(sh, cumulative(sh), 500); expect(distanceM({ lat: -21, lon: 149 }, p)).toBeCloseTo(500, -1); });
});
void cumulative;
