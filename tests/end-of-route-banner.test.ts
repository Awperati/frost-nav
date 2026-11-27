// Seen on the emulator: stopped at the very end of a route, the banner went back to the FIRST instruction ("Drive west on Ninth Lane", 0 m).
// No manoeuvre was left "ahead" in the last 3 m, so the screen fell back to the one meant for before the first GPS fix.
import { describe, expect, it } from 'vitest';
import { RouteTracker, TRACKER_DEFAULTS } from '../src/core/progress';
import { bannerText, tripLine } from '../src/core/guidance';
import { noticeText } from '../src/core/tripNotice';
import type { Route } from '../src/core/valhalla';

const LAT = -21.14, LON = 149.18, north = (m: number) => ({ lat: LAT + m / 111_320, lon: LON });
const shape = Array.from({ length: 101 }, (_, i) => [LON, north(i * 10).lat] as [number, number]);
const route: Route = {
  distanceM: 1000, timeS: 100, shape,
  maneuvers: [{ text: 'Drive west on Ninth Lane.', type: 1, lengthM: 1000, timeS: 100, shapeStart: 0, shapeEnd: 100 }, { text: 'You have arrived at your destination.', type: 4, lengthM: 0, timeS: 0, shapeStart: 100, shapeEnd: 100 }],
};
const driveTo = (endM: number) => {
  const tr = new RouteTracker(route, TRACKER_DEFAULTS.drive);
  let t = 0;
  for (let m = 0; m < 990; m += 10) tr.update(north(m), (t += 1000), 10, 0);
  return tr.update(north(endM), (t += 1000), 5, 0);
};

describe('the last metres of a route', () => {
  it.each([998, 1000, 1004])('at %s m the next thing is still the arrival', (m) => {
    const p = driveTo(m);
    expect(p.next).toBe(route.maneuvers[1]);
    expect(bannerText(p.next!, p.distToNextM)).toBe('Destination in 10 m');
    expect(tripLine(p.next, p.distToNextM, p.remainingM)).toBe('0.0 km left');
    expect(noticeText('x', p.next, p.distToNextM).text).toMatch(/^Destination in /);
    expect(p.then).toBeNull();
  });
});
