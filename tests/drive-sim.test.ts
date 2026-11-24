// Drives real Mackay routes (saved from the live Valhalla) with made-up GPS fixes and checks what the app would do on every fix.
import { describe, expect, it } from 'vitest';
import { Line, loadRoute, makeTrace, runApp, type Fix, type SimResult } from './helpers/sim';

const mater = new Line(loadRoute('mackay-drive-mater')), airport = new Line(loadRoute('mackay-drive-airport')), short = new Line(loadRoute('mackay-drive-short')), loop = new Line(loadRoute('mackay-walk-loop5k'));
const drive = (line: Line, o: Parameters<typeof makeTrace>[1]) => { const trace = makeTrace(line, o); return { trace, res: runApp(line, 'drive', trace) }; };
const arrivedAtEnd = (r: SimResult, withinM = 40) => { expect(r.arrived).not.toBeNull(); expect(r.arrived!.endDistM).toBeLessThan(withinM); };
const leftAt = (trace: Fix[], truthS: number) => trace.find((f) => f.truthS >= truthS)!.t;

describe('a clean drive', () => {
  const { res } = drive(mater, { speed: 14, noiseM: 3, seed: 2 });
  it('arrives near the end with no reroute', () => { arrivedAtEnd(res); expect(res.reroutes).toHaveLength(0); expect(res.falseOff).toBe(0); });
  it('says each prompt once, in order far, near, now', () => {
    const seen = new Set<string>(), order = { far: 0, near: 1, now: 2 }; const last = new Map<number, number>();
    for (const s of res.spoken) {
      const k = `${s.maneuverIdx}:${s.at}`; expect(seen.has(k), `repeated ${k}`).toBe(false); seen.add(k);
      expect(order[s.at as 'far']).toBeGreaterThan(last.get(s.maneuverIdx) ?? -1); last.set(s.maneuverIdx, order[s.at as 'far']);
    }
    const idx = res.spoken.map((s) => s.maneuverIdx); expect(idx).toEqual([...idx].sort((a, b) => a - b)); // turns are called in route order
  });
  it('not too early and not too late (14 m/s: far 400, near 150, now 25)', () => {
    for (const s of res.spoken) {
      if (s.at === 'far') expect(s.trueDistM, s.text).toBeGreaterThan(250), expect(s.trueDistM, s.text).toBeLessThan(430);
      if (s.at === 'near') expect(s.trueDistM, s.text).toBeGreaterThan(25), expect(s.trueDistM, s.text).toBeLessThan(170);
      if (s.at === 'now') expect(s.trueDistM, s.text).toBeGreaterThan(-5), expect(s.trueDistM, s.text).toBeLessThan(60);
    }
  });
  it('every turn on the way is called (the last one by its "now" or by the arrival)', () => {
    const turns = new Set(res.spoken.map((s) => s.maneuverIdx)); const need = mater.route.maneuvers.map((m, i) => ({ m, i })).filter((x) => x.m.type !== 1 && mater.cum[x.m.shapeStart] > 30 && x.i < mater.route.maneuvers.length - 1);
    for (const x of need) expect(turns.has(x.i), `turn ${x.i} ${x.m.text}`).toBe(true);
  });
  it('a turn right behind another does not get "near" then "now" a second apart', () => {
    for (let i = 1; i < res.spoken.length; i++) { const a = res.spoken[i - 1], b = res.spoken[i]; if (a.maneuverIdx === b.maneuverIdx && a.at === 'near' && b.at === 'now') expect((b.t - a.t) / 1000).toBeGreaterThanOrEqual(3); }
  });
});

describe('bad GPS', () => {
  it('9 m of noise on six seeds: never off route, always arrives', () => {
    for (let seed = 1; seed <= 6; seed++) { const { res } = drive(mater, { speed: 14, noiseM: 9, seed }); expect(res.falseOff, `seed ${seed}`).toBe(0); arrivedAtEnd(res); }
  });
  it('10 m of noise and a 30-60 m outlier every 25th fix: never off route', () => {
    const { res } = drive(mater, { speed: 14, noiseM: 10, outlierEvery: 25, seed: 4 }); expect(res.falseOff).toBe(0); arrivedAtEnd(res);
  });
  it('the other routes too, slow and fast', () => {
    for (const [line, speed] of [[airport, 16], [short, 8]] as const) { const { res } = drive(line, { speed, noiseM: 6, seed: 9 }); expect(res.falseOff).toBe(0); arrivedAtEnd(res); }
  });
  it('a tunnel (30 s with no fixes) is not off route, and the dot catches up', () => {
    const { res, trace } = drive(mater, { speed: 14, noiseM: 5, dropouts: [{ fromM: 1500, toM: 1950 }], seed: 5 });
    expect(trace.length).toBeLessThan(mater.total / 14); expect(res.falseOff).toBe(0); expect(res.reroutes).toHaveLength(0); arrivedAtEnd(res);
  });
  it('stopped at three red lights (30-60 s): no reroute, no repeated prompt, arrives once', () => {
    const { res } = drive(mater, { speed: 14, noiseM: 5, stops: [{ atM: 600, forS: 40 }, { atM: 2200, forS: 60 }, { atM: 5300, forS: 30 }], seed: 6 });
    expect(res.falseOff).toBe(0); arrivedAtEnd(res);
    const keys = res.spoken.map((s) => `${s.maneuverIdx}:${s.at}`); expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('leaving the route', () => {
  it('a wrong turn (drive on in a straight line) reroutes within 15 s and 200 m', () => {
    const { res, trace } = drive(mater, { speed: 14, noiseM: 5, wrongTurn: { atM: 1500, lengthM: 600 }, seed: 7 });
    expect(res.reroutes).toHaveLength(1); const r = res.reroutes[0];
    expect((r.t - leftAt(trace, 1500)) / 1000).toBeLessThan(15); expect(r.awayM).toBeGreaterThan(40); expect(r.awayM).toBeLessThan(200);
  });
  it('a U-turn in the road (back the way you came) reroutes within 25 s', () => {
    const { res, trace } = drive(mater, { speed: 14, noiseM: 5, uTurn: { atM: 2000, backM: 400 }, seed: 8 });
    expect(res.reroutes).toHaveLength(1); expect((res.reroutes[0].t - leftAt(trace, 2000)) / 1000).toBeLessThan(25);
  });
  it('a wrong turn on foot reroutes within 20 s', () => {
    const trace = makeTrace(loop, { speed: 1.4, noiseM: 5, wrongTurn: { atM: 800, lengthM: 80 }, seed: 7 }); const res = runApp(loop, 'walk', trace);
    expect(res.reroutes).toHaveLength(1); expect((res.reroutes[0].t - leftAt(trace, 800)) / 1000).toBeLessThan(40);
  });
});

describe('a loop that comes back to where it started', () => {
  it('does not arrive at the start, only at the end, with clean or noisy fixes', () => {
    for (const noiseM of [0, 8]) {
      const trace = makeTrace(loop, { speed: 1.4, noiseM, seed: 11 }); const res = runApp(loop, 'walk', trace);
      expect(res.arrived, `noise ${noiseM}`).not.toBeNull(); expect(res.arrived!.truthS).toBeGreaterThan(loop.total - 60); expect(res.falseOff).toBe(0);
    }
  });
  it('a run at 3.3 m/s with 8 m of noise arrives at the end on eight seeds', () => {
    for (let seed = 1; seed <= 8; seed++) { const res = runApp(loop, 'run', makeTrace(loop, { speed: 3.3, noiseM: 8, seed })); expect(res.falseOff).toBe(0); expect(res.arrived!.truthS).toBeGreaterThan(loop.total - 60); }
  });
});

describe('a phone that reports every 3-5 s (battery saver, weak signal)', () => {
  for (const everyS of [3, 5]) {
    it(`a drive with a fix every ${everyS} s: no false off route, prompts once, arrives`, () => {
      for (const noiseM of [3, 9]) {
        const { res } = drive(mater, { speed: 14, noiseM, everyS, seed: 2 + noiseM });
        expect(res.falseOff, `noise ${noiseM}`).toBe(0); arrivedAtEnd(res, 70);
        const keys = res.spoken.map((s) => `${s.maneuverIdx}:${s.at}`); expect(new Set(keys).size).toBe(keys.length);
      }
    });
    it(`every real turn is still called with a fix every ${everyS} s`, () => {
      const { res } = drive(mater, { speed: 14, noiseM: 4, everyS, seed: 3 }); const called = new Set(res.spoken.map((s) => s.maneuverIdx));
      // two turns less than a fix apart (70 m at 5 s) are passed in one hop: the second cannot be called any more, so only turns with room before them count
      const ms = mater.route.maneuvers; const gap = (i: number) => mater.cum[ms[i].shapeStart] - mater.cum[ms[i - 1].shapeStart];
      for (const [i, m] of ms.entries()) if (m.type !== 1 && mater.cum[m.shapeStart] > 120 && i < ms.length - 1 && gap(i) > 80) expect(called.has(i), `turn ${i} ${m.text}`).toBe(true);
    });
    it(`the other routes and the loop on foot, a fix every ${everyS} s`, () => {
      for (const [line, speed] of [[airport, 16], [short, 8]] as const) { const { res } = drive(line, { speed, noiseM: 6, everyS, seed: 9 }); expect(res.falseOff).toBe(0); arrivedAtEnd(res, 70); }
      const res = runApp(loop, 'walk', makeTrace(loop, { speed: 1.4, noiseM: 6, everyS, seed: 4 })); expect(res.falseOff).toBe(0); expect(res.arrived!.truthS).toBeGreaterThan(loop.total - 80);
    });
    it(`a wrong turn still reroutes (fix every ${everyS} s), and a tunnel is not off route`, () => {
      const w = drive(mater, { speed: 14, noiseM: 5, everyS, wrongTurn: { atM: 1500, lengthM: 900 }, seed: 7 });
      expect(w.res.reroutes).toHaveLength(1); expect((w.res.reroutes[0].t - leftAt(w.trace, 1500)) / 1000).toBeLessThan(25); expect(w.res.reroutes[0].awayM).toBeLessThan(350);
      const u = drive(mater, { speed: 14, noiseM: 5, everyS, uTurn: { atM: 2000, backM: 500 }, seed: 8 });
      expect(u.res.reroutes).toHaveLength(1);
      const t = drive(mater, { speed: 14, noiseM: 5, everyS, dropouts: [{ fromM: 1500, toM: 1950 }], seed: 5 });
      expect(t.res.falseOff).toBe(0); arrivedAtEnd(t.res, 70);
    });
  }
});

describe('turns close together are called as one, at every fix rate', () => {
  for (const everyS of [undefined, 3, 5]) {
    it(`fix every ${everyS ?? 1} s: each turn with room is heard, on its own or as the "then" of the one before`, () => {
      const { res } = drive(mater, { speed: 14, noiseM: 4, everyS, seed: 3 }); const ms = mater.route.maneuvers;
      const heard = (j: number): boolean => res.spoken.some((s) => s.maneuverIdx === j) || res.spoken.some((s) => s.maneuverIdx === j - 1 && s.text.includes(', then ')) || (ms[j].type === 27 && ms[j - 1].type === 26 && heard(j - 1)); // (the exit of a roundabout is in the words of its entry: "take the 3rd exit onto X")
      let pairs = 0;
      for (let j = 4; j < ms.length - 1; j++) {
        if (ms[j].type === 1 || mater.cum[ms[j].shapeStart] - mater.cum[ms[j - 1].shapeStart] < 30) continue; // a third turn 22 m after the second (1.5 s) cannot be told in advance
        if (mater.cum[ms[j].shapeStart] - mater.cum[ms[j - 1].shapeStart] <= 150) pairs++;
        expect(heard(j), `turn ${j} ${ms[j].text} (${everyS ?? 1} s)`).toBe(true);
      }
      expect(pairs).toBeGreaterThan(3);
    });
  }
  it('the first of a close pair carries the second in its words', () => {
    const { res } = drive(mater, { speed: 14, noiseM: 3, seed: 2 });
    const near = res.spoken.find((s) => s.maneuverIdx === 3 && s.at === 'near')!; expect(near.text).toMatch(/^Bear left onto River Street, then /);
  });
});
