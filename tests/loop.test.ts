import { describe, expect, it } from 'vitest';
import { loopGood, loopQuality, searchLoop, pickOnContour, bearingDeg, LOOP_BUDGET, LOOP_TRIES, CIRCLE_TRIES } from '../src/core/loop';
import { NetworkError, PlainError, RateLimitedError, TimeoutError } from '../src/core/failure';
import type { Route } from '../src/core/valhalla';

const start = { lat: -21.14, lon: 149.19 };
const mk = (distanceM: number, shape: [number, number][] = [[149.19, -21.14], [149.2, -21.14], [149.2, -21.13], [149.19, -21.14]], uturns = 0): Route => ({
  distanceM, timeS: 1, shape, maneuvers: Array.from({ length: uturns }, () => ({ text: '', type: 12, lengthM: 1, timeS: 1, shapeStart: 0, shapeEnd: 1 })),
});

describe('loopQuality', () => {
  it('length error is a fraction of the target', () => expect(loopQuality(mk(5500), 5000).err).toBeCloseTo(0.1));
  it('a route that goes out and back on the same road retraces half', () => {
    const q = loopQuality(mk(5000, [[149.19, -21.14], [149.2, -21.14], [149.19, -21.14]]), 5000);
    expect(q.retrace).toBeCloseTo(0.5);
  });
  it('a round trip has no retrace', () => expect(loopQuality(mk(5000), 5000).retrace).toBe(0));
  it('counts U-turns', () => expect(loopQuality(mk(5000, undefined, 2), 5000).uturns).toBe(2));
  it('good = within 10%, retrace at most 15%, no U-turn', () => {
    expect(loopGood({ err: 0.09, retrace: 0.1, uturns: 0 })).toBe(true);
    expect(loopGood({ err: 0.11, retrace: 0, uturns: 0 })).toBe(false);
    expect(loopGood({ err: 0, retrace: 0.2, uturns: 0 })).toBe(false);
    expect(loopGood({ err: 0, retrace: 0, uturns: 1 })).toBe(false);
  });
});

describe('searchLoop', () => {
  it('stops at the first good loop', async () => {
    let n = 0;
    const r = await searchLoop(start, 5000, 0, async () => { n++; return mk(5100); });
    expect(n).toBe(1); expect(r.distanceM).toBe(5100);
  });
  it('keeps trying other shapes, then returns the best one (a U-turn loses to a clean loop)', async () => {
    const lengths = [5050, 5050, 5200]; let n = 0;
    const r = await searchLoop(start, 5000, 0, async () => { const i = n++; return i < 2 ? mk(lengths[i], undefined, 1) : mk(lengths[2]); });
    expect(n).toBe(3); expect(r.distanceM).toBe(5200);
  });
  it('never makes more calls than the budget', async () => {
    let n = 0;
    await searchLoop(start, 5000, 0, async () => { n++; return mk(9000); });
    expect(n).toBe(Math.min(LOOP_BUDGET - 4, LOOP_TRIES.length));
    n = 0;
    await searchLoop(start, 5000, 0, async () => { n++; return mk(9000); }, undefined, 4);
    expect(n).toBe(3); // 4 calls in all; the last one is kept for repairing a U-turn
  });
  it('a different direction is tried each time', async () => {
    const firsts: number[] = [];
    await searchLoop(start, 5000, 0, async (pts) => { firsts.push(Math.round(pts[1].lat * 1e4)); return mk(9000); });
    expect(new Set(firsts).size).toBeGreaterThan(5);
  });
  it('a place with no route for one shape moves on to the next', async () => {
    let n = 0;
    const r = await searchLoop(start, 5000, 0, async () => { if (n++ === 0) throw new PlainError('none'); return mk(5000); });
    expect(n).toBe(2); expect(r.distanceM).toBe(5000);
  });
  it('a server limit after one result returns that result', async () => {
    let n = 0;
    const r = await searchLoop(start, 5000, 0, async () => { if (n++ === 1) throw new RateLimitedError(30); return mk(7000); });
    expect(r.distanceM).toBe(7000); expect(n).toBe(2);
  });
  it('a server limit with nothing yet is thrown', async () => {
    await expect(searchLoop(start, 5000, 0, async () => { throw new RateLimitedError(30); })).rejects.toBeInstanceOf(RateLimitedError);
  });
  it('resizes the circle when far off', async () => {
    const sizes: number[] = [];
    await searchLoop(start, 5000, 0, async (pts) => { sizes.push(Math.hypot(pts[1].lat - start.lat, pts[1].lon - start.lon)); return mk(10000); }, undefined, 4);
    expect(sizes[2]).toBeLessThan(sizes[0] * 1.2); // the second try is smaller than the first would be at the same shape
  });
});

describe('contour loops', () => {
  // a ring of points 1 km around the start, every 10 degrees
  const ring = Array.from({ length: 36 }, (_, i) => { const b = i * 10 * Math.PI / 180; return { lat: start.lat + Math.cos(b) * 0.009, lon: start.lon + Math.sin(b) * 0.009 }; });
  it('picks a contour point in the asked direction', () => {
    const p = pickOnContour(start, ring, 90)!;
    expect(Math.abs(bearingDeg(start, p) - 90)).toBeLessThan(26);
  });
  it('circles first, then the contour once the circles are used up', async () => {
    let routes = 0, contours = 0;
    await searchLoop(start, 5000, 0, async () => { routes++; return mk(9000); }, async () => { contours++; return ring; });
    expect(contours).toBeGreaterThan(0);
    expect(routes).toBeGreaterThan(CIRCLE_TRIES);
    expect(routes + contours).toBeLessThanOrEqual(LOOP_BUDGET);
  });
  it('the contour waypoints form start, two contour points, start', async () => {
    const seen: number[] = [];
    await searchLoop(start, 5000, 0, async (p) => { seen.push(p.length); return mk(9000); }, async () => ring, 14);
    expect(seen.slice(CIRCLE_TRIES).every((n) => n === 4)).toBe(true);
  });
  it('a contour service that is missing is skipped, not an error', async () => {
    let n = 0;
    const r = await searchLoop(start, 5000, 0, async () => (n++ < 11 ? mk(9000) : mk(5000)), async () => { throw new PlainError('404'); });
    expect(r.distanceM).toBe(5000);
  });
  it('a server limit on the contour call ends the search with the best loop', async () => {
    const r = await searchLoop(start, 5000, 0, async () => mk(9000), async () => { throw new RateLimitedError(30); });
    expect(r.distanceM).toBe(9000);
  });
  it('good loop from the contour is returned', async () => {
    let n = 0;
    const r = await searchLoop(start, 5000, 0, async (p) => { n++; return p.length === 4 && n > CIRCLE_TRIES ? mk(5000) : mk(9000); }, async () => ring);
    expect(r.distanceM).toBe(5000);
  });
});

describe('a slow connection', () => {
  it('stops after the time limit and returns the best loop so far', async () => {
    let t = 0, n = 0;
    const r = await searchLoop(start, 5000, 0, async () => { n++; t += 20000; return mk(9000); }, undefined, undefined, 45000, () => t);
    expect(n).toBe(3); expect(r.distanceM).toBe(9000);
  });
  it('with no loop yet, running out of time is a timeout error', async () => {
    let t = 0;
    const p = searchLoop(start, 5000, 0, async () => { t += 50000; throw new PlainError('none'); }, undefined, undefined, 45000, () => t);
    await expect(p).rejects.toBeInstanceOf(TimeoutError);
  });
  it('no signal at the first call is a network error, not a generic one', async () => {
    await expect(searchLoop(start, 5000, 0, async () => { throw new NetworkError(); })).rejects.toBeInstanceOf(NetworkError);
  });
});
