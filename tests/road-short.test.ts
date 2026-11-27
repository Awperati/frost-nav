// The routing sweep: the router ends on the nearest road, and when that is well short of the place the trip never said "arrived"
// (Mackay Airport 60 m, Queens Park on foot 300 m, a forest pin 806 m). The GPS kept running until End.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RouteTracker, TRACKER_DEFAULTS, roadEndsNote } from '../src/core/progress';
import type { Route } from '../src/core/valhalla';

const LAT = -21.14, LON = 149.18, M_LAT = 111_320, M_LON = M_LAT * Math.cos((LAT * Math.PI) / 180);
const north = (m: number, eastM = 0) => ({ lat: LAT + m / M_LAT, lon: LON + eastM / M_LON });
/** A straight road 1 km north; the place asked for is `gapM` east of where the road ends. */
const road = (gapM: number, street?: string): Route => {
  const shape = Array.from({ length: 101 }, (_, i) => [LON, north(i * 10).lat] as [number, number]);
  return { distanceM: 1000, timeS: 100, shape, maneuvers: [{ text: 'Head north.', type: 1, lengthM: 1000, timeS: 100, shapeStart: 0, shapeEnd: 100 }, { text: 'Arrive.', type: 4, lengthM: 0, timeS: 0, shapeStart: 100, shapeEnd: 100 }], target: { ...north(1000, gapM), ...(street ? { street } : {}) } };
};
const drive = (route: Route, mode: 'drive' | 'walk', toM: number, standS = 0) => {
  const tr = new RouteTracker(route, TRACKER_DEFAULTS[mode]), speed = mode === 'drive' ? 10 : 1.4;
  let t = 0, at: number | null = null, state = 'on';
  for (let m = 0; m <= toM && at === null; m += speed) { state = tr.update(north(m), (t += 1000), speed, 0).state; if (state === 'arrived') at = m; }
  for (let s = 0; s < standS && at === null; s++) { state = tr.update(north(toM), (t += 1000), 0, null).state; if (state === 'arrived') at = toM; }
  return { at, state, tr, t };
};

describe('the road stops short of the place', () => {
  it.each([[60.5, 'drive'], [241, 'drive'], [806, 'drive'], [7800, 'drive'], [50, 'drive'], [300, 'walk'], [28, 'walk']] as const)('%s m short (%s): arrives at the end of the road', (gap, mode) => {
    expect(drive(road(gap), mode, 1000, 30).at).not.toBeNull();
  });
  it('a numbered address far behind the road arrives too', () => { expect(drive(road(120, 'Bridge Road'), 'drive', 1000, 30).at).not.toBeNull(); });
  it('but not before the end of the road', () => {
    for (const [gap, mode] of [[241, 'drive'], [300, 'walk']] as const) expect(drive(road(gap), mode, 1000, 30).at!, `${gap}`).toBeGreaterThan(940);
    expect(drive(road(806), 'drive', 800, 30).at).toBeNull(); // parked 200 m before the end
  });
});

describe('ordinary trips are as before', () => {
  it('place by the road: arrives close to it, not early', () => {
    for (const [gap, mode, from] of [[0, 'drive', 965], [20, 'drive', 965], [40, 'drive', 965], [10, 'walk', 980]] as const) {
      const r = drive(road(gap), mode, 1000, 30);
      expect(r.at, `${gap} ${mode}`).not.toBeNull(); expect(r.at!, `${gap} ${mode}`).toBeGreaterThanOrEqual(from);
    }
  });
  it('place close but still ahead: standing 80 m before the end is not arriving', () => { expect(drive(road(20), 'drive', 920, 60).at).toBeNull(); });
  it('turning off half way is still "off route" (so it reroutes), also when the road stops short', () => {
    for (const gap of [0, 300]) {
      const { tr, t } = drive(road(gap), 'drive', 500);
      let now = t, state = 'on';
      for (let i = 1; i <= 15; i++) state = tr.update(north(500, i * 12), (now += 1000), 12, 90).state;
      expect(state, `${gap}`).toBe('off');
    }
  });
});

describe('the note about a road that stops short', () => {
  it('is said only when it is far, in few words', () => {
    expect(roadEndsNote(road(806))).toBe('Road ends 810 m from the place');
    expect(roadEndsNote(road(7800))).toBe('Road ends 7.8 km from the place');
    for (const g of [0, 60, 190]) expect(roadEndsNote(road(g))).toBeNull();
    expect(roadEndsNote({ ...road(0), target: undefined })).toBeNull();
  });
  it('shows while driving and on the arrival card', () => {
    const app = readFileSync(join(process.cwd(), 'App.tsx'), 'utf8').replace(/\r\n/g, '\n');
    expect(app).toContain('{!!route && !!roadEndsNote(route) && <Text style={s.sub}>{roadEndsNote(route)}</Text>}');
    expect(app).toContain('{!!arrivedCard.note && <Text style={s.sub}>{arrivedCard.note}</Text>}');
  });
});
