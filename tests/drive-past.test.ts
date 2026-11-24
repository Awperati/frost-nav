import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RouteTracker, TRACKER_DEFAULTS } from '../src/core/progress';
import type { Route } from '../src/core/valhalla';
import { destination } from '../src/core/loop';

// His drive: east along Bridge Road, the route ends at the frontage of the G-NAF point (34 m north of it), the real house is a lot further east.
const start = { lat: -21.1635, lon: 149.1780 };
const shape: [number, number][] = Array.from({ length: 11 }, (_, i) => { const p = destination(start, 90, i * 100); return [p.lon, p.lat]; });
const endPt = { lat: shape[10][1], lon: shape[10][0] };
const target = destination(endPt, 180, 34); // the G-NAF point, 34 m behind the frontage
const route: Route = { distanceM: 1000, timeS: 80, shape, maneuvers: [{ text: 'Drive east.', type: 1, lengthM: 1000, timeS: 80, shapeStart: 0, shapeEnd: 10 }, { text: 'You have arrived.', type: 4, lengthM: 0, timeS: 0, shapeStart: 10, shapeEnd: 10 }], target: { ...target, label: '49 Bridge Road', street: 'Bridge Road' } };
const plain: Route = { ...route, target: { ...target, label: 'Mater Hospital' } };
const at = (m: number) => destination(start, 90, m);

/** Drive at v m/s with a fix every dt s from 600 m to 1250 m along; returns what the tracker said at each fix. */
function drive(v: number, dt: number, r: Route = route, opts = TRACKER_DEFAULTS.drive) {
  const t = new RouteTracker(r, opts); const out: { m: number; state: string; remaining: number }[] = [];
  for (let s = 0, m = 600; m <= 1250; s += dt, m = 600 + v * s) { const p = t.update(at(m), s * 1000, v); out.push({ m: Math.round(m), state: p.state, remaining: Math.round(p.remainingM) }); }
  return out;
}
const firstArrived = (xs: { m: number; state: string }[]) => xs.find((x) => x.state === 'arrived')?.m ?? Infinity;
const firstOff = (xs: { m: number; state: string }[]) => xs.find((x) => x.state === 'off')?.m ?? Infinity;
describe('driving east along the street to a numbered address whose point is a lot short of the real house', () => {
  it('fixes every second: arrival is called at the end of the route, not 20 m before it, and never "off route" first', () => {
    for (const v of [8, 14]) { const xs = drive(v, 1); expect(firstArrived(xs), 'v' + v).toBeGreaterThanOrEqual(988); expect(firstOff(xs)).toBe(Infinity); }
  });
  it('a plain place (no street) is still called at 30 m, as before', () => expect(firstArrived(drive(14, 1, plain))).toBeLessThan(1000));
  it('fixes 3 s and 5 s apart (70 m between fixes): called arrived 35 m or more past the end, not sent off route to turn round', () => {
    for (const dt of [3, 5]) { const xs = drive(14, dt); expect(firstArrived(xs), 'dt' + dt).toBeLessThan(firstOff(xs)); expect(firstArrived(xs)).toBeLessThan(1200); }
  });
  it('before the end it is never called arrived (still approaching the real house)', () => { const xs = drive(14, 1); expect(xs.filter((x) => x.m < 985).every((x) => x.state === 'on')).toBe(true); });
  it('a loop that ends where it began does not arrive at the start', () => {
    const loop: Route = { ...route, shape: [...shape, ...shape.slice(0, 10).reverse()], target: { ...target, street: 'Bridge Road' } };
    const t = new RouteTracker(loop, TRACKER_DEFAULTS.drive); expect(t.update(at(0), 0, 10).state).toBe('on'); expect(t.update(at(40), 3000, 10).state).toBe('on');
  });
  it('the arrival card of a numbered address stays until Done or driving off, so the correction button can be used', () => { const a = readFileSync('App.tsx', 'utf8'); expect(a).toContain('movedOff(arrivedCard.at, pos)'); expect(a).not.toContain('30000 : 8000'); });
});
