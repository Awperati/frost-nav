import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { NetworkError, RerouteGate, TimeoutError, HttpError, describeFailure } from '../src/core/failure';
import { OFFLINE_NOTE, OFFLINE_SEARCH, isOffline, localMatches, quietWhileNavigating } from '../src/core/offline';
import { emptyPlaces, makeSaved, addRecent, setSlot } from '../src/core/places';
import { RouteTracker, TRACKER_DEFAULTS, cumulative } from '../src/core/progress';
import { nextPrompt } from '../src/core/guidance';
import { destination } from '../src/core/loop';
import { pointAlong } from '../src/core/deadReckon';
import type { Route } from '../src/core/valhalla';

function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
const noisy = (r: () => number, p: { lat: number; lon: number }) => { const n = () => Math.max(-8, Math.min(8, gauss(r) * 4)); return destination(destination(p, 90, n()), 0, n()); };
const load = (f: string): Route => JSON.parse(readFileSync(`tests/fixtures/${f}`, 'utf8'));
const app = readFileSync('App.tsx', 'utf8').replace(/\r\n/g, '\n');

describe('no network in the middle of a drive', () => {
  const mater = load('mackay-drive-mater.json'), cum = cumulative(mater.shape), V = 50 / 3.6;
  it('the route on the phone keeps guiding for two minutes with no server at all', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const r = rng(seed), tr = new RouteTracker(mater, TRACKER_DEFAULTS.drive), said = new Set<string>(), spoken: string[] = []; let lastAlong = 0, states = 0;
      for (let sec = 0; sec <= 120; sec++) {
        const p = tr.update(noisy(r, pointAlong(mater.shape, cum, 60 + V * sec)), 1_000_000 + sec * 1000, V);
        if (p.state !== 'on') states++; lastAlong = p.alongM;
        if (p.next) { const pr = nextPrompt(p.next, p.distToNextM, V, said, p.then); if (pr) spoken.push(pr.text); }
      }
      expect(states, `seed ${seed}`).toBe(0); expect(lastAlong).toBeGreaterThan(60 + V * 120 - 30); expect(spoken.length).toBeGreaterThan(0);
    }
  });
  it('a failed reroute is quiet while navigating: a small note, no message, no Retry button', () => {
    for (const e of [new NetworkError(), new TimeoutError(), new TypeError('Network request failed')]) { const f = describeFailure(e); expect(isOffline(f)).toBe(true); expect(quietWhileNavigating(f, true)).toBe(true); expect(quietWhileNavigating(f, false)).toBe(false); }
    expect(quietWhileNavigating(describeFailure(new HttpError(500)), true)).toBe(false); // a server fault is still told
    expect(app).toContain('if (quietWhileNavigating(f, !!tracker.current)) { setOffline(true); return; }');
    expect(OFFLINE_NOTE).toBe('Offline: using the saved route'); expect(app).toContain('{OFFLINE_NOTE}');
  });
  it('asks again with a growing wait, a handful of times in two minutes, not every fix', () => {
    const gate = new RerouteGate(), asked: number[] = [];
    for (let t = 0; t <= 120_000; t += 1000) if (gate.canStart(t)) { asked.push(t / 1000); gate.start(); gate.done(t + 2000, false); } // every fix is off route, the server never answers
    expect(asked.length).toBeLessThanOrEqual(5); expect(asked.length).toBeGreaterThanOrEqual(3);
    const gaps = asked.slice(1).map((x, i) => x - asked[i]); for (let i = 1; i < gaps.length; i++) expect(gaps[i]).toBeGreaterThanOrEqual(gaps[i - 1]); expect(gaps[0]).toBeGreaterThanOrEqual(16);
  });
  it('when the network is back, the next ask goes through at once and the note goes', () => {
    const gate = new RerouteGate(); gate.start(); gate.done(1000, false); gate.start(); gate.done(20_000, false); expect(gate.canStart(21_000)).toBe(false);
    gate.reset(); expect(gate.canStart(21_000)).toBe(true); // the 20 s look at the server found it answering (App: checkSession ok -> setOffline(false), gate.reset())
    expect(app).toContain("if (v === 'ok') { setOffline(false); gate.current.reset(); }"); expect(app).toContain('gate.current.done(Date.now(), true); setOffline(false);');
  });
  it('the map failing to load mid-trip is the same note, not an error line', () => expect(app).toContain("if (tracker.current) setOffline(true); else setMsg('The map could not load."));
  it('house numbers fail quietly and are not asked again for a minute (already so)', () => { const c = readFileSync('src/HouseNumbers.tsx', 'utf8'); expect(c).toContain('failed.current.set(k, Date.now())'); expect(c).not.toMatch(/setMsg|Alert/); });
});

describe('search with no network', () => {
  const places = [{ label: '49 Bridge Road, South Mackay', lat: -21.1638, lon: 149.1902 }, { label: 'Mater Hospital Mackay', lat: -21.14, lon: 149.17 }, { label: 'Caneland Central', lat: -21.12, lon: 149.18 }].reduce((s, p) => addRecent(s, p), setSlot(setSlot(emptyPlaces(), 'home', makeSaved({ lat: -21.2, lon: 149.2, label: '1 Home Street, Mackay' })), 'work', makeSaved({ lat: -21.15, lon: 149.16, label: 'Frost Technology depot' })));
  it('says one short line and offers the saved places that match what was typed', () => {
    expect(OFFLINE_SEARCH).toBe('No connection. Saved places still work.');
    expect(localMatches('mater', places).map((x) => x.title)).toEqual(['Mater Hospital Mackay']);
    expect(localMatches('home', places).map((x) => x.title)).toEqual(['Home']);
    expect(localMatches('frost dep', places).map((x) => x.title)).toEqual(['Work']);
    expect(localMatches('bridge 49', places)[0].place).toMatchObject({ lat: -21.1638, lon: 149.1902 });
    expect(localMatches('zzz', places)).toEqual([]); expect(localMatches('  ', places)).toEqual([]);
  });
  it('a saved place is a real choice: it carries its point and name', () => expect(localMatches('caneland', places)[0]).toMatchObject({ title: 'Caneland Central', subtitle: 'Recent', place: { lat: -21.12, lon: 149.18, label: 'Caneland Central' } }));
  it('is wired: no connection shows the line and the local matches, no Retry; Home, Work and recent still show with an empty box', () => {
    expect(app).toContain('setMsg(OFFLINE_SEARCH); setRetry(null); setResults(localMatches(q, places))'); expect(app).toContain('places.recent.slice(0, 5)');
  });
});

describe('a 5 km run loop at 3 m/s with a noisy GPS', () => {
  const loop = load('mackay-walk-loop5k.json'), cum = cumulative(loop.shape), total = cum[cum.length - 1], v = 3;
  function run(seed: number, mode: 'walk' | 'run') {
    const r = rng(seed), tr = new RouteTracker(loop, TRACKER_DEFAULTS[mode]), said = new Set<string>(), spoken: { sec: number; text: string; at: string }[] = [];
    let arrivedAt: number | null = null, off = 0, early = false;
    for (let sec = 1; v * sec < total + 60; sec++) {
      const s = Math.min(total, v * sec), p = tr.update(noisy(r, pointAlong(loop.shape, cum, s)), 1_000_000 + sec * 1000, v + gauss(r) * 0.3);
      if (p.state === 'off') off++;
      if (p.state === 'arrived') { arrivedAt = s; if (s < total - 25) early = true; break; }
      if (p.next) { const pr = nextPrompt(p.next, p.distToNextM, v, said, p.then, spoken.length ? sec - spoken[spoken.length - 1].sec : undefined); if (pr) spoken.push({ sec, text: pr.text, at: pr.at }); }
    }
    return { arrivedAt, off, early, spoken };
  }
  const runs = [1, 2, 3, 4, 5, 6].flatMap((seed) => (['walk', 'run'] as const).map((mode) => ({ seed, mode, ...run(seed, mode) })));
  it('is never called off route at running pace, and arrives at the end of the loop, not at the start', () => {
    for (const x of runs) { expect(x.off, `${x.mode} seed ${x.seed}`).toBe(0); expect(x.early, `${x.mode} seed ${x.seed}: arrived early`).toBe(false); expect(x.arrivedAt, `${x.mode} seed ${x.seed}`).not.toBeNull(); expect(x.arrivedAt!).toBeGreaterThanOrEqual(total - 25); }
  });
  it('speaks each turn a few times at most; only a "now" prompt comes less than 4 s after the one before, and never on the same second', () => {
    for (const x of runs) {
      for (let i = 1; i < x.spoken.length; i++) { const gap = x.spoken[i].sec - x.spoken[i - 1].sec; expect(gap, `${x.mode} seed ${x.seed} at ${x.spoken[i].sec}`).toBeGreaterThanOrEqual(x.spoken[i].at === 'now' ? 1 : 4); }
      expect(x.spoken.length, `${x.mode} seed ${x.seed}`).toBeLessThanOrEqual(loop.maneuvers.length * 3);
      expect(new Set(x.spoken.map((p) => `${p.sec}`)).size).toBe(x.spoken.length);
    }
  });
});

import { MIN_PROMPT_GAP_S } from '../src/core/guidance';
describe('two spoken prompts are never on top of each other', () => {
  const m = { text: 'Turn left onto Gold Street.', type: 15, lengthM: 100, timeS: 30, shapeStart: 5, shapeEnd: 6 };
  it('a far or near prompt right after another waits, is not lost, and a "now" prompt never waits', () => {
    const said = new Set<string>();
    expect(MIN_PROMPT_GAP_S).toBe(4);
    expect(nextPrompt(m, 70, 3, said, null, 2)).toBeNull(); expect(said.size).toBe(0); // too soon: nothing marked said
    expect(nextPrompt(m, 62, 3, said, null, 5)).toEqual({ at: 'far', text: 'In 60 metres, turn left onto Gold Street.' });
    expect(nextPrompt(m, 10, 3, said, null, 1)).toEqual({ at: 'now', text: 'Turn left onto Gold Street.' });
  });
  it('is wired: the app tells it how long since the last thing said', () => expect(readFileSync('App.tsx', 'utf8').replace(/\r\n/g, '\n')).toContain('said.current, p.then, (Date.now() - lastPromptAt.current) / 1000)'));
});
