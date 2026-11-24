import { describe, it, expect } from 'vitest';
import { angleDiff, followPadding, norm360, smoothHeading, usableHeading, FOLLOW_PITCH } from '../src/core/camera';
import { FOLLOW, ROAD_COLORS, ROUTE_COLOR, navyStyle } from '../src/mapStyle';

describe('follow camera', () => {
  it('pitch is 45 degrees, not top-down', () => { expect(FOLLOW_PITCH).toBe(45); expect(FOLLOW.pitch).toBe(45); });
  it('angleDiff takes the short way', () => { expect(angleDiff(350, 10)).toBe(20); expect(angleDiff(10, 350)).toBe(-20); });
  it('norm360 wraps', () => { expect(norm360(-10)).toBe(350); expect(norm360(370)).toBe(10); });
  it('smoothHeading crosses north without spinning', () => expect(smoothHeading(350, 10, 0.5)).toBeCloseTo(0));
  it('keeps old heading when nearly stopped', () => expect(usableHeading(90, 200, 0.2)).toBe(90));
  it('takes gps heading when moving', () => expect(usableHeading(90, 200, 5)).toBe(200));
  it('ignores invalid heading', () => expect(usableHeading(90, -1, 5)).toBe(90));
  it('puck sits low: top padding is 45% of the screen', () => expect(followPadding(2000).top).toBe(900));
});

describe('map style', () => {
  const st: any = navyStyle('http://x/{z}/{x}/{y}.pbf');
  it('background is the Frost navy', () => expect(st.layers[0].paint['background-color']).toBe('#0a1a28'));
  it('credits OSM', () => expect(st.sources.osm.attribution).toContain('OpenStreetMap'));
  it('no road is drawn in the route colour', () => { expect(ROAD_COLORS).not.toContain(ROUTE_COLOR); const lines = st.layers.filter((l: any) => l.type === 'line'); expect(lines.every((l: any) => l.paint['line-color'] !== ROUTE_COLOR)).toBe(true); });
  it('has 3D buildings for the tilted view', () => expect(st.layers.some((l: any) => l.type === 'fill-extrusion')).toBe(true));
});

import { COMPASS_DEADBAND, cameraBearing, compassFollow, compassReading } from '../src/core/camera';
describe('compass when slow or stopped', () => {
  it('prefers true north, then magnetic, else none', () => { expect(compassReading(90, 80)).toBe(90); expect(compassReading(-1, 80)).toBe(80); expect(compassReading(-1, -1)).toBeNull(); expect(compassReading(null, undefined)).toBeNull(); expect(compassReading(360, 0)).toBe(0); });
  it('turns the map toward the compass when stopped', () => { const h = compassFollow(0, 90, 0); expect(h).toBeGreaterThan(0); expect(h).toBeLessThanOrEqual(90); });
  it('keeps turning each update until it gets there', () => { let h = 0; for (let i = 0; i < 20; i++) h = compassFollow(h, 90, 0); expect(Math.abs(h - 90)).toBeLessThan(COMPASS_DEADBAND); });
  it('ignores wobble inside the dead band', () => expect(compassFollow(100, 100 + COMPASS_DEADBAND - 1, 0)).toBe(100));
  it('takes the short way round 350 to 10', () => { const h = compassFollow(350, 10, 0); expect(h === 0 || h > 350 || h < 10).toBe(true); expect(angleDiff(350, h)).toBeGreaterThan(0); });
  it('is ignored while driving (the GPS course leads)', () => expect(compassFollow(100, 200, 8)).toBe(100));
  it('no compass keeps the heading', () => expect(compassFollow(100, null, 0)).toBe(100));
});
describe('north up', () => {
  it('uses 0 in north-up and the heading otherwise', () => { expect(cameraBearing(137, true)).toBe(0); expect(cameraBearing(137, false)).toBe(137); });
});
