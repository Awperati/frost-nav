import { describe, expect, it } from 'vitest';
import { RunTracker, fmtKcal, fmtKm, totalM, turnPointM, type RunEvent } from '../src/core/run';
import { lineToString, parseRun, serializeRun } from '../src/core/runHistory';
import { destination } from '../src/core/loop';

const T0 = 5_000_000, START = { lat: -21.14, lon: 149.18 };
const fix = (m: number, sec: number, extra: object = {}) => ({ ...destination(START, 90, m), t: T0 + sec * 1000, accuracy: 5, ...extra });
/** Walk east at `v` m/s with a fix every second from `fromSec` to `toSec`; returns every event with the distance it came at. */
function walk(tr: RunTracker, v: number, fromSec: number, toSec: number) {
  const ev: { sec: number; e: RunEvent }[] = [];
  for (let s = fromSec; s <= toSec; s++) for (const e of tr.feed(fix(v * s, s))) ev.push({ sec: s, e });
  return ev;
}

describe('the ends of the slider', () => {
  it('0.5 km: turn at 250 m, done at 500 m, each once', () => {
    expect(turnPointM(500)).toBe(250); expect(totalM(500)).toBe(500);
    const tr = new RunTracker(500, 70, T0), ev = walk(tr, 3, 0, 220);
    expect(ev.map((x) => x.e)).toEqual(['turn', 'done']); expect(ev[0].sec).toBeGreaterThanOrEqual(84); expect(ev[0].sec).toBeLessThanOrEqual(85); expect(ev[1].sec).toBeGreaterThanOrEqual(167); expect(ev[1].sec).toBeLessThanOrEqual(168);
  });
  it('21 km (half marathon): turn at 10.5 km, done at 21 km; the clock and the numbers still read right at 1 h 45', () => {
    expect(turnPointM(21000)).toBe(10500); expect(totalM(21000)).toBe(21000);
    const tr = new RunTracker(21000, 70, T0), ev = walk(tr, 3.3, 0, 6500); // 3.3 m/s = 5:03 per km
    expect(ev.map((x) => x.e)).toEqual(['turn', 'done']); const st = tr.stats(T0 + 6500_000);
    expect(st.elapsedS).toBe(6500); expect(fmtKm(st.distM)).toMatch(/^21\.4[3-5] km$/); expect(Math.round(st.paceAvgSPerKm!)).toBe(303); expect(st.kcal).toBe(Math.round(70 * (st.distM / 1000) * 1.036));
    expect(tr.points.length).toBeGreaterThan(1000); // and the saved line is still small
    const rec = tr.summary(T0 + 6500_000, lineToString(tr.points)); expect(serializeRun(rec).length).toBeLessThan(2000); expect(parseRun(serializeRun(rec))).toEqual(rec);
  });
});

describe('GPS drops around the turn', () => {
  it('no fixes for 40 s across the halfway mark: the chime comes once, on the first fix back', () => {
    const tr = new RunTracker(2000, 70, T0), a = walk(tr, 3, 0, 320); // 960 m, just short of 1000
    expect(a).toEqual([]);
    const b = [...tr.feed(fix(3 * 360, 360))]; // 40 s later: 1080 m
    expect(b).toEqual(['turn']); expect(walk(tr, 3, 361, 400).map((x) => x.e)).toEqual([]); // not again
  });
  it('a gap of several minutes (tunnel): the straight-line distance is used, and a turn and a finish in one go come out in order', () => {
    const tr = new RunTracker(2000, 70, T0); walk(tr, 3, 0, 100);
    const ev = tr.feed(fix(2100, 900)); // 1.5 m/s average over 13 minutes
    expect(ev).toEqual(['turn', 'done']); expect(tr.stats(T0 + 900_000).distM).toBeGreaterThan(2090);
  });
  it('poor fixes around the mark do not trip it early, good ones do', () => {
    const tr = new RunTracker(2000, 70, T0); walk(tr, 3, 0, 330); // 990 m
    expect(tr.feed(fix(1010, 331, { accuracy: 90 }))).toEqual([]); expect(tr.stats(T0 + 331_000).turned).toBe(false);
    expect(tr.feed(fix(1003, 334))).toEqual(['turn']);
  });
  it('the same time stamp twice, or a stamp going backwards, is ignored', () => {
    const tr = new RunTracker(2000, 70, T0); tr.feed(fix(0, 0)); tr.feed(fix(5, 1)); const d = tr.stats(T0 + 1000).distM;
    tr.feed(fix(50, 1)); tr.feed(fix(60, 0)); expect(tr.stats(T0 + 1000).distM).toBe(d);
  });
});

describe('no weight set', () => {
  it('no calories and the words say how to get them; setting it mid-run gives them from then on for the whole distance', () => {
    const tr = new RunTracker(5000, null, T0); walk(tr, 3, 0, 300);
    expect(tr.stats(T0 + 300_000).kcal).toBeNull(); expect(fmtKcal(tr.stats(T0 + 300_000).kcal)).toBe('add your weight for calories');
    tr.setWeight(80); const st = tr.stats(T0 + 300_000); expect(st.kcal).toBe(Math.round(80 * (st.distM / 1000) * 1.036)); expect(fmtKcal(st.kcal)).toMatch(/^about \d+ kcal$/);
    tr.setWeight(null); expect(tr.stats(T0 + 300_000).kcal).toBeNull();
  });
  it('the saved record has kcal null, loads back, and the summary never invents a number', () => {
    const tr = new RunTracker(5000, null, T0); walk(tr, 3, 0, 120); const rec = tr.summary(T0 + 120_000, lineToString(tr.points));
    expect(rec.kcal).toBeNull(); expect(parseRun(serializeRun(rec))?.kcal).toBeNull();
  });
});

describe('a run cut short', () => {
  it('Finish before the first fix: zero distance, no pace, no line, nothing breaks', () => {
    const tr = new RunTracker(5000, 70, T0), st = tr.stats(T0 + 5000), rec = tr.summary(T0 + 5000, lineToString(tr.points));
    expect(st.distM).toBe(0); expect(st.paceAvgSPerKm).toBeNull(); expect(st.paceNowSPerKm).toBeNull(); expect(st.kcal).toBe(0);
    expect(rec.distM).toBe(0); expect(rec.timeS).toBe(5); expect(rec.line).toBe(''); expect(rec.avgPaceSPerKm).toBeNull(); expect(parseRun(serializeRun(rec))).not.toBeNull();
  });
  it('Finish at 30 m: the real numbers, no average pace yet (needs 50 m), the app will not save it (under 50 m)', () => {
    const tr = new RunTracker(5000, 70, T0); walk(tr, 1.5, 0, 20); const rec = tr.summary(T0 + 25_000, lineToString(tr.points));
    expect(rec.distM).toBeGreaterThanOrEqual(28); expect(rec.distM).toBeLessThan(50); expect(rec.avgPaceSPerKm).toBeNull(); expect(rec.timeS).toBe(25);
  });
  it('Finish at 1.3 km of a 5 km run: the summary says what was run, the goal is kept, no turn or done was claimed', () => {
    const tr = new RunTracker(5000, 70, T0), ev = walk(tr, 3, 0, 430); const rec = tr.summary(T0 + 430_000, lineToString(tr.points)), st = tr.stats(T0 + 430_000);
    expect(ev).toEqual([]); expect(st.turned).toBe(false); expect(st.done).toBe(false); expect(rec.goalM).toBe(5000); expect(rec.distM).toBeGreaterThan(1280); expect(rec.distM).toBeLessThan(1310); expect(Math.abs(rec.avgPaceSPerKm! - 333)).toBeLessThan(6);
  });
  it('standing still for a minute, then moving: elapsed counts the stop, moving time and average pace do not', () => {
    const tr = new RunTracker(5000, 70, T0); walk(tr, 3, 0, 60); for (let s = 61; s <= 120; s++) tr.feed(fix(180, s)); for (let s = 121; s <= 180; s++) tr.feed(fix(180 + 3 * (s - 120), s));
    const st = tr.stats(T0 + 180_000); expect(st.elapsedS).toBe(180); expect(st.movingS).toBeLessThan(130); expect(st.movingS).toBeGreaterThan(110); expect(Math.abs(st.paceAvgSPerKm! - 333)).toBeLessThan(12);
  });
});
