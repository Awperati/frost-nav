// Drives a real route with made-up GPS fixes and runs the same steps as App.tsx on every fix (tracker, reroute gate, spoken prompts).
import { cumulative, RouteTracker, TRACKER_DEFAULTS } from '../../src/core/progress';
import { nextPrompt } from '../../src/core/guidance';
import { RerouteGate } from '../../src/core/failure';
import type { Route } from '../../src/core/valhalla';
import type { Mode } from '../../src/core/intents';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const loadRoute = (name: string): Route => JSON.parse(readFileSync(join(process.cwd(), 'tests', 'fixtures', `${name}.json`), 'utf8'));

const R = 6371008.8, rad = (d: number) => (d * Math.PI) / 180, deg = (r: number) => (r * 180) / Math.PI;
export interface Pt { lat: number; lon: number }
/** Seeded random numbers, so a failing run can be repeated. */
export function rng(seed: number) { let a = seed; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
export const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
export const metresBetween = (a: Pt, b: Pt) => Math.hypot(rad(b.lon - a.lon) * Math.cos(rad((a.lat + b.lat) / 2)), rad(b.lat - a.lat)) * R;
export const offset = (p: Pt, eastM: number, northM: number): Pt => ({ lat: p.lat + deg(northM / R), lon: p.lon + deg(eastM / (R * Math.cos(rad(p.lat)))) });

export class Line {
  cum: number[];
  constructor(public route: Route) { this.cum = cumulative(route.shape); }
  get total() { return this.cum[this.cum.length - 1]; }
  /** Point and heading (degrees from north) at s metres along the route. */
  at(s: number): Pt & { bearing: number } {
    const sh = this.route.shape; s = Math.max(0, Math.min(this.total, s));
    let i = 1; while (i < sh.length - 1 && this.cum[i] < s) i++;
    const a = sh[i - 1], b = sh[i], seg = this.cum[i] - this.cum[i - 1] || 1, t = (s - this.cum[i - 1]) / seg;
    const lon = a[0] + (b[0] - a[0]) * t, lat = a[1] + (b[1] - a[1]) * t;
    const e = rad(b[0] - a[0]) * Math.cos(rad(a[1])), n = rad(b[1] - a[1]);
    return { lat, lon, bearing: (deg(Math.atan2(e, n)) + 360) % 360 };
  }
}

export interface Fix { t: number; p: Pt; speed: number; truthS: number; truth: Pt }
export interface TraceOpts {
  speed: number;              // cruising speed, m/s
  noiseM?: number;            // GPS error, metres (1 sigma, each axis)
  outlierEvery?: number;      // every Nth fix is 30-60 m out
  stops?: { atM: number; forS: number }[];       // stopped (traffic lights) when reaching atM
  dropouts?: { fromM: number; toM: number }[];   // no fixes while truth is in this stretch (tunnel)
  wrongTurn?: { atM: number; lengthM: number };  // leave the route sideways here and carry on in a straight line
  uTurn?: { atM: number; backM: number };        // turn round here and go back along the route
  jitterM?: { minM: number; maxM: number };      // every fix is this far from the truth (uniform between), in a random direction, on top of noiseM
  canyon?: { atM: number; offsetM: number; fixes: number };  // urban canyon: when reaching atM, the next `fixes` reported fixes are all offsetM to the side (reflections)
  everyS?: number;            // the phone reports only every Nth second (battery saver); the car still moves every second
  seed?: number;
}
/** One fix per second. Stops when the route is finished or after the wrong turn / U-turn has gone on long enough. */
export function makeTrace(line: Line, o: TraceOpts): Fix[] {
  const rand = rng(o.seed ?? 1), out: Fix[] = [];
  let canyonLeft = -1;
  let s = 0, t = 0, stopLeft = 0, doneStops = new Set<number>(), mode: 'route' | 'wrong' | 'back' = 'route', wrongStart: (Pt & { bearing: number }) | null = null, wrongDist = 0, backLeft = 0;
  while (t < 4 * 3600) {
    let v = o.speed;
    const stop = (o.stops ?? []).findIndex((x, i) => !doneStops.has(i) && s >= x.atM);
    if (stop >= 0) { doneStops.add(stop); stopLeft = o.stops![stop].forS; }
    if (stopLeft > 0) { v = 0; stopLeft--; }
    let truth: Pt;
    if (mode === 'route') {
      s += v;
      if (o.wrongTurn && s >= o.wrongTurn.atM) { mode = 'wrong'; wrongStart = line.at(s); }
      if (o.uTurn && s >= o.uTurn.atM) { mode = 'back'; backLeft = o.uTurn.backM; }
      truth = line.at(s);
      if (mode === 'wrong') truth = wrongStart!;
    } else if (mode === 'wrong') {
      wrongDist += v; const b = rad(wrongStart!.bearing + 90);
      truth = offset(wrongStart!, Math.sin(b) * wrongDist, Math.cos(b) * wrongDist);
      if (wrongDist >= o.wrongTurn!.lengthM) { out.push(fixFor(t, truth, v, s, o, rand, out.length)); break; }
    } else {
      const step = Math.min(v, backLeft); s -= step; backLeft -= step; truth = line.at(s);
      if (backLeft <= 0) { out.push(fixFor(t, truth, v, s, o, rand, out.length)); break; }
    }
    t++;
    const inDrop = (o.dropouts ?? []).some((d) => s >= d.fromM && s <= d.toM);
    const report = !o.everyS || t % o.everyS === 0;
    if (!inDrop && report) {
      const fx = fixFor(t, truth, v, s, o, rand, out.length);
      if (o.canyon && canyonLeft < 0 && s >= o.canyon.atM) canyonLeft = o.canyon.fixes;
      if (o.canyon && canyonLeft > 0) { const b = rad(line.at(s).bearing + 90); fx.p = offset(fx.p, Math.sin(b) * o.canyon.offsetM, Math.cos(b) * o.canyon.offsetM); canyonLeft--; }
      out.push(fx);
    }
    if (mode === 'route' && s >= line.total + 5) { for (let k = 1; k <= 20; k++) if (!o.everyS || (t + k) % o.everyS === 0) out.push(fixFor(t + k, line.at(line.total), 0, line.total, o, rand, out.length)); break; } // parked at the end, the phone keeps reporting
  }
  return out;
}
function fixFor(tSec: number, truth: Pt, v: number, s: number, o: TraceOpts, rand: () => number, n: number): Fix {
  const sd = o.noiseM ?? 0;
  let e = gauss(rand) * sd, nn = gauss(rand) * sd;
  if (o.outlierEvery && n > 0 && n % o.outlierEvery === 0) { const d = 30 + rand() * 30, a = rand() * 2 * Math.PI; e += Math.sin(a) * d; nn += Math.cos(a) * d; }
  if (o.jitterM) { const d = o.jitterM.minM + rand() * (o.jitterM.maxM - o.jitterM.minM), a = rand() * 2 * Math.PI; e += Math.sin(a) * d; nn += Math.cos(a) * d; }
  return { t: 1_700_000_000_000 + tSec * 1000, p: offset(truth, e, nn), speed: Math.max(0, v + gauss(rand) * (sd ? 0.3 : 0)), truthS: s, truth };
}

export interface Spoken { t: number; at: string; text: string; maneuverIdx: number; trueDistM: number }
export interface SimResult {
  spoken: Spoken[]; reroutes: { t: number; truthS: number; awayM: number }[]; arrived: { t: number; truthS: number; endDistM: number } | null;
  falseOff: number; maxJumpM: number; fixes: number; alongs: number[];
  /** what the screen shows on every fix: km left and the distance to the next turn (and which turn) */
  remaining: number[]; toNext: { idx: number; m: number }[];
}
/** Run the app's per-fix logic over a trace. Stops at the first reroute (the sim then has a new route; the tests look at the timing). */
export function runApp(line: Line, mode: Mode, trace: Fix[]): SimResult {
  const tracker = new RouteTracker(line.route, TRACKER_DEFAULTS[mode]);
  const gate = new RerouteGate(); const said = new Set<string>();
  const res: SimResult = { spoken: [], reroutes: [], arrived: null, falseOff: 0, maxJumpM: 0, fixes: trace.length, alongs: [], remaining: [], toNext: [] };
  const man = line.route.maneuvers;
  let lastAlong: number | null = null; const wasOffTruth = (f: Fix) => metresBetween(f.truth, line.at(f.truthS)) > 5;
  for (const f of trace) {
    const p = tracker.update(f.p, f.t, f.speed);
    res.alongs.push(p.alongM); res.remaining.push(p.remainingM); res.toNext.push({ idx: p.next ? line.route.maneuvers.indexOf(p.next) : -1, m: p.distToNextM });
    if (lastAlong !== null) res.maxJumpM = Math.max(res.maxJumpM, Math.abs(p.alongM - lastAlong));
    lastAlong = p.alongM;
    if (p.state === 'arrived') { const end = line.route.shape[line.route.shape.length - 1]; res.arrived = { t: f.t, truthS: f.truthS, endDistM: metresBetween(f.truth, { lat: end[1], lon: end[0] }) }; return res; }
    if (p.state === 'off') {
      if (!wasOffTruth(f)) res.falseOff++;
      if (gate.canStart(f.t)) { gate.start(); res.reroutes.push({ t: f.t, truthS: f.truthS, awayM: metresBetween(f.truth, line.at(f.truthS)) }); return res; }
      continue;
    }
    if (p.next) {
      const pr = nextPrompt(p.next, p.distToNextM, f.speed, said, p.then);
      if (pr) { const idx = man.indexOf(p.next); res.spoken.push({ t: f.t, at: pr.at, text: pr.text, maneuverIdx: idx, trueDistM: line.cum[p.next.shapeStart] - f.truthS }); }
    }
  }
  return res;
}
