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
