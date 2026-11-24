import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RouteTracker, TRACKER_DEFAULTS, cumulative, limitAt, mapSpeedLimits, overLimit, buildTraceRequest } from '../src/core/progress';
import { fixSpeed } from '../src/core/fixSpeed';
import { pointAlong } from '../src/core/deadReckon';
import { destination } from '../src/core/loop';
import { speedSignLabel } from '../src/core/a11y';
import type { Route } from '../src/core/valhalla';

const mater: Route = JSON.parse(readFileSync('tests/fixtures/mackay-drive-mater.json', 'utf8')), cum = cumulative(mater.shape);
// what the real Valhalla (recorded) said for this route's shape
const traces = JSON.parse(readFileSync('tools/fake-backend/recorded/traces.json', 'utf8')) as Record<string, unknown>;
const limits = mapSpeedLimits(traces[buildTraceRequest(mater.shape).encoded_polyline] ?? Object.values(traces)[0]);

describe('the speed sign', () => {
  it('the number on top is the road limit, "--" only where the map has none; the km/h below is your speed', () => {
    expect(limitAt(limits, 5)).toBe(10); expect(limitAt(limits, 100)).toBeNull(); expect(limitAt(limits, 170)).toBe(60); expect(limitAt(limits, 250)).toBe(70);
    expect(limitAt([], 5)).toBeNull(); expect(overLimit(90, null)).toBe(false); // no limit data: never red
    expect(speedSignLabel(null, 44, false)).not.toMatch(/over/i);
  });
  it('driving at 70 km/h with a noisy GPS the sign follows the road: 60, then 70, then none (the end of the route has no limit on the map)', () => {
    const tr = new RouteTracker(mater, TRACKER_DEFAULTS.drive), seen: (number | null)[] = [], v = 70 / 3.6; let t = 1_000_000, over60 = false;
    for (let sec = 0; cum[150] + v * sec < cum[285]; sec++) {
      const p = tr.update(destination(pointAlong(mater.shape, cum, cum[150] + v * sec), 90, (sec % 5) - 2), t += 1000, v), lim = limitAt(limits, p.index);
      if (seen[seen.length - 1] !== lim) seen.push(lim);
      if (lim === 60 && overLimit(Math.round(v * 3.6), lim)) over60 = true;
    }
    expect(seen.slice(seen.indexOf(60))).toEqual([60, 70, null]); expect(over60).toBe(true); // 70 in a 60 turns the sign red; 70 in a 70 does not
    expect(overLimit(70, 70)).toBe(false);
  });
  it('the speed comes from the phone, or from the last two fixes when the phone gives none', () => {
    const a = { lat: -21.14, lon: 149.18, t: 1000 }, b = { ...destination(a, 0, 20), t: 2000 };
    expect(fixSpeed(13.9, a, b)).toBe(13.9); expect(fixSpeed(0, a, b)).toBe(0);
    expect(fixSpeed(null, a, b)).toBeCloseTo(20, 0); expect(fixSpeed(-1, a, b)).toBeCloseTo(20, 0); expect(fixSpeed(undefined, null, b)).toBe(0);
    expect(fixSpeed(null, a, { ...b, t: 20_000 })).toBe(0); // fixes too far apart in time
    expect(fixSpeed(null, a, { ...destination(a, 0, 500), t: 2000 })).toBeGreaterThan(70); // (the SpeedFilter throws a jump like this away: see round3.test.ts)
  });
  it('is wired', () => { const app = readFileSync('App.tsx', 'utf8').replace(/\r\n/g, '\n'); expect(app).toContain('speed.current = speedFilter.current.next(l.coords.speed, fix)'); });
});
