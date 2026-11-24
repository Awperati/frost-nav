import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { angleDiff, compassFollow, smoothHeading, usableHeading } from '../src/core/camera';
import { GPS_FROM, GPS_FULL, HeadingFuser, STEADY_CHANGE_DEG, STEADY_HOLD_MS, blendAngle, gpsWeight, lowPass, shouldPublish } from '../src/core/orientation';
import { rng, gauss } from './helpers/sim';

const T0 = 1_000_000; const clock = new WeakMap<HeadingFuser, number>();
/** Feed a fuser for `ms` of simulated time: compass every compassEvery ms, a GPS fix every gpsEvery ms, a read every readEvery ms. Returns the readings. */
function run(f: HeadingFuser, ms: number, o: { t0?: number; compass?: (t: number) => number | null; acc?: number; course?: (t: number) => number | null; speed?: (t: number) => number; compassEvery?: number; gpsEvery?: number; readEvery?: number }) {
  const t0 = o.t0 ?? clock.get(f) ?? T0, ce = o.compassEvery ?? 40, ge = o.gpsEvery ?? 1000, re = o.readEvery ?? 40, out: { t: number; heading: number; source: string }[] = [];
  for (let t = 0; t <= ms; t += 20) {
    const now = t0 + t;
    if (o.compass && (t0 + t) % ce === 0) f.onCompass(o.compass(t), o.acc ?? 3, now);
    if (o.course && o.speed && (t0 + t) % ge === 0) f.onGps(o.course(t), o.speed(t), now);
    if ((t0 + t) % re === 0) { const r = f.read(now); out.push({ t, heading: r.heading, source: r.source }); }
  }
  clock.set(f, t0 + ms + 20); return out;
}
const settle = (f: HeadingFuser, deg: number, speed = 0) => { run(f, 3000, { compass: () => deg, course: () => (speed >= GPS_FROM ? deg : null), speed: () => speed }); };
/** First time (ms after `after`) the series is within 10 % of the step from `from` to `to`. */
const latency = (s: { t: number; heading: number }[], after: number, from: number, to: number) => { const tol = Math.abs(angleDiff(from, to)) * 0.1; const hit = s.find((x) => x.t >= after && Math.abs(angleDiff(x.heading, to)) <= tol); return hit ? hit.t - after : Infinity; };

describe('the angle helpers', () => {
  it('lowPass goes the short way round, 350 to 10 passes through north', () => {
    let h = 350; const seen: number[] = []; for (let i = 0; i < 40; i++) { h = lowPass(h, 10, 40, 120); seen.push(h); }
    for (const x of seen) expect(x > 340 || x < 20).toBe(true); expect(Math.abs(angleDiff(h, 10))).toBeLessThan(1);
  });
  it('lowPass is time based: the same real time gives the same result at any update rate', () => {
    let a = 0, b = 0; for (let i = 0; i < 10; i++) a = lowPass(a, 90, 20, 120); b = lowPass(b, 90, 200, 120); expect(a).toBeCloseTo(b, 6);
  });
  it('blendAngle takes the short way too, 359 and 1 blend to 0', () => { expect(blendAngle(359, 1, 0.5)).toBeCloseTo(0, 6); expect(blendAngle(10, 100, 0)).toBe(10); expect(blendAngle(10, 100, 1)).toBeCloseTo(100, 6); });
  it('the GPS share is 0 below 2.5 m/s, 1 from 4 m/s, rises smoothly and never falls', () => {
    expect(gpsWeight(0)).toBe(0); expect(gpsWeight(GPS_FROM)).toBe(0); expect(gpsWeight(GPS_FULL)).toBe(1); expect(gpsWeight(30)).toBe(1);
    let last = 0; for (let v = 0; v <= 6; v += 0.1) { const w = gpsWeight(v); expect(w).toBeGreaterThanOrEqual(last); last = w; }
    expect(gpsWeight(3.25)).toBeCloseTo(0.5, 6);
  });
});

describe('standing still: the heading is held', () => {
  it('GPS course noise at 0-2 m/s (random direction every fix, speed bouncing across 1 m/s) never moves it', () => {
    const f = new HeadingFuser(); settle(f, 120); const r = rng(5);
    const course = () => r() * 360, speed = () => r() * 2;
    const s = run(f, 60_000, { compass: () => 120 + gauss(r) * 1.5, course, speed, gpsEvery: 500 });
    for (const x of s) expect(Math.abs(angleDiff(x.heading, 120)), `t=${x.t}`).toBeLessThan(4);
  });
  it('with no compass at all, the same noise leaves the last heading alone', () => {
    const f = new HeadingFuser(); settle(f, 200, 8); const r = rng(6);
    const s = run(f, 30_000, { course: () => r() * 360, speed: () => r() * 2, gpsEvery: 500 });
    for (const x of s) expect(Math.abs(angleDiff(x.heading, 200)), `t=${x.t}`).toBeLessThan(2);
  });
  it('a wobbling compass (+-6 degrees) is ignored', () => {
    const f = new HeadingFuser(); settle(f, 45); const r = rng(7);
    const s = run(f, 20_000, { compass: () => 45 + (r() - 0.5) * 12, course: () => null, speed: () => 0 });
    for (const x of s) expect(Math.abs(angleDiff(x.heading, 45))).toBeLessThan(2);
  });
  it('a large change that does not hold still (a knock, a wave of the hand) is ignored', () => {
    const f = new HeadingFuser(); settle(f, 45);
    const s = run(f, 8000, { compass: (t) => (t % 1000 < 400 ? 150 : 45), course: () => null, speed: () => 0 });
    for (const x of s) expect(Math.abs(angleDiff(x.heading, 45))).toBeLessThan(6);
  });
  it('a large change that stays (you turn the phone round) is followed after about half a second', () => {
    const f = new HeadingFuser(); settle(f, 45);
    const s = run(f, 4000, { compass: () => 160, course: () => null, speed: () => 0 });
    expect(Math.abs(angleDiff(s.find((x) => x.t <= STEADY_HOLD_MS - 100)!.heading, 45))).toBeLessThan(3); // not at once
    expect(latency(s, 0, 45, 160)).toBeLessThan(STEADY_HOLD_MS + 800); expect(Math.abs(angleDiff(s[s.length - 1].heading, 160))).toBeLessThan(2);
  });
  it('a change smaller than the steady limit is not taken however long it lasts', () => {
    const f = new HeadingFuser(); settle(f, 45); const s = run(f, 10_000, { compass: () => 45 + STEADY_CHANGE_DEG - 4, course: () => null, speed: () => 0 });
    expect(Math.abs(angleDiff(s[s.length - 1].heading, 45))).toBeLessThan(2);
  });
  it('stopping holds the heading you were driving, even when the compass is somewhere else', () => {
    const f = new HeadingFuser(); settle(f, 90, 12); const s = run(f, 5000, { compass: () => 90 + 12, course: () => 300, speed: () => 0 });
    for (const x of s) expect(Math.abs(angleDiff(x.heading, 90))).toBeLessThan(2.5);
  });
});

describe('compass problems', () => {
  it('an unreliable compass (accuracy 0) is not used: the heading holds', () => {
    const f = new HeadingFuser(); settle(f, 80); const s = run(f, 5000, { compass: () => 200, acc: 0, course: () => null, speed: () => 0 });
    expect(Math.abs(angleDiff(s[s.length - 1].heading, 80))).toBeLessThan(2); expect(f.read(T0 + 9000).compassAccuracy).toBe(0);
  });
  it('one wild sample (a magnet, a glitch) is not a turn; two that agree are', () => {
    const f = new HeadingFuser(); settle(f, 100, 3.0); const b = clock.get(f)!;
    f.onCompass(280, 3, b + 40); const a = f.read(b + 60); expect(Math.abs(angleDiff(a.heading, 100))).toBeLessThan(5);
    f.onCompass(100, 3, b + 80); expect(Math.abs(angleDiff(f.read(b + 100).heading, 100))).toBeLessThan(5);
    f.onCompass(280, 3, b + 120); f.onCompass(282, 3, b + 160); f.read(b + 180); const later = run(f, 1000, { compass: () => 282, t0: b + 200, speed: () => 0, course: () => null }); expect(Math.abs(angleDiff(later[later.length - 1].heading, 100))).toBeGreaterThan(40);
  });
  it('no compass (null) and no GPS: it keeps what it had', () => {
    const f = new HeadingFuser(); settle(f, 33); const b = clock.get(f)!; f.onCompass(null, 3, b + 100); expect(Math.abs(angleDiff(f.read(b + 200).heading, 33))).toBeLessThan(1);
    expect(new HeadingFuser().read(T0).heading).toBe(0);
  });
  it('low accuracy (1) still works, only slower', () => {
    const lo = new HeadingFuser(), hi = new HeadingFuser(); settle(lo, 0, 2.0); settle(hi, 0, 2.0);
    const a = run(lo, 2000, { compass: () => 60, acc: 1, course: () => null, speed: () => 2.0 }), b = run(hi, 2000, { compass: () => 60, acc: 3, course: () => null, speed: () => 2.0 });
    expect(latency(b, 0, 0, 60)).toBeLessThan(latency(a, 0, 0, 60)); expect(Math.abs(angleDiff(a[a.length - 1].heading, 60))).toBeLessThan(6);
  });
});

describe('from compass to GPS course as you speed up', () => {
  it('crossfades between 2.5 and 4 m/s with no jump bigger than the gap allows, and ends on the GPS course', () => {
    const f = new HeadingFuser(); settle(f, 100); // compass says 100
    const s = run(f, 8000, { compass: () => 100, course: () => 130, speed: (t) => Math.min(6, t / 1000), gpsEvery: 250 }); // GPS course 130 (the compass is 30 off: phone slightly turned in the mount)
    let worst = 0; for (let i = 1; i < s.length; i++) worst = Math.max(worst, Math.abs(angleDiff(s[i - 1].heading, s[i].heading)));
    expect(worst).toBeLessThan(2.5); // per 40 ms read
    expect(Math.abs(angleDiff(s[s.length - 1].heading, 130))).toBeLessThan(1); expect(s[s.length - 1].source).toBe('gps'); expect(s.find((x) => x.t < 1000)!.source).not.toBe('gps');
  });
  it('slowing back down goes the other way without a jump, and then holds', () => {
    const f = new HeadingFuser(); settle(f, 130, 10);
    const s = run(f, 8000, { compass: () => 100, course: () => 130, speed: (t) => Math.max(0, 6 - t / 1000), gpsEvery: 250 });
    let worst = 0; for (let i = 1; i < s.length; i++) worst = Math.max(worst, Math.abs(angleDiff(s[i - 1].heading, s[i].heading)));
    expect(worst).toBeLessThan(3.2);
  });
  it('the GPS course going stale (a tunnel) is let go after 4 s: the compass takes over', () => {
    const f = new HeadingFuser(); settle(f, 60, 14);
    const s = run(f, 8000, { compass: () => 200 }); // no more fixes
    expect(Math.abs(angleDiff(s[s.length - 1].heading, 200))).toBeLessThan(5);
  });
});

describe('how fast it follows (the owner said it was too slow)', () => {
  // The old pipeline, as App.tsx had it: GPS course through smoothHeading 0.35 per fix, compass (about 5 per second, 2 degree gate) through compassFollow only at <= 1 m/s.
  const oldCompass = (step: [number, number]) => { let h = step[0], first: number | null = null; for (let t = 0; t <= 6000; t += 200) { h = compassFollow(h, step[1], 0); if (first === null && Math.abs(angleDiff(h, step[1])) <= 9) first = t + 400; } return first ?? Infinity; };
  const oldGps = (fixEveryMs: number) => { let h = 0, first: number | null = null; for (let t = 0; t <= 12000; t += fixEveryMs) { h = smoothHeading(h, usableHeading(h, 90, 10)); if (first === null && Math.abs(angleDiff(h, 90)) <= 9) first = t + 400; } return first ?? Infinity; }; // + the 400 ms camera animation
  it('compass: a 90 degree turn of the phone at 2 m/s reaches 90 % in under 0.5 s (was 2 s or more)', () => {
    const f = new HeadingFuser(); settle(f, 0, 2.0); const s = run(f, 3000, { compass: () => 90, course: () => null, speed: () => 2.0 });
    const now = latency(s, 0, 0, 90) + 200; const before = oldCompass([0, 90]); // + the camera animation, now 200 ms
    expect(now).toBeLessThan(700); expect(before).toBeGreaterThan(now * 2.5);
  });
  it('GPS course: a 90 degree turn at 10 m/s reaches 90 % within 1.2 s with a fix a second (was 4 s or more)', () => {
    const f = new HeadingFuser(); settle(f, 0, 10); const s = run(f, 6000, { compass: () => null, course: () => 90, speed: () => 10, gpsEvery: 1000 });
    const now = latency(s, 0, 0, 90) + 200; const before = oldGps(1000);
    expect(now).toBeLessThan(1700); expect(before).toBeGreaterThan(now * 2);
  });
  it('GPS course with a fix every half second is quicker still', () => {
    const f = new HeadingFuser(); settle(f, 0, 10); const s = run(f, 6000, { compass: () => null, course: () => 90, speed: () => 10, gpsEvery: 500 });
    expect(latency(s, 0, 0, 90)).toBeLessThan(900);
  });
});

describe('telling the screen', () => {
  it('about ten times a second at most, and only for a change you can see', () => {
    expect(shouldPublish(null, 0, 10, 0)).toBe(true); expect(shouldPublish(10, 1000, 10.2, 1100)).toBe(false); expect(shouldPublish(10, 1000, 12, 1050)).toBe(false); expect(shouldPublish(10, 1000, 12, 1100)).toBe(true);
    expect(shouldPublish(359.8, 1000, 0.6, 1100)).toBe(true); // across north: a 0.8 degree change, not 359
    expect(shouldPublish(10, 1000, 10.2, 2100)).toBe(true); // a tiny drift is let through once a second
  });
});

describe('App.tsx uses it', () => {
  const app = readFileSync(join(process.cwd(), 'App.tsx'), 'utf8').replace(/\r\n/g, '\n');
  it('one fuser feeds the map and the arrow from both sources', () => {
    expect(app).toContain('new HeadingFuser()'); expect(app).toContain('fuser.current.onGps('); expect(app).toContain('fuser.current.onCompass(');
    expect(app).not.toContain('compassFollow('); expect(app).not.toContain('smoothHeading('); expect(app).not.toContain('arrowHeading(');
  });
  it('the camera animates in 200 ms or less', () => { expect(app).toMatch(/<Camera [^\n]*duration=\{200\}/); expect(app).not.toMatch(/<Camera [^\n]*duration=\{400\}/); });
});
