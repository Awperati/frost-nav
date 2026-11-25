// Bugs a phone would hit that the earlier tests did not: found by reading the run code against the device test list.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RunTracker, finishedFromSnapshot } from '../src/core/run';
import { lineToString } from '../src/core/runHistory';
import { parseActive, serializeActive } from '../src/core/runStorage';
import { destination } from '../src/core/loop';

const src = (f: string) => readFileSync(join(process.cwd(), f), 'utf8').replace(/\r\n/g, '\n');
const T0 = 20_000_000, H = 3_600_000, START = { lat: -21.14, lon: 149.18 };
const at = (m: number, t: number, bearing = 90) => ({ ...destination(START, bearing, m), t, accuracy: 5 });
function runTo(goalM: number, metres: number) { const tr = new RunTracker(goalM, 70, T0); let t = T0; for (let s = 0; s * 3 <= metres; s++) { t = T0 + s * 1000; tr.feed(at(3 * s, t)); } return { tr, t }; }

describe('carrying on a run after the app was killed hours ago', () => {
  it('the clock does not include the time the app was closed', () => {
    const { tr, t } = runTo(5000, 1500), snap = parseActive(serializeActive(tr.snapshot(t)))!; // 500 s into the run
    const back = t + 3 * H, rt = RunTracker.restore(snap, 70, back);
    expect(rt.stats(back).elapsedS).toBe(500); expect(rt.stats(back + 10_000).elapsedS).toBe(510);
    const rec = rt.summary(back + 60_000, ''); expect(rec.timeS).toBe(560); expect(rec.startedAt).toBe(T0); expect(rec.id).toBe(String(T0)); // still the same run, same date
  });
  it('without the time given it works as before (the checkpoint time)', () => { const { tr, t } = runTo(5000, 900), rt = RunTracker.restore(tr.snapshot(t), 70); expect(rt.stats(t).elapsedS).toBe(Math.round((t - T0) / 1000)); });
  it('the drive home is not counted: a first fix 5 km away two hours later only starts the line again', () => {
    const { tr, t } = runTo(5000, 1500), before = tr.stats(t).distM, rt = RunTracker.restore(tr.snapshot(t), 70, t + 2 * H);
    expect(rt.feed(at(6500, t + 2 * H))).toEqual([]); expect(rt.stats(t + 2 * H).distM).toBe(before);
    rt.feed(at(6503, t + 2 * H + 1000)); rt.feed(at(6506, t + 2 * H + 2000)); rt.feed(at(6509, t + 2 * H + 3000)); const d = rt.stats(t + 2 * H + 3000).distM; expect(d).toBeGreaterThan(before + 5); expect(d).toBeLessThan(before + 20); // and counting goes on from there
  });
  it('a pause of more than 15 minutes with no fixes is a pause, not running; a few minutes (a tunnel) still counts', () => {
    const a = runTo(5000, 600), b = runTo(5000, 600);
    a.tr.feed(at(1800, a.t + 20 * 60_000)); expect(a.tr.stats(a.t + 20 * 60_000).distM).toBeLessThan(620);
    b.tr.feed(at(800, b.t + 5 * 60_000)); expect(b.tr.stats(b.t + 5 * 60_000).distM).toBeGreaterThan(790);
  });
  it('a gap anchor makes no event, even if it lands past the turn point', () => {
    const { tr, t } = runTo(2000, 800); expect(tr.feed(at(1500, t + 30 * 60_000))).toEqual([]); expect(tr.stats(t + 30 * 60_000).turned).toBe(false);
  });
});

describe('an interrupted run is never lost silently', () => {
  it('Save it and "start a new run" use the same record: the checkpoint time, the numbers, and "saved" only from 50 m', () => {
    const { tr, t } = runTo(5000, 1500), snap = tr.snapshot(t), { rec, saved } = finishedFromSnapshot(snap, 70, lineToString(tr.points));
    expect(saved).toBe(true); expect(rec.timeS).toBe(500); expect(rec.distM).toBeGreaterThan(1480); expect(rec.kcal).not.toBeNull(); expect(rec.startedAt).toBe(T0);
    const tiny = runTo(5000, 30); expect(finishedFromSnapshot(tiny.tr.snapshot(tiny.t), 70, '').saved).toBe(false);
    expect(finishedFromSnapshot(snap, null, '').rec.kcal).toBeNull();
  });
  it('App: starting a run while an interrupted one is waiting saves it first (it used to be overwritten by the new checkpoint); Carry on passes the time it was reopened', () => {
    const app = src('App.tsx'); const start = app.slice(app.indexOf('const startRun = () => {'), app.indexOf('const finishRun = () => {'));
    expect(start).toContain('if (offer) persistOffer(offer);'); expect(app).toContain('const persistOffer = (o: RunSnapshot) =>'); expect(app).toContain('RunTracker.restore(offer, weight, Date.now())');
  });
});

describe('on the phone', () => {
  it('the chime can play with the screen off: audio is allowed in the background (the trip service keeps the app alive)', () => { expect(src('src/voice.ts')).toContain('shouldPlayInBackground: true'); expect(src('src/voice.ts')).not.toContain('shouldPlayInBackground: false'); });
  it('a file is written to a temporary file and the move into place is WAITED for (move is asynchronous: without await the next read could see the old file)', () => {
    expect(src('src/runStore.ts')).toContain('await tmp.write(v); await tmp.move(fileOf(k), { overwrite: true })');
  });
});
