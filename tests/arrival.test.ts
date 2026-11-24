import { describe, it, expect } from 'vitest';
import { ARRIVAL_DEFAULTS, ArrivalDetector, formatTrip } from '../src/core/arrival';
import { RouteTracker, TRACKER_DEFAULTS } from '../src/core/progress';
import { destination } from '../src/core/loop';
import type { Route } from '../src/core/valhalla';

const start = { lat: -33.8688, lon: 151.2093 };
const shape: [number, number][] = Array.from({ length: 11 }, (_, i) => { const p = destination(start, 90, i * 100); return [p.lon, p.lat]; });
const route: Route = { distanceM: 1000, timeS: 100, shape, maneuvers: [
  { text: 'Drive east.', type: 1, lengthM: 900, timeS: 90, shapeStart: 0, shapeEnd: 9 },
  { text: 'You have arrived.', type: 4, lengthM: 0, timeS: 0, shapeStart: 10, shapeEnd: 10 },
] };
const at = (m: number, side = 0) => { const p = destination(start, 90, m); return side ? destination(p, 0, side) : p; };
const drive = () => new RouteTracker(route, TRACKER_DEFAULTS.drive);
const walk = () => new RouteTracker(route, TRACKER_DEFAULTS.walk);

describe('arrive within about 30 m driving, 15 m walking (along the snapped route)', () => {
  it('driving: 25 m before the end for two fixes in a row arrives', () => { const t = drive(); t.update(at(900), 0, 8); expect(t.update(at(975), 1000, 8).state).not.toBe('arrived'); expect(t.update(at(978), 2000, 8).state).toBe('arrived'); });
  it('driving: 60 m before the end does not arrive', () => { const t = drive(); for (let i = 0; i < 5; i++) expect(t.update(at(940), i * 1000, 8).state).toBe('on'); });
  it('walking: 25 m before the end is too far, 10 m arrives', () => {
    const t = walk(); for (let i = 0; i < 3; i++) expect(t.update(at(975), i * 1000, 1.4).state).toBe('on');
    t.update(at(990), 4000, 1.4); expect(t.update(at(991), 5000, 1.4).state).toBe('arrived');
  });
  it('uses the distance along the route, not only the straight line (a road that loops back past the place)', () => {
    // 20 m straight-line from the end but still 400 m of route to drive (the other side of a long block): not arrived
    const loop: Route = { ...route, shape: [...shape, ...Array.from({ length: 5 }, (_, i) => { const p = destination(at(1000), 0, (i + 1) * 100); return [p.lon, p.lat] as [number, number]; })] };
    const t = new RouteTracker({ ...loop, target: destination(start, 90, 1000) }, TRACKER_DEFAULTS.drive);
    t.update(at(900), 0, 8);
    expect(t.update(destination(at(1000), 90, 10), 1000, 8).state).not.toBe('arrived');
  });
});

describe('GPS jitter does not trigger arrival early', () => {
  it('one fix inside the radius is not enough', () => { const t = drive(); t.update(at(900), 0, 8); expect(t.update(at(985), 1000, 8).state).not.toBe('arrived'); expect(t.update(at(900), 2000, 8).state).toBe('on'); });
  it('bouncing in and out never arrives', () => { const t = drive(); let s = 'on'; for (let i = 0; i < 20; i++) s = t.update(at(i % 2 ? 985 : 930), i * 1000, 8).state; expect(s).toBe('on'); });
  it('the start of a loop that ends where it began does not arrive', () => {
    const loop: Route = { ...route, shape: [...shape, ...shape.slice().reverse()], maneuvers: [] };
    const t = new RouteTracker(loop, TRACKER_DEFAULTS.run);
    for (let i = 0; i < 6; i++) expect(t.update(start, i * 1000, 0).state).toBe('on'); // standing at the start, stopped
  });
  it('stopping at a red light 50 m before the end is not arrival', () => { const t = drive(); t.update(at(900), 0, 8); for (let i = 1; i < 12; i++) expect(t.update(at(950), i * 1000, 0).state).toBe('on'); });
});

describe('passed the last turn and stopped nearby', () => {
  it('parked 40 m past the destination: arrives (it is within 60 m of the place at the end of the route)', () => {
    const t = drive(); t.update(at(900), 0, 8); t.update(at(1000), 1000, 5);
    expect(t.update(at(1040), 2000, 0).state).toBe('arrived');
  });
  it('on the other side of the street (30 m across) and stopped, arrives', () => {
    const t = drive(); t.update(at(900), 0, 8); t.update(at(990), 1000, 5);
    const across = at(985, 30);
    t.update(across, 2000, 0);
    expect(t.update(across, 3000, 0).state).toBe('arrived');
  });
  it('the stop rule: 35 m short of the end (outside the 30 m radius), stopped 3 s near the place, arrives', () => {
    const t = drive(); t.update(at(900), 0, 8);
    expect(t.update(at(965), 1000, 0).state).toBe('on'); expect(t.update(at(965), 3000, 0).state).toBe('on');
    expect(t.update(at(965), 4000, 0).state).toBe('arrived');
  });
  it('the same spot while still moving does not arrive', () => { const t = drive(); t.update(at(900), 0, 8); for (let i = 1; i < 10; i++) expect(t.update(at(965), i * 1000, 6).state).toBe('on'); });
  it('stopped far from the place (300 m past) does not arrive', () => { const t = drive(); t.update(at(900), 0, 8); t.update(at(1000), 1000, 8); for (let i = 2; i < 12; i++) expect(t.update(at(1300), i * 1000, 0).state).not.toBe('arrived'); });
  it('a stop that is interrupted starts the 3 s again', () => {
    const t = drive(); t.update(at(900), 0, 8);
    t.update(at(965), 1000, 0); t.update(at(965), 2500, 3); // moves again
    expect(t.update(at(965), 3000, 0).state).toBe('on'); expect(t.update(at(965), 5900, 0).state).toBe('on');
    expect(t.update(at(965), 6000, 0).state).toBe('arrived');
  });
  it('walking uses a smaller area: stopped 50 m past is too far, stopped 20 m short arrives', () => {
    const far = walk(); far.update(at(900), 0, 1.4); far.update(at(1000), 1000, 1.4);
    for (let i = 2; i < 10; i++) expect(far.update(at(1050), i * 1000, 0).state).not.toBe('arrived');
    const near = walk(); near.update(at(900), 0, 1.4);
    near.update(at(980), 2000, 0); near.update(at(980), 4000, 0);
    expect(near.update(at(980), 5000, 0).state).toBe('arrived');
  });
});

describe('arrive once, never again', () => {
  it('the detector says arrived once and stays arrived', () => {
    const d = new ArrivalDetector(ARRIVAL_DEFAULTS.drive);
    const near = { remainingM: 10, alongM: 990, totalM: 1000, endDistM: 10, speedMs: 5 };
    expect(d.step(near)).toBe(false); expect(d.step(near)).toBe(true);
    expect(d.step({ ...near, remainingM: 900, alongM: 100, endDistM: 900 })).toBe(true); // driving away changes nothing
    expect(d.arrived).toBe(true);
  });
  it('the tracker stays arrived when you drive off', () => { const t = drive(); t.update(at(600), -20_000, 5); t.update(at(990), 0, 5); t.update(at(995), 1000, 5); expect(t.update(at(2000), 2000, 15).state).toBe('arrived'); });
});

describe('formatTrip', () => {
  it('formats short, minutes and hours', () => { expect(formatTrip(20)).toBe('less than a minute'); expect(formatTrip(12 * 60)).toBe('12 min'); expect(formatTrip(65 * 60)).toBe('1 h 05 min'); expect(formatTrip(125 * 60)).toBe('2 h 05 min'); });
});
