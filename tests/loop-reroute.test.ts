// Leaving a loop (one wrong turn at 500 m of 3 km) rerouted you straight back to its start: the reroute asked only for the way to the route's end,
// and a loop ends where it began. The rest of the loop was thrown away. The reroute now goes back through points of the loop still ahead.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { distanceM, loopRejoin } from '../src/core/loop';
import { cumulative } from '../src/core/progress';

const LAT = -21.14, LON = 149.18, M_LAT = 111_320, M_LON = M_LAT * Math.cos((LAT * Math.PI) / 180);
const at = (x: number, y: number) => [LON + x / M_LON, LAT + y / M_LAT] as [number, number];
/** a square loop with sides of `side` metres, a point every 10 m, ending where it began */
const square = (side: number) => {
  const out: [number, number][] = [], n = side / 10;
  for (let i = 0; i < n; i++) out.push(at(i * 10, 0));
  for (let i = 0; i < n; i++) out.push(at(side, i * 10));
  for (let i = 0; i < n; i++) out.push(at(side - i * 10, side));
  for (let i = 0; i <= n; i++) out.push(at(0, side - i * 10));
  return out;
};
const alongOf = (shape: [number, number][], cum: number[], p: { lat: number; lon: number }) => {
  let best = 0, d = Infinity;
  shape.forEach((s, i) => { const e = distanceM({ lat: s[1], lon: s[0] }, p); if (e < d || (e === d && i > best)) { d = e; best = i; } });
  return { along: cum[best], off: d };
};

describe('the way back onto a loop', () => {
  it.each([[750, 500], [750, 0], [750, 2200], [2500, 800], [250, 100]])('sides of %s m, left at %s m: through the rest of the loop, in order, ending at its end', (side, left) => {
    const shape = square(side), cum = cumulative(shape), total = cum.at(-1)!, pts = loopRejoin(shape, cum, left);
    const end = pts.at(-1)!;
    expect([end.lon, end.lat]).toEqual(shape.at(-1));
    expect(pts.length).toBeGreaterThanOrEqual(3); expect(pts.length).toBeLessThanOrEqual(17);
    let last = left + 50;
    for (const p of pts.slice(0, -1)) { const a = alongOf(shape, cum, p); expect(a.off).toBeLessThan(8); expect(a.along).toBeGreaterThan(last); last = a.along; }
    expect(last).toBeLessThan(total - 50);
    // the way through them is about what was left of the loop, not the short cut home
    const walk = pts.reduce((m, p, i) => (i ? m + distanceM(pts[i - 1], p) : 0), 0);
    expect(walk).toBeGreaterThan(0.7 * (total - left - 120));
  });
  it('almost home: just the end', () => {
    const shape = square(750), cum = cumulative(shape);
    expect(loopRejoin(shape, cum, 2800)).toEqual([{ lat: shape.at(-1)![1], lon: shape.at(-1)![0] }]);
    expect(loopRejoin(shape, cum, 5000)).toEqual([{ lat: shape.at(-1)![1], lon: shape.at(-1)![0] }]);
  });
  it('is what the app asks for when a loop (no destination) goes off route', () => {
    const app = readFileSync('App.tsx', 'utf8').replace(/\r\n/g, '\n');
    expect(app).toContain('...(dest ? [...via, dest] : loopRejoin(route.shape, t.cum, t.alongM))');
    expect(app).not.toContain('dest ?? { lat: end[1], lon: end[0] }');
  });
});
