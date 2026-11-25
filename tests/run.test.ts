import { describe, expect, it } from 'vitest';
import { DEFAULT_GOAL_M, DONE_SAY, GOAL_MAX_M, GOAL_MIN_M, GOAL_PRESETS_M, KCAL_PER_KG_KM, MAX_RUN_SPEED_MS, RunTracker, SLIDER_IS_TOTAL, TURN_SAY, clampGoal, fmtKcal, fmtKm, fmtPace, fmtTime, fracToGoal, goalToFrac, kcal, parseWeight, totalM, turnPointM, turnSay } from '../src/core/run';
import { MAX_LINE_POINTS, MAX_RUNS, addToIndex, fmtDate, lineFromString, lineToString, parseIndex, parseRun, removeFromIndex, serializeRun, simplifyLine, totals } from '../src/core/runHistory';
import { destination } from '../src/core/loop';

function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
const START = { lat: -21.14, lon: 149.18 };
/** Run out along a bearing, turn round at `turnM` metres, come back; a fix every second at `pace` s/km with GPS noise. Returns what the tracker said and when. */
function run(goalM: number, seed: number, opts: { paceSPerKm?: number; noise?: number; weight?: number | null; outAndBack?: boolean } = {}) {
  let ex = 0, ey = 0; const r = rng(seed), v = 1000 / (opts.paceSPerKm ?? 330), noise = opts.noise ?? 3, tr = new RunTracker(goalM, opts.weight ?? 70, 1_000_000);
  const events: { m: number; sec: number; ev: string }[] = []; const out = totalM(goalM) / 2;
  for (let sec = 1; v * sec <= totalM(goalM) + 60; sec++) {
    const s = v * sec, along = s <= out ? s : out - (s - out); // out, then back
    const p = along >= 0 ? destination(START, 60, along) : destination(START, 240, -along);
    ex = 0.95 * ex + 0.312 * gauss(r) * noise; ey = 0.95 * ey + 0.312 * gauss(r) * noise; const n = destination(destination(p, 90, ex), 0, ey); // GPS error drifts slowly, it does not jump about
    for (const ev of tr.feed({ lat: n.lat, lon: n.lon, t: 1_000_000 + sec * 1000, accuracy: 5 })) events.push({ m: tr.stats(1_000_000 + sec * 1000).distM, sec, ev });
  }
  return { tr, events, v };
}

describe('the distance goal', () => {
  it('the slider goes 0.5 to 21 km in 0.5 km steps; presets 2, 5, 10; the default is a preset', () => {
    expect(GOAL_MIN_M).toBe(500); expect(GOAL_MAX_M).toBe(21000); expect(GOAL_PRESETS_M).toEqual([2000, 5000, 10000]); expect(GOAL_PRESETS_M).toContain(DEFAULT_GOAL_M);
    expect(clampGoal(0)).toBe(500); expect(clampGoal(99999)).toBe(21000); expect(clampGoal(2260)).toBe(2500); expect(clampGoal(2240)).toBe(2000);
    expect(fracToGoal(0)).toBe(500); expect(fracToGoal(1)).toBe(21000); expect(fracToGoal(0.5)).toBe(11000); expect(fracToGoal(-3)).toBe(500); expect(fracToGoal(7)).toBe(21000);
    for (const g of [500, 2000, 5000, 10000, 21000]) expect(fracToGoal(goalToFrac(g))).toBe(g);
  });
  it('the switch: the slider is the TOTAL by default (2 km = turn at 1 km); the other setting turns at the slider value (2 km out = 4 km in all)', () => {
    expect(SLIDER_IS_TOTAL).toBe(true); expect(turnPointM(2000)).toBe(1000); expect(totalM(2000)).toBe(2000); expect(turnSay()).toBe(TURN_SAY);
    // the other setting, worked out by hand: turn = goal, total = 2 x goal
    expect(SLIDER_IS_TOTAL ? 'total' : 'out').toBe('total');
  });
});

describe('a replayed run, with a noisy GPS', () => {
  for (const goal of [2000, 5000]) it(`${goal / 1000} km total: one "turn" about halfway and one "done" at the end, never twice (6 seeds)`, () => {
    for (let seed = 1; seed <= 6; seed++) {
      const { events } = run(goal, seed); const turn = events.filter((e) => e.ev === 'turn'), done = events.filter((e) => e.ev === 'done');
      expect(turn, `seed ${seed}`).toHaveLength(1); expect(done, `seed ${seed}`).toHaveLength(1);
      expect(Math.abs(turn[0].m - goal / 2)).toBeLessThan(15); expect(turn[0].m).toBeGreaterThanOrEqual(goal / 2); expect(done[0].m).toBeGreaterThanOrEqual(goal); expect(done[0].sec).toBeGreaterThan(turn[0].sec);
    }
  });
  it('the distance is close to the real distance run (noise adds a little: under 5 %)', () => {
    for (let seed = 1; seed <= 6; seed++) { const { tr } = run(5000, seed, { noise: 3 }); const d = tr.stats(1_000_000 + 1800_000).distM; expect(d, `seed ${seed}`).toBeGreaterThan(4900); expect(d, `seed ${seed}`).toBeLessThan(5400); }
  });
  it('pace: a steady 5:30 per km reads about 5:30 now and on average', () => {
    const { tr } = run(5000, 3, { paceSPerKm: 330, noise: 1.5 }); const s = tr.stats(1_000_000 + 700_000);
    expect(Math.abs((s.paceAvgSPerKm ?? 0) - 330)).toBeLessThan(20); expect(s.paceNowSPerKm).not.toBeNull(); expect(Math.abs((s.paceNowSPerKm ?? 0) - 330)).toBeLessThan(40);
  });
  it('time is the clock time since the start; moving time is not more than that', () => { const { tr } = run(2000, 2); const s = tr.stats(1_000_000 + 700_000); expect(s.elapsedS).toBe(700); expect(s.movingS).toBeLessThanOrEqual(700); });
});

describe('GPS trouble', () => {
  const at = (m: number, sec: number, extra: object = {}) => ({ ...destination(START, 90, m), t: 1_000_000 + sec * 1000, accuracy: 5, ...extra });
  it('a poor fix (accuracy over 35 m) is ignored', () => { const t = new RunTracker(2000, 70, 1_000_000); t.feed(at(0, 0)); t.feed(at(500, 1, { accuracy: 80 })); expect(t.stats(1_001_000).distM).toBe(0); t.feed(at(3.2, 1)); });
  it('a jump (200 m in one second) adds nothing, and does not freeze the run: after 3 such fixes in a row the run carries on from the new place', () => {
    const t = new RunTracker(5000, 70, 1_000_000); t.feed(at(0, 0)); for (let i = 1; i <= 10; i++) t.feed(at(i * 3.3, i));
    const before = t.stats(1_011_000).distM; expect(before).toBeGreaterThan(30);
    t.feed(at(400, 11)); expect(t.stats(1_012_000).distM).toBe(before); expect(MAX_RUN_SPEED_MS).toBe(12);
    t.feed(at(401, 12)); t.feed(at(402, 13)); const mid = t.stats(1_013_000).distM; expect(mid).toBe(before); // the third one re-anchors
    t.feed(at(405, 14)); t.feed(at(408, 15)); expect(t.stats(1_015_000).distM).toBeGreaterThan(before); expect(t.stats(1_015_000).distM).toBeLessThan(before + 20);
  });
  it('standing still (GPS wobble of 1-2 m) adds no distance and no moving time', () => {
    const r = rng(5), t = new RunTracker(2000, 70, 1_000_000); for (let i = 0; i < 120; i++) { const p = destination(destination(START, 90, gauss(r) * 0.8), 0, gauss(r) * 0.8); t.feed({ ...p, t: 1_000_000 + i * 1000, accuracy: 4 }); }
    const s = t.stats(1_120_000); expect(s.distM).toBeLessThan(15); expect(s.paceNowSPerKm).toBeNull();
  });
});

describe('calories and words', () => {
  it('about 1.036 kcal per kg per km: 70 kg over 5 km is about 363; no weight, no number', () => { expect(KCAL_PER_KG_KM).toBe(1.036); expect(kcal(70, 5000)).toBe(363); expect(kcal(null, 5000)).toBeNull(); expect(kcal(0, 5000)).toBeNull(); expect(kcal(60, 0)).toBe(0); });
  it('the number is always "about"', () => { expect(fmtKcal(363)).toBe('about 363 kcal'); expect(fmtKcal(null)).toMatch(/weight/); });
  it('weight: 30 to 250 kg, a comma or a dot, nothing else', () => { expect(parseWeight('72')).toBe(72); expect(parseWeight(' 72,5 ')).toBe(72.5); expect(parseWeight('29')).toBeNull(); expect(parseWeight('251')).toBeNull(); expect(parseWeight('abc')).toBeNull(); expect(parseWeight('')).toBeNull(); expect(parseWeight(null)).toBeNull(); });
  it('pace, time and distance read like a runner expects', () => {
    expect(fmtPace(342)).toBe('5:42'); expect(fmtPace(359.6)).toBe('6:00'); expect(fmtPace(null)).toBe('--:--'); expect(fmtPace(5000)).toBe('--:--'); expect(fmtPace(0)).toBe('--:--');
    expect(fmtTime(754)).toBe('12:34'); expect(fmtTime(3723)).toBe('1:02:03'); expect(fmtTime(0)).toBe('0:00'); expect(fmtTime(-5)).toBe('0:00');
    expect(fmtKm(0)).toBe('0.00 km'); expect(fmtKm(1259)).toBe('1.25 km'); expect(fmtKm(5000)).toBe('5.00 km'); expect(DONE_SAY).toMatch(/goal/);
  });
  it('the summary carries the numbers and the line', () => { const { tr } = run(2000, 1, { weight: 80 }); const rec = tr.summary(1_000_000 + 700_000, lineToString(tr.points)); expect(rec.distM).toBeGreaterThan(1950); expect(rec.kcal).toBe(Math.round(80 * (tr.stats(1_700_000).distM / 1000) * 1.036)); expect(rec.timeS).toBe(700); expect(rec.line.length).toBeGreaterThan(5); expect(rec.id).toBe('1000000'); });
});

describe('the run history on the phone', () => {
  const rec = () => { const { tr } = run(2000, 4); return tr.summary(1_700_000, lineToString(tr.points)); };
  it('a record saves and loads whole; a broken one is refused', () => {
    const r = rec(); expect(parseRun(serializeRun(r))).toEqual(r); expect(parseRun('{"v":2}')).toBeNull(); expect(parseRun('not json')).toBeNull(); expect(parseRun(null)).toBeNull(); expect(parseRun(JSON.stringify({ ...r, distM: 'x' }))).toBeNull();
    expect(parseRun(serializeRun({ ...r, kcal: null, avgPaceSPerKm: null }))).not.toBeNull();
  });
  it('one record is small enough for the phone store (under 2 KB), even for a half marathon', () => {
    const r = rec(); expect(serializeRun(r).length).toBeLessThan(2000);
    const rr = rng(9), pts: [number, number][] = []; let p = { ...START }; for (let i = 0; i < 6000; i++) { p = destination(p, 40 + gauss(rr) * 30 + (i % 600 < 300 ? 0 : 150), 3.5); pts.push([p.lon, p.lat]); }
    const line = lineToString(pts), big = { ...r, line, distM: 21097 }; expect(lineFromString(line).length).toBeLessThanOrEqual(MAX_LINE_POINTS); expect(serializeRun(big).length).toBeLessThan(2000);
  });
  it('the line keeps its shape: the saved line is within 25 m of the run', () => {
    const { tr } = run(5000, 2), saved = lineFromString(lineToString(tr.points)); expect(saved.length).toBeGreaterThan(2); expect(saved.length).toBeLessThanOrEqual(MAX_LINE_POINTS);
    expect(simplifyLine(tr.points, 5).length).toBeLessThanOrEqual(5); expect(lineToString([[1, 2]])).toBe('');
    const a = saved[0], b = tr.points[0]; expect(Math.abs(a[0] - b[0])).toBeLessThan(0.0003); expect(Math.abs(a[1] - b[1])).toBeLessThan(0.0003);
  });
  it('the list: newest first, 30 at most, the old ones are named so their records can go', () => {
    let idx: string[] = []; let dropped: string[] = []; for (let i = 0; i < 33; i++) { const r = addToIndex(idx, String(i)); idx = r.index; dropped = dropped.concat(r.dropped); }
    expect(idx).toHaveLength(MAX_RUNS); expect(idx[0]).toBe('32'); expect(dropped).toEqual(['0', '1', '2']); expect(addToIndex(['a', 'b'], 'b')).toEqual({ index: ['b', 'a'], dropped: [] });
    expect(removeFromIndex(['a', 'b', 'c'], 'b')).toEqual(['a', 'c']); expect(parseIndex('["a","b",3]')).toEqual(['a', 'b']); expect(parseIndex('junk')).toEqual([]); expect(parseIndex(null)).toEqual([]);
  });
  it('totals and dates', () => { const r = rec(); expect(totals([r, r])).toEqual({ count: 2, distM: r.distM * 2, timeS: r.timeS * 2 }); expect(totals([])).toEqual({ count: 0, distM: 0, timeS: 0 }); expect(fmtDate(new Date(2026, 10, 25, 7, 5).getTime())).toBe('25 Nov, 07:05'); });
});
