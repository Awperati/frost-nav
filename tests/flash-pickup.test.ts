// A Flash link (pickup -> drop-off) opened away from the pickup: the first reroute went straight to the drop-off and the pickup was gone.
// Until you have been there, a reroute goes to the pickup first.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { pickupVisited } from '../src/core/flash';
import { buildRouteRequest, mapRoute } from '../src/core/valhalla';
import { cumulative } from '../src/core/progress';

const LAT = -21.14, LON = 149.18, M_LAT = 111_320, M_LON = M_LAT * Math.cos((LAT * Math.PI) / 180);
const p = (northM: number, eastM = 0) => ({ lat: LAT + northM / M_LAT, lon: LON + eastM / M_LON });
const shape = Array.from({ length: 101 }, (_, i) => [LON, p(i * 10).lat] as [number, number]), cum = cumulative(shape);
const stopAt = (i: number) => [{ shapeStart: 0 }, { shapeStart: i, stop: true }, { shapeStart: 100 }];
const plain = [{ shapeStart: 0 }, { shapeStart: 100 }];

describe('have you been to the pickup', () => {
  it('yes when you are by it, no when you are not', () => {
    expect(pickupVisited(p(0, 30), p(0), shape, cum, plain, 0, false)).toBe(true);
    expect(pickupVisited(p(0, 900), p(0), shape, cum, plain, 0, false)).toBe(false);
    expect(pickupVisited(p(500, 900), p(500), shape, cum, stopAt(50), 0, false)).toBe(false);
  });
  it('a pickup set back from the road counts at the road: the start of the first route', () => {
    expect(pickupVisited(p(0), p(0, 200), shape, cum, plain, 0, true)).toBe(true);
  });
  it('an older route still on the screen when the link arrives is not proof (it does not start by the pickup)', () => {
    expect(pickupVisited(p(0), p(0, 3000), shape, cum, plain, 0, true)).toBe(false);
  });
  it('and on a rerouted trip, when you have driven past the stop on it', () => {
    expect(pickupVisited(p(520), p(500, 200), shape, cum, stopAt(50), 520, true)).toBe(true);
    expect(pickupVisited(p(300), p(500, 200), shape, cum, stopAt(50), 300, true)).toBe(false);
    expect(pickupVisited(p(520), p(500, 200), shape, cum, stopAt(50), 520, false)).toBe(false); // off the route: not proof
  });
});

describe('a route with the pickup on the way', () => {
  it('the pickup is a stop you may turn round at, other middle points stay pass-through', () => {
    const req = buildRouteRequest([p(0), { ...p(100), stop: true }, p(200), p(300)], 'drive') as any;
    expect(req.locations.map((l: any) => l.type)).toEqual(['break', 'break', 'through', 'break']);
  });
  it('the end of the first part says "pickup", not "destination", and is not an arrival', () => {
    const leg = (...m: [number, string][]) => ({ shape: '??AA', maneuvers: m.map(([type, instruction]) => ({ type, instruction, length: 0.1, time: 10, begin_shape_index: 0, end_shape_index: 1 })) });
    const r = mapRoute({ trip: { status: 0, summary: { length: 1, time: 100 }, legs: [leg([1, 'Drive north.'], [6, 'Your destination is on the left.']), leg([1, 'Drive on.'], [4, 'You have arrived at your destination.'])] } });
    expect(r.maneuvers.map((m) => [m.type, m.text, m.stop ?? false])).toEqual([[1, 'Drive north.', false], [8, 'Stop at the pickup.', true], [1, 'Drive on.', false], [4, 'You have arrived at your destination.', false]]);
    expect(r.maneuvers[1].verbal).toBe('Stop at the pickup.');
  });
  it('is what the app asks for when it reroutes before the pickup', () => {
    const app = readFileSync('App.tsx', 'utf8').replace(/\r\n/g, '\n');
    expect(app).toContain('const via = pickup && visited.current !== pickup ? [{ ...pickup, stop: true }] : [];');
    expect(app).toContain('...(dest ? [...via, dest] : loopRejoin(route.shape, t.cum, t.alongM))');
    expect(app).toContain('if (pickup && visited.current !== pickup && pickupVisited(pos, pickup, route.shape, t.cum, route.maneuvers, t.alongM, p.state ===');
  });
});
