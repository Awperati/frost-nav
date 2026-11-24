import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RouteTracker, TRACKER_DEFAULTS, cumulative } from '../src/core/progress';
import { CONTINUE_MIN_M, bannerText, continuePrompt, nextPrompt, roundaboutExitText } from '../src/core/guidance';
import { pointAlong } from '../src/core/deadReckon';
import { HeadingFuser } from '../src/core/orientation';
import { angleDiff } from '../src/core/camera';
import { destination } from '../src/core/loop';
import type { Maneuver, Route } from '../src/core/valhalla';

function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
const mater: Route = JSON.parse(readFileSync('tests/fixtures/mackay-drive-mater.json', 'utf8')), cum = cumulative(mater.shape);

/** Drive part of the route (metres along) with a noisy 1 Hz GPS; what the banner said and what was spoken, in order. */
function replay(fromS: number, toS: number, kmh: number, seed: number) {
  const r = rng(seed), v = kmh / 3.6, tr = new RouteTracker(mater, TRACKER_DEFAULTS.drive), said = new Set<string>(), spoken: { sec: number; at: string; text: string }[] = [], banners: string[] = []; let last = -99;
  const noise = (p: { lat: number; lon: number }) => destination(destination(p, 90, Math.max(-6, Math.min(6, gauss(r) * 3))), 0, Math.max(-6, Math.min(6, gauss(r) * 3)));
  for (let sec = 0; fromS + v * sec < toS; sec++) {
    const p = tr.update(noise(pointAlong(mater.shape, cum, fromS + v * sec)), 1_000_000 + sec * 1000, v);
    if (!p.next) continue;
    const b = bannerText(p.next, p.distToNextM, mater.maneuvers[mater.maneuvers.indexOf(p.next) - 1]); if (banners[banners.length - 1] !== b) banners.push(b);
    const since = sec - last, pr = nextPrompt(p.next, p.distToNextM, v, said, p.then, since) ?? continuePrompt(p.next, p.distToNextM, said, since);
    if (pr) { last = sec; spoken.push({ sec, at: pr.at, text: pr.text }); }
  }
  return { spoken, banners };
}

describe('roundabouts', () => {
  const enters = mater.maneuvers.filter((m) => m.type === 26);
  it('the real Valhalla route has two roundabouts: 3rd exit, then 2nd exit', () => expect(enters.map((m) => /(\d)\w\w exit/.exec(m.text)![1])).toEqual(['3', '2']));
  const runs = [1, 2, 3, 4, 5].map((seed) => replay(cum[73] - 350, cum[140] + 60, 40, seed));
  it('the banner names the exit on the way in and keeps the number while you are inside', () => {
    for (const x of runs) {
      expect(x.banners).toContain('Enter the roundabout and take the 3rd exit onto Victoria Street.'); expect(x.banners).toContain('Take the 3rd exit onto Victoria Street.');
      expect(x.banners).toContain('Enter the roundabout and take the 2nd exit onto Victoria Street.'); expect(x.banners).toContain('Take the 2nd exit onto Victoria Street.');
      expect(x.banners.some((b) => b.startsWith('Exit the roundabout'))).toBe(false); // (the bare words, without the number, are never on the big line while inside)
    }
  });
  it('the voice says the exit number on the approach and never "then exit the roundabout"', () => {
    for (const x of runs) {
      expect(x.spoken.some((s) => /3rd exit/.test(s.text))).toBe(true); expect(x.spoken.some((s) => /2nd exit/.test(s.text))).toBe(true);
      expect(x.spoken.some((s) => /then exit the roundabout/i.test(s.text))).toBe(false);
      for (let i = 1; i < x.spoken.length; i++) expect(x.spoken[i].sec - x.spoken[i - 1].sec, x.spoken[i].text).toBeGreaterThanOrEqual(x.spoken[i].at === 'now' ? 1 : 4);
    }
  });
  it('the exit text only borrows the number from a roundabout entry, and leaves other turns alone', () => {
    const enter = enters[0], exit = mater.maneuvers[mater.maneuvers.indexOf(enter) + 1];
    expect(roundaboutExitText(exit, enter)).toBe('Take the 3rd exit onto Victoria Street.'); expect(roundaboutExitText(exit, null)).toBe('Exit the roundabout onto Victoria Street.');
    expect(roundaboutExitText({ type: 15, text: 'Turn left.' }, enter)).toBe('Turn left.');
  });
  it('the arrow follows the course around a 18 m roundabout at 20 km/h (turning 17 degrees a second)', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const r = rng(seed), f = new HeadingFuser(), c = { lat: -21.15, lon: 149.18 }, R = 18, v = 20 / 3.6; let worst = 0;
      for (let sec = 0; sec < 40; sec++) {
        const ang = (v / R) * sec * (180 / Math.PI), course = (ang + 90) % 360; // anticlockwise-free: clockwise circle, tangent = angle + 90
        f.onGps((course + gauss(r) * 5 + 360) % 360, v, 1000 + sec * 1000);
        if (sec > 3) worst = Math.max(worst, Math.abs(angleDiff(f.read(1000 + sec * 1000).heading, course)));
      }
      void c; void destination;
      expect(worst, `seed ${seed}`).toBeLessThan(30);
    }
  });
});

describe('a long straight road', () => {
  const man = (name: string) => mater.maneuvers.find((m) => m.text.startsWith(name))!;
  const sams = man('Turn left onto Sams Road'); // 2.8 km straight after it
  it('unit: a stretch of 2 km or more gets one "Continue for X kilometres"; shorter ones none; not on top of another prompt', () => {
    const m: Maneuver = { text: 'Turn left.', type: 15, lengthM: 0, timeS: 0, shapeStart: 9, shapeEnd: 10 }, said = new Set<string>();
    expect(CONTINUE_MIN_M).toBe(2000); expect(continuePrompt(m, 1900, said)).toBeNull();
    expect(continuePrompt(m, 2774, said, 2)).toBeNull(); // too soon after the last thing said: not marked
    expect(continuePrompt(m, 2774, said, 9)).toEqual({ at: 'far', text: 'Continue for 2.8 kilometres' });
    expect(continuePrompt(m, 2700, said, 99)).toBeNull(); expect(continuePrompt(m, 2000, new Set(), undefined)!.text).toBe('Continue for 2 kilometres');
  });
  it('driving the 2.8 km at 80 km/h with a noisy GPS: one "Continue for", then only the turn\'s own far/near/now, no repeats', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const x = replay(cum[sams.shapeStart] - 200, cum[sams.shapeStart + 104] + 5, 80, seed); // the turn onto Sams Road, then 2.8 km to the next turn
      const cont = x.spoken.filter((s) => /^Continue for/.test(s.text)); expect(cont, `seed ${seed}`).toHaveLength(1); expect(cont[0].text).toMatch(/^Continue for 2\.[78] kilometres$/);
      const after = x.spoken.slice(x.spoken.findIndex((s) => /^Continue for/.test(s.text)) + 1).map((s) => s.text); // the 2.7 km itself, after the "Continue"
      expect(after.length, `seed ${seed}: ${after.join(' | ')}`).toBeLessThanOrEqual(3); expect(after[0], `seed ${seed}`).toMatch(/^In \d+ metres, turn left onto Willetts Road/); // one far call, then near and now: nothing in between
      for (let i = 1; i < x.spoken.length; i++) expect(x.spoken[i].sec - x.spoken[i - 1].sec).toBeGreaterThanOrEqual(x.spoken[i].at === 'now' ? 1 : 4);
    }
  });
  it('is wired: the app asks for it after the turn prompt', () => expect(readFileSync('App.tsx', 'utf8').replace(/\r\n/g, '\n')).toContain('?? continuePrompt(p.next, p.distToNextM, said.current, since)'));
});
