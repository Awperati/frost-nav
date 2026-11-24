import { describe, it, expect } from 'vitest';
import { overLimit, RouteTracker, TRACKER_DEFAULTS, buildTraceRequest, cumulative, encodePolyline6, limitAt, mapSpeedLimits, snap } from '../src/core/progress';
import { decodePolyline6, type Route } from '../src/core/valhalla';
import { destination } from '../src/core/loop';

// A straight 1 km route heading east from Sydney CBD, one point every 100 m, with a turn 600 m along.
const start = { lat: -33.8688, lon: 151.2093 };
const shape: [number, number][] = Array.from({ length: 11 }, (_, i) => { const p = destination(start, 90, i * 100); return [p.lon, p.lat]; });
const route: Route = {
  distanceM: 1000, timeS: 100, shape,
  maneuvers: [
    { text: 'Drive east.', type: 1, lengthM: 600, timeS: 60, shapeStart: 0, shapeEnd: 6 },
    { text: 'Turn right.', type: 10, lengthM: 400, timeS: 40, shapeStart: 6, shapeEnd: 10 },
    { text: 'You have arrived.', type: 4, lengthM: 0, timeS: 0, shapeStart: 10, shapeEnd: 10 },
  ],
};
const at = (m: number, side = 0) => { const p = destination(start, 90, m); return side ? destination(p, 0, side) : p; };

describe('snap', () => {
  const cum = cumulative(shape);
  it('total length is about 1 km', () => expect(cum[10]).toBeGreaterThan(995));
  it('a point on the line has ~0 distance', () => expect(snap(shape, cum, at(450), 0).distFromRouteM).toBeLessThan(1));
  it('reports metres along', () => expect(snap(shape, cum, at(450), 0).alongM).toBeCloseTo(450, -1));
  it('reports side distance', () => expect(snap(shape, cum, at(450, 40), 0).distFromRouteM).toBeCloseTo(40, 0));
  it('clamps before the start and past the end', () => {
    expect(snap(shape, cum, at(-200), 0).alongM).toBeCloseTo(0, 0);
    expect(snap(shape, cum, at(1300), 0).alongM).toBeCloseTo(cum[10], 0);
  });
});

describe('tracker', () => {
  const mk = () => new RouteTracker(route, TRACKER_DEFAULTS.drive);
  it('finds the next turn and distance to it', () => {
    const p = mk().update(at(400));
    expect(p.state).toBe('on'); expect(p.next?.text).toBe('Turn right.'); expect(p.distToNextM).toBeCloseTo(200, -1); expect(p.remainingM).toBeCloseTo(600, -1);
  });
  it('GPS jitter: fixes bouncing in and out never reach off', () => { const t = mk(); let s = 'on'; for (let i = 0; i < 20; i++) s = t.update(at(300 + i * 5, i % 2 ? 120 : 0), i * 1000).state; expect(s).toBe('on'); });
  it('three far fixes are not enough until six seconds have passed (driving)', () => { const t = mk(); t.update(at(300, 120), 0); t.update(at(310, 120), 2000); expect(t.update(at(320, 120), 4000).state).toBe('on'); expect(t.update(at(330, 120), 5900).state).toBe('on'); expect(t.update(at(340, 120), 6000).state).toBe('off'); });
  it('walking waits ten seconds', () => { const t = new RouteTracker(route, TRACKER_DEFAULTS.walk); t.update(at(300, 60), 0); t.update(at(305, 60), 4000); expect(t.update(at(310, 60), 9000).state).toBe('on'); expect(t.update(at(315, 60), 10000).state).toBe('off'); });
  it('coming back to the route restarts the clock', () => { const t = mk(); t.update(at(300, 120), 0); t.update(at(310, 120), 2000); t.update(at(320), 3000); t.update(at(330, 120), 4000); t.update(at(340, 120), 5000); expect(t.update(at(350, 120), 9000).state).toBe('on'); });
  it('one stray fix is not off route', () => { const t = mk(); expect(t.update(at(300, 120)).state).toBe('on'); });
  it('three fixes in a row off the line is off route', () => {
    const t = mk(); t.update(at(300, 120)); t.update(at(310, 120));
    expect(t.update(at(320, 120)).state).toBe('off');
  });
  it('coming back onto the line resets the count', () => {
    const t = mk(); t.update(at(300, 120)); t.update(at(310, 120)); t.update(at(320));
    expect(t.update(at(330, 120)).state).toBe('on');
  });
  it('walking is stricter than driving', () => {
    const t = new RouteTracker(route, TRACKER_DEFAULTS.walk);
    t.update(at(300, 40)); t.update(at(310, 40));
    expect(t.update(at(320, 40)).state).toBe('off');
    expect(mk().update(at(300, 40)).state).toBe('on');
  });
  it('arrives near the end (two fixes in a row)', () => { const t = mk(); t.update(at(900)); expect(t.update(at(985)).state).toBe('on'); expect(t.update(at(986)).state).toBe('arrived'); });
  it('does not arrive at the start of a loop that ends where it began', () => {
    const loop: Route = { ...route, shape: [...shape, ...shape.slice().reverse()], maneuvers: [] };
    const t = new RouteTracker(loop, TRACKER_DEFAULTS.run);
    expect(t.update(start).state).toBe('on');
  });
  it('arrives at the end of a loop', () => {
    const loop: Route = { ...route, shape: [...shape, ...shape.slice().reverse()], maneuvers: [] };
    const t = new RouteTracker(loop, TRACKER_DEFAULTS.run);
    const along = (d: number) => (d <= 1000 ? at(d) : at(2000 - d)); // out 1 km and back again, 10 s per 100 m
    for (let d = 100, ms = 0; d < 2000; d += 100, ms += 10_000) expect(t.update(along(d), ms).state).toBe('on'); // passing the start on the way out does not count as arriving
    t.update(start, 200_000); expect(t.update(start, 201_000).state).toBe('arrived');
  });
  it('arrives at the asked-for place even when the road end is 80 m short of it', () => {
    const target = destination(at(1000), 0, 80); // a point in a park, off the road
    const t = new RouteTracker({ ...route, target }, TRACKER_DEFAULTS.drive);
    t.update(at(900));
    expect(t.update(at(1000)).state).not.toBe('arrived');
    t.update(target);
    expect(t.update(target).state).toBe('arrived');
  });
  it('stays arrived', () => { const t = mk(); t.update(at(600)); t.update(at(990)); t.update(at(991)); expect(t.update(at(2000)).state).toBe('arrived'); });
});

describe('speed limits and polyline', () => {
  it('encode then decode returns the same points', () => {
    const back = decodePolyline6(encodePolyline6(shape));
    expect(back).toHaveLength(shape.length);
    back.forEach((p, i) => { expect(p[0]).toBeCloseTo(shape[i][0], 5); expect(p[1]).toBeCloseTo(shape[i][1], 5); });
  });
  it('maps edges to limits and ignores missing or 255', () => {
    const l = mapSpeedLimits({ edges: [{ speed_limit: 60, begin_shape_index: 0, end_shape_index: 4 }, { begin_shape_index: 4, end_shape_index: 6 }, { speed_limit: 255, begin_shape_index: 6, end_shape_index: 10 }] });
    expect(l).toEqual([{ fromIndex: 0, toIndex: 4, kph: 60 }]);
  });
  it('limitAt picks the stretch', () => { const l = [{ fromIndex: 0, toIndex: 4, kph: 60 }, { fromIndex: 4, toIndex: 9, kph: 80 }]; expect(limitAt(l, 2)).toBe(60); expect(limitAt(l, 4)).toBe(80); expect(limitAt(l, 12)).toBeNull(); });
  it('builds a trace request', () => { const r: any = buildTraceRequest(shape); expect(r.shape_match).toBe('edge_walk'); expect(r.filters.attributes).toContain('edge.speed_limit'); });
});

describe('puck snapping and limit warning', () => {
  it('snapped point lies on the route line', () => {
    const t = new RouteTracker(route, TRACKER_DEFAULTS.drive);
    const p = t.update(at(450, 20));
    const back = snap(shape, cumulative(shape), p.snapped, 0);
    expect(back.distFromRouteM).toBeLessThan(0.5);
    expect(back.alongM).toBeCloseTo(450, -1);
  });
  it('moves the dot at most the side distance', () => {
    const t = new RouteTracker(route, TRACKER_DEFAULTS.drive);
    const raw = at(450, 20); const p = t.update(raw);
    const moved = Math.hypot((p.snapped.lat - raw.lat) * 111320, (p.snapped.lon - raw.lon) * 111320 * Math.cos(raw.lat * Math.PI / 180));
    expect(moved).toBeCloseTo(20, 0);
  });
  it('over the limit only by more than 1 km/h', () => { expect(overLimit(61, 60)).toBe(false); expect(overLimit(62, 60)).toBe(true); expect(overLimit(40, 60)).toBe(false); });
  it('no limit data is never over', () => expect(overLimit(200, null)).toBe(false));
});
