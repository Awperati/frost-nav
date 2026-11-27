import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EARLY_M, earlyWarning, nextPrompt, continuePrompt } from '../src/core/guidance';
import { CARD_MOVE_OFF_M, movedOff } from '../src/core/arrival';
import { MAX_SPEED_MS, SpeedFilter } from '../src/core/fixSpeed';
import { mapRoute, type Maneuver } from '../src/core/valhalla';
import { destination } from '../src/core/loop';
import { overLimit } from '../src/core/progress';

const app = readFileSync('App.tsx', 'utf8').replace(/\r\n/g, '\n');
const real = JSON.parse(readFileSync('tests/fixtures/valhalla-motorway-maneuvers.json', 'utf8')) as Record<string, any[]>;
const man = (m: any): Maneuver => mapRoute({ trip: { status: 0, summary: { length: 1, time: 1 }, legs: [{ shape: '??', maneuvers: [{ ...m, begin_shape_index: 0, end_shape_index: 1 }] }] } }).maneuvers[0];
const exit66 = man(real['bne-gc'].find((m) => /exit 66/.test(m.instruction))), turn: Maneuver = { text: 'Turn left onto Gold Street.', type: 15, lengthM: 0, timeS: 0, shapeStart: 7, shapeEnd: 8 };

describe('the arrival card', () => {
  it('stays until you tap Done, start another trip, or drive off 150 m: no timer', () => {
    expect(app).not.toMatch(/setTimeout\(\(\) => setArrivedCard\(null\)/); expect(app).toContain('setArrivedCard({ label, trip, note: roadEndsNote(route), place: dest, at: posRef.current ?? pos })');
    expect(app).toContain('movedOff(arrivedCard.at, pos)'); expect(app).toContain("accessibilityLabel=\"Done\""); expect(app).toContain('if (route) { setArrivedCard(null);');
  });
  it('driving off: 20 m of GPS wobble keeps it, 150 m closes it', () => {
    const at = { lat: -21.14, lon: 149.17 }; expect(CARD_MOVE_OFF_M).toBe(150);
    expect(movedOff(at, destination(at, 40, 20))).toBe(false); expect(movedOff(at, destination(at, 200, 149))).toBe(false); expect(movedOff(at, destination(at, 200, 151))).toBe(true); expect(movedOff(at, at)).toBe(false);
  });
});

describe('motorway early warning at 2 km', () => {
  it('speed 90 km/h or more: 2 km out the voice says "In 2 kilometres, ..." for any turn, once', () => {
    const said = new Set<string>(), v = 100 / 3.6;
    expect(EARLY_M).toBe(2000); expect(earlyWarning(turn, 25)).toBe(true); expect(earlyWarning(turn, 24.9)).toBe(false);
    expect(nextPrompt(turn, 2100, v, said, null, 99)).toBeNull();
    expect(nextPrompt(turn, 1990, v, said, null, 99)).toEqual({ at: 'early', text: 'In 2 kilometres, turn left onto Gold Street.' });
    expect(nextPrompt(turn, 1900, v, said, null, 99)).toBeNull(); // not again
    expect(nextPrompt(turn, 790, v, said, null, 99)!.at).toBe('far'); // then the usual far, near, now
  });
  it('a motorway ramp, exit or fork: early at 60 km/h and more, from the real Valhalla steps', () => {
    for (const list of ['bne-gc', 'syd-m5']) for (const raw of real[list]) { const m = man(raw); expect(earlyWarning(m, 17)).toBe(true); expect(earlyWarning(m, 12)).toBe(false); }
    const p = nextPrompt(exit66, 1900, 100 / 3.6, new Set(), null, 99); expect(p).toEqual({ at: 'early', text: 'In 1.9 kilometres, keep left to take exit 66 onto 10 toward Southport, Sea World.' });
    expect(nextPrompt(exit66, 1900, 12, new Set(), null, 99)).toBeNull();
  });
  it('under that nothing changes: a 60 km/h town turn is not called 2 km out', () => {
    expect(nextPrompt(turn, 1900, 60 / 3.6, new Set(), null, 99)).toBeNull(); expect(nextPrompt(turn, 1900, 80 / 3.6, new Set(), null, 99)).toBeNull(); expect(nextPrompt(turn, 700, 60 / 3.6, new Set(), null, 99)!.at).toBe('far');
  });
  it('after "Continue for 5 kilometres" the early call comes at 2 km, with 4 s kept between prompts', () => {
    const said = new Set<string>(); expect(continuePrompt(turn, 5000, said, 99)!.text).toBe('Continue for 5 kilometres');
    expect(nextPrompt(turn, 1990, 100 / 3.6, said, null, 2)).toBeNull(); expect(nextPrompt(turn, 1960, 100 / 3.6, said, null, 6)!.at).toBe('early');
  });
});

describe('a GPS jump does not reach the sign', () => {
  const at = { lat: -21.14, lon: 149.17 }; const fix = (i: number, d = 0) => ({ ...destination(at, 0, d), t: 1_000_000 + i * 1000 });
  it('a reading over 250 km/h is thrown away, the last speed stays', () => {
    const f = new SpeedFilter(); for (let i = 0; i < 5; i++) f.next(27, fix(i, i * 27)); // steady 97 km/h
    expect(MAX_SPEED_MS).toBe(70); expect(f.next(61.1, fix(5, 5 * 27 + 61))).toBeCloseTo(27, 0); // one 220 km/h reading: the 97 km/h stays
    const g = new SpeedFilter(); g.next(20, fix(0)); expect(g.next(300, fix(1))).toBe(20);
  });
  it('a worked-out jump from two far-apart fixes is capped the same way', () => {
    const f = new SpeedFilter(); f.next(null, fix(0)); expect(f.next(null, fix(1, 10))).toBeCloseTo(10, 0); // 10 m in a second = 36 km/h
    expect(f.next(null, fix(2, 10 + 250))).toBeCloseTo(10, 0); // 250 m in 1 s = 900 km/h: not shown
    expect(f.next(null, fix(3, 10 + 250 + 10))).toBeCloseTo(10, 0); // back to normal
  });
  it('a real rise is followed within a few seconds; braking is followed at once; a fresh start has no memory', () => {
    const f = new SpeedFilter(); f.next(0, fix(0)); const seen = [1, 2, 3, 4, 5].map((i) => f.next(25, fix(i)));
    expect(seen).toEqual([0, 11, 22, 25, 25]); expect(f.next(5, fix(6))).toBe(5); f.reset(); expect(f.next(null, fix(7))).toBe(0); expect(new SpeedFilter().next(27, fix(0))).toBe(27); // the first reading is taken as it is
  });
  it('the sign never flashes red for a glitch: 60 limit, steady 55, one 220 km/h reading', () => {
    const f = new SpeedFilter(); const kmh: number[] = []; [15.3, 15.3, 61.1, 15.3, 15.3].forEach((v, i) => kmh.push(Math.round(f.next(v, fix(i, i * 15)) * 3.6)));
    expect(kmh.every((k) => !overLimit(k, 60))).toBe(true); expect(Math.max(...kmh)).toBeLessThan(71);
  });
  it('is wired', () => { expect(app).toContain('speed.current = speedFilter.current.next(l.coords.speed, fix);'); });
});

import { RouteTracker, TRACKER_DEFAULTS, cumulative } from '../src/core/progress';
import { pointAlong } from '../src/core/deadReckon';
describe('a replay on the long Sams Road leg (2.8 km, Mater route)', () => {
  const mater = JSON.parse(readFileSync('tests/fixtures/mackay-drive-mater.json', 'utf8')), cum = cumulative(mater.shape);
  const sams = mater.maneuvers.find((m: Maneuver) => m.text.startsWith('Turn left onto Sams Road')) as Maneuver;
  function drive(kmh: number) {
    const tr = new RouteTracker(mater, TRACKER_DEFAULTS.drive), said = new Set<string>(), v = kmh / 3.6, out: { sec: number; at: string; text: string }[] = []; let last = -99;
    for (let sec = 0; cum[sams.shapeStart] - 200 + v * sec < cum[sams.shapeStart + 104] + 5; sec++) {
      const p = tr.update(pointAlong(mater.shape, cum, cum[sams.shapeStart] - 200 + v * sec), 1_000_000 + sec * 1000, v); if (!p.next) continue;
      const pr = nextPrompt(p.next, p.distToNextM, v, said, p.then, sec - last) ?? continuePrompt(p.next, p.distToNextM, said, sec - last); if (pr) { last = sec; out.push({ sec, at: pr.at, text: pr.text }); }
    }
    return out;
  }
  it('at 100 km/h: "Continue", then one "In 2 kilometres" call, far, near, now', () => {
    const o = drive(100), after = o.slice(o.findIndex((x) => /^Continue for/.test(x.text)) + 1);
    expect(after.map((x) => x.at)).toEqual(['early', 'far', 'near', 'now']); expect(after[0].text).toMatch(/^In (2|1\.9) kilometres, turn left onto Willetts Road/);
    for (let i = 1; i < o.length; i++) expect(o[i].sec - o[i - 1].sec).toBeGreaterThanOrEqual(o[i].at === 'now' ? 1 : 4);
  });
  it('at 70 km/h (a plain road): no early call, as before', () => { const o = drive(70); expect(o.some((x) => x.at === 'early')).toBe(false); expect(o.filter((x) => /^Continue for/.test(x.text))).toHaveLength(1); });
});
