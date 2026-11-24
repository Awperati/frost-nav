import { describe, it, expect } from 'vitest';
import { GPS_OLD, GPS_UPDATES, arrowHeading, arrowPolygon, glideMs, lerpHeading, lerpPlace, metersPerPixel, remainingLine } from '../src/core/puck';
import { cumulative } from '../src/core/progress';

describe('GPS update rate', () => {
  it('is half the old distance filter and half the old time between updates', () => {
    expect(GPS_UPDATES.distanceInterval).toBe(GPS_OLD.distanceInterval / 2);
    expect(GPS_UPDATES.timeInterval).toBe(GPS_OLD.timeInterval / 2);
    expect(GPS_UPDATES).toEqual({ distanceInterval: 1, timeInterval: 500 });
  });
});

describe('arrowHeading', () => {
  it('follows the GPS course while moving', () => expect(arrowHeading(10, 95, 8)).toBe(95));
  it('keeps the last heading when slow or stopped', () => { expect(arrowHeading(40, 200, 0.5)).toBe(40); expect(arrowHeading(40, 200, 0)).toBe(40); expect(arrowHeading(40, 200, null)).toBe(40); });
  it('keeps the last heading when the GPS gives no course', () => { expect(arrowHeading(40, -1, 10)).toBe(40); expect(arrowHeading(40, null, 10)).toBe(40); expect(arrowHeading(40, NaN, 10)).toBe(40); });
  it('wraps 360 to 0', () => expect(arrowHeading(0, 360, 5)).toBe(0));
});

describe('arrowPolygon', () => {
  const at = { lat: -33.87, lon: 151.21 };
  const tip = (heading: number) => { const r = arrowPolygon(at, heading, 40).geometry.coordinates[0][0]; return { dLat: (r[1] - at.lat) * 111_320, dLon: (r[0] - at.lon) * 111_320 * Math.cos((at.lat * Math.PI) / 180) }; };
  it('is a closed ring of 5 points', () => { const r = arrowPolygon(at, 0, 40).geometry.coordinates[0]; expect(r).toHaveLength(5); expect(r[0]).toEqual(r[4]); });
  it('points north at heading 0 (tip 20 m north)', () => { const t = tip(0); expect(t.dLat).toBeCloseTo(20, 1); expect(t.dLon).toBeCloseTo(0, 1); });
  it('points east at 90', () => { const t = tip(90); expect(t.dLon).toBeCloseTo(20, 1); expect(t.dLat).toBeCloseTo(0, 1); });
  it('points south at 180 and west at 270', () => { expect(tip(180).dLat).toBeCloseTo(-20, 1); expect(tip(270).dLon).toBeCloseTo(-20, 1); });
  it('keeps its size when rotated', () => {
    const len = (h: number) => { const [a, b] = [arrowPolygon(at, h, 40).geometry.coordinates[0][0], arrowPolygon(at, h, 40).geometry.coordinates[0][2]]; return Math.hypot((a[0] - b[0]) * 111_320 * Math.cos((at.lat * Math.PI) / 180), (a[1] - b[1]) * 111_320); };
    expect(len(0)).toBeCloseTo(len(137), 1);
  });
  it('is centred about where you are (tip ahead, tail behind)', () => {
    const ring = arrowPolygon(at, 0, 40).geometry.coordinates[0];
    const lats = ring.map((p) => (p[1] - at.lat) * 111_320);
    expect(Math.max(...lats)).toBeGreaterThan(0); expect(Math.min(...lats)).toBeLessThan(0);
  });
});

describe('metersPerPixel', () => {
  it('halves with each zoom level', () => expect(metersPerPixel(17, -33.87) / metersPerPixel(18, -33.87)).toBeCloseTo(2, 5));
  it('is about 0.5 m per pixel at zoom 17 in Sydney', () => { const m = metersPerPixel(17, -33.87); expect(m).toBeGreaterThan(0.45); expect(m).toBeLessThan(0.55); });
});

describe('remainingLine', () => {
  const shape: [number, number][] = [[151.0, -33.0], [151.001, -33.0], [151.002, -33.0], [151.003, -33.0]];
  const cum = cumulative(shape);
  it('starts at your snapped position and keeps only points ahead', () => {
    const along = (cum[1] + cum[2]) / 2;
    const r = remainingLine(shape, cum, along, { lat: -33.0, lon: 151.0015 });
    expect(r).toEqual([[151.0015, -33.0], [151.002, -33.0], [151.003, -33.0]]);
  });
  it('at the start it is the whole route (the snapped point stands in for the first one)', () => { const r = remainingLine(shape, cum, 0, { lat: -33.0, lon: 151.0 }); expect(r).toHaveLength(shape.length); expect(r.at(-1)).toEqual(shape.at(-1)); });
  it('never shrinks below two points, even past the end', () => { const r = remainingLine(shape, cum, cum.at(-1)! + 50, { lat: -33.0, lon: 151.003 }); expect(r.length).toBeGreaterThanOrEqual(2); });
  it('only ever gets shorter as you move along', () => {
    let prev = Infinity;
    for (let a = 0; a <= cum.at(-1)!; a += 20) { const n = remainingLine(shape, cum, a, { lat: -33.0, lon: 151.0 + a / 93_000 }).length; expect(n).toBeLessThanOrEqual(prev); prev = n; }
  });
});

describe('gliding between fixes', () => {
  it('lerpPlace is the middle at 0.5', () => expect(lerpPlace({ lat: 0, lon: 0 }, { lat: 2, lon: 4 }, 0.5)).toEqual({ lat: 1, lon: 2 }));
  it('lerpHeading takes the short way round 350 to 10', () => { expect(lerpHeading(350, 10, 0.5)).toBe(0); expect(lerpHeading(10, 350, 0.5)).toBe(0); });
  it('lerpHeading ends on the target', () => expect(lerpHeading(30, 100, 1)).toBeCloseTo(100, 5));
  it('glide time follows the gap between fixes, kept between 0.2 and 1 s', () => { expect(glideMs(500)).toBe(500); expect(glideMs(50)).toBe(200); expect(glideMs(5000)).toBe(1000); });
});
