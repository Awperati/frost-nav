// Real GPS is worse than the clean drive-sims: 15-30 m jitter, tunnels, an urban canyon that throws the fixes 150 m to the side, and a real wrong turn on top.
import { describe, expect, it } from 'vitest';
import { Line, loadRoute, makeTrace, runApp, type Fix, type SimResult, type TraceOpts } from './helpers/sim';
import { nextPrompt } from '../src/core/guidance';

const mater = new Line(loadRoute('mackay-drive-mater')), airport = new Line(loadRoute('mackay-drive-airport')), loop = new Line(loadRoute('mackay-walk-loop5k'));
const JIT = { minM: 15, maxM: 30 };
const run = (line: Line, o: TraceOpts, mode: 'drive' | 'walk' = 'drive') => { const trace = makeTrace(line, o); return { trace, res: runApp(line, mode, trace) }; };
const leftAt = (trace: Fix[], truthS: number) => trace.find((f) => f.truthS >= truthS)!.t;
/** How far a series ever climbs above its lowest value so far (0 = it only counts down). */
const climb = (xs: number[]) => { let lo = Infinity, m = 0; for (const x of xs) { lo = Math.min(lo, x); m = Math.max(m, x - lo); } return m; };
const climbNext = (xs: { idx: number; m: number }[]) => { let lo = Infinity, idx = -2, m = 0; for (const x of xs) { if (x.idx !== idx) { idx = x.idx; lo = Infinity; } lo = Math.min(lo, x.m); m = Math.max(m, x.m - lo); } return m; };
const noRepeats = (r: SimResult) => { const k = r.spoken.map((s) => `${s.maneuverIdx}:${s.at}`); expect(new Set(k).size).toBe(k.length); };

describe('15-30 m of GPS jitter', () => {
  for (const [name, line, speed, mode] of [['Mater', mater, 14, 'drive'], ['airport', airport, 16, 'drive'], ['the 5 km walk', loop, 1.4, 'walk']] as const) {
    it(`${name}: never off route, no reroute, arrives, on 12 seeds`, () => {
      for (let seed = 1; seed <= 12; seed++) { const { res } = run(line, { speed, noiseM: 3, jitterM: mode === 'walk' ? { minM: 8, maxM: 15 } : JIT, seed }, mode); expect(res.falseOff, `seed ${seed}`).toBe(0); expect(res.reroutes).toHaveLength(0); expect(res.arrived, `seed ${seed}`).not.toBeNull(); }
    });
  }
});

describe('a tunnel of 10-20 s with the jitter', () => {
  for (const dur of [10, 15, 20]) {
    it(`${dur} s with no fixes: no reroute, each prompt once, none after the turn is behind you`, () => {
      for (let seed = 1; seed <= 6; seed++) {
        const from = 1200 + seed * 150, { res } = run(mater, { speed: 14, noiseM: 3, jitterM: JIT, dropouts: [{ fromM: from, toM: from + 14 * dur }], seed });
        expect(res.falseOff, `seed ${seed}`).toBe(0); expect(res.arrived).not.toBeNull(); noRepeats(res);
        for (const s of res.spoken) expect(s.trueDistM, `${s.text} (seed ${seed})`).toBeGreaterThan(-60);
      }
    });
    it(`${dur} s with no fixes: the turns after the tunnel are all still called`, () => {
      const ms = mater.route.maneuvers, from = 1500, to = from + 14 * dur;
      for (let seed = 1; seed <= 6; seed++) {
        const { res } = run(mater, { speed: 14, noiseM: 3, jitterM: JIT, dropouts: [{ fromM: from, toM: to }], seed }); const heard = new Set(res.spoken.map((s) => s.maneuverIdx));
        // a turn with room before it, after the tunnel; two turns less than 80 m apart can be told as one
        for (const [i, m] of ms.entries()) if (m.type !== 1 && mater.cum[m.shapeStart] > to + 120 && i < ms.length - 1 && mater.cum[m.shapeStart] - mater.cum[ms[i - 1].shapeStart] > 80) expect(heard.has(i) || res.spoken.some((s) => s.maneuverIdx === i - 1 && s.text.includes(', then ')), `turn ${i} ${m.text} (seed ${seed})`).toBe(true);
      }
    });
  }
});

describe('an urban canyon: the fixes are thrown 150 m to the side', () => {
  for (const fixes of [1, 3, 6, 12]) {
    it(`${fixes} fix${fixes > 1 ? 'es' : ''} in a row: not off route, no reroute`, () => {
      for (let seed = 1; seed <= 10; seed++) { const { res } = run(mater, { speed: 14, noiseM: 3, jitterM: JIT, canyon: { atM: 2500, offsetM: 150, fixes }, seed }); expect(res.falseOff, `seed ${seed}`).toBe(0); expect(res.reroutes).toHaveLength(0); expect(res.arrived).not.toBeNull(); }
    });
  }
  it('with a tunnel before it and jitter, at once', () => {
    for (let seed = 1; seed <= 10; seed++) { const { res } = run(mater, { speed: 14, noiseM: 3, jitterM: JIT, dropouts: [{ fromM: 1800, toM: 2050 }], canyon: { atM: 2500, offsetM: 150, fixes: 5 }, seed }); expect(res.falseOff).toBe(0); expect(res.arrived).not.toBeNull(); noRepeats(res); }
  });
});

describe('a real wrong turn in all that', () => {
  it('with clean-ish GPS it reroutes in about 5 s (never later than 7 s, 100 m)', () => {
    for (const noiseM of [0, 3, 8]) for (const seed of [1, 2, 3]) {
      const { res, trace } = run(mater, { speed: 14, noiseM, wrongTurn: { atM: 1500, lengthM: 600 }, seed }); expect(res.reroutes, `noise ${noiseM} seed ${seed}`).toHaveLength(1);
      const r = res.reroutes[0]; expect((r.t - leftAt(trace, 1500)) / 1000).toBeLessThanOrEqual(7); expect(r.awayM).toBeLessThanOrEqual(100);
    }
  });
  it("with 15-30 m jitter the GPS is too scattered for the fast call: it still reroutes by the slower rule, in 25 s at the most, and never misses", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const { res, trace } = run(mater, { speed: 14, noiseM: 3, jitterM: JIT, wrongTurn: { atM: 1500, lengthM: 900 }, seed }); expect(res.reroutes, `seed ${seed}`).toHaveLength(1);
      expect((res.reroutes[0].t - leftAt(trace, 1500)) / 1000, `seed ${seed}`).toBeLessThanOrEqual(25);
    }
  });
  it('after a tunnel and a canyon too', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const { res, trace } = run(mater, { speed: 14, noiseM: 3, jitterM: JIT, dropouts: [{ fromM: 400, toM: 640 }], canyon: { atM: 900, offsetM: 150, fixes: 4 }, wrongTurn: { atM: 1500, lengthM: 900 }, seed });
      expect(res.falseOff, `seed ${seed}`).toBe(0); expect(res.reroutes, `seed ${seed}`).toHaveLength(1); expect((res.reroutes[0].t - leftAt(trace, 1500)) / 1000).toBeLessThanOrEqual(25);
    }
  });
  it('a U-turn still reroutes with the jitter', () => {
    for (let seed = 1; seed <= 6; seed++) { const { res } = run(mater, { speed: 14, noiseM: 3, jitterM: JIT, uTurn: { atM: 2000, backM: 500 }, seed }); expect(res.reroutes, `seed ${seed}`).toHaveLength(1); }
  });
  it('walking: a wrong turn reroutes with the jitter, nothing false before it', () => {
    for (let seed = 1; seed <= 6; seed++) { const { res } = run(loop, { speed: 1.4, noiseM: 3, jitterM: { minM: 8, maxM: 15 }, wrongTurn: { atM: 800, lengthM: 120 }, seed }, 'walk'); expect(res.falseOff, `seed ${seed}`).toBe(0); expect(res.reroutes, `seed ${seed}`).toHaveLength(1); }
  });
});

describe('the numbers on the screen do not go backwards', () => {
  it('km left and the distance to the next turn only count down, through jitter, tunnels and a canyon', () => {
    for (const [line, speed] of [[mater, 14], [airport, 16]] as const) for (let seed = 1; seed <= 12; seed++) {
      const { res } = run(line, { speed, noiseM: 3, jitterM: JIT, dropouts: seed % 2 ? [{ fromM: 1200, toM: 1200 + speed * 15 }] : undefined, canyon: seed % 3 === 0 ? { atM: 2400, offsetM: 150, fixes: 1 + (seed % 7) } : undefined, seed });
      expect(climb(res.remaining), `km left, seed ${seed}`).toBe(0); expect(climbNext(res.toNext), `next turn, seed ${seed}`).toBe(0);
    }
  });
  it('and they still follow the car: at the end they read nearly zero, and they never lead by much', () => {
    const { res, trace } = run(mater, { speed: 14, noiseM: 3, jitterM: JIT, seed: 3 });
    for (let i = 0; i < res.remaining.length; i++) { const truthLeft = mater.total - trace[i].truthS; expect(Math.abs(res.remaining[i] - truthLeft), `fix ${i}`).toBeLessThan(120); }
  });
});

describe('prompts do not repeat or come back when the distance wobbles', () => {
  const t = (shapeStart: number) => ({ type: 15, text: 'Turn left onto A.', shapeStart } as never);
  it('after "now" a later "near" for the same turn is not spoken', () => {
    const said = new Set<string>(); const m = t(10);
    expect(nextPrompt(m, 20, 14, said)?.at).toBe('now'); expect(nextPrompt(m, 100, 14, said)).toBeNull(); expect(nextPrompt(m, 300, 14, said)).toBeNull();
  });
  it('after the next turn has been called "near", this one is behind you and is not called again', () => {
    const said = new Set<string>(); const a = t(10), b = t(40);
    expect(nextPrompt(b, 120, 14, said)?.at).toBe('near'); expect(nextPrompt(a, 20, 14, said)).toBeNull(); expect(nextPrompt(a, 100, 14, said)).toBeNull();
  });
  it('a close pair still works: the first one says "then", its own "near" and "now" still come', () => {
    const said = new Set<string>(); const a = t(10), b = t(18);
    const far = nextPrompt(a, 380, 14, said, { m: b, gapM: 60 }); expect(far?.at).toBe('far'); expect(nextPrompt(a, 140, 14, said, { m: b, gapM: 60 })?.at).toBe('near'); expect(nextPrompt(a, 20, 14, said, { m: b, gapM: 60 })?.at).toBe('now');
  });
});

describe('a route that runs close to itself', () => {
  it('a canyon of up to 6 fixes on the short Mater route (it doubles back near itself) is still not a reroute', () => {
    const short = new Line(loadRoute('mackay-drive-short'));
    for (const fixes of [1, 3, 6]) for (let seed = 1; seed <= 12; seed++) { const { res } = run(short, { speed: 8, noiseM: 3, jitterM: JIT, canyon: { atM: short.total * 0.4, offsetM: 150, fixes }, seed }); expect(res.falseOff, `${fixes} fixes seed ${seed}`).toBe(0); expect(res.arrived).not.toBeNull(); }
  });
});

describe('a canyon anywhere along a route that runs close to itself', () => {
  it('up to 6 fixes (6 s) 150 m to the side is not a reroute, at seven places on each drive route', () => {
    for (const [line, speed] of [[mater, 14], [airport, 16], [new Line(loadRoute('mackay-drive-short')), 8]] as const)
      for (const at of [0.1, 0.2, 0.3, 0.4, 0.55, 0.7, 0.85]) for (const fixes of [3, 6]) for (let seed = 1; seed <= 6; seed++) {
        const { res } = run(line, { speed, noiseM: 3, jitterM: JIT, canyon: { atM: line.total * at, offsetM: 150, fixes }, seed }); expect(res.falseOff, `at ${at}, ${fixes} fixes, seed ${seed}`).toBe(0); expect(res.arrived).not.toBeNull();
      }
  });
});
