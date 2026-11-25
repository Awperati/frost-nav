import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RunTracker, type RunRecord } from '../src/core/run';
import { MAX_RUNS, lineToString, serializeRun } from '../src/core/runHistory';
import { ACTIVE_KEY, INDEX_KEY, WEIGHT_KEY, clearActiveFrom, deleteRunFrom, loadActiveFrom, loadRunsFrom, loadWeightFrom, parseActive, runKey, saveActiveTo, saveRunTo, serializeActive, type KV } from '../src/core/runStorage';
import { destination } from '../src/core/loop';

const src = (f: string) => readFileSync(join(process.cwd(), f), 'utf8').replace(/\r\n/g, '\n');
/** A phone store in memory that remembers every write, and can be made to fail on chosen keys. */
function fakeKV(init: Record<string, string> = {}, failGet: string[] = []) {
  const m = new Map(Object.entries(init)), sets: string[] = [], dels: string[] = []; let gets = 0;
  const kv: KV = { get: async (k) => { gets++; if (failGet.includes(k)) throw new Error('keystore busy'); return m.get(k) ?? null; }, set: async (k, v) => { sets.push(k); m.set(k, v); }, del: async (k) => { dels.push(k); m.delete(k); } };
  return { kv, m, sets, dels, gets: () => gets };
}
const START = { lat: -21.14, lon: 149.18 };
function rec(i: number): RunRecord { const tr = new RunTracker(5000, 70, 1_700_000_000_000 + i * 86_400_000); for (let s = 0; s <= 200; s++) tr.feed({ ...destination(START, 40 + (i % 7) * 20, 3 * s), t: tr['startedAt'] + s * 1000, accuracy: 5 }); return tr.summary(tr['startedAt'] + 200_000, lineToString(tr.points)); }
const quiet: string[] = [], log = (m: string) => { quiet.push(m); };

describe('upgrading from 0.1.13 (no run keys at all)', () => {
  it('opens Free Run with the old data as it was: nothing read fails, nothing is written, nothing is lost', async () => {
    const old = { 'frostnav.places': '{"recent":[{"lat":1,"lon":2,"label":"x"}]}', 'frostnav.voiceMuted': 'false', 'frostnav.trip': '{"v":1}', 'frostnav.corrections': '{}' };
    const f = fakeKV({ ...old });
    expect(await loadRunsFrom(f.kv, log)).toEqual([]); expect(await loadWeightFrom(f.kv)).toBeNull(); expect(await loadActiveFrom(f.kv, log)).toBeNull();
    expect(f.sets).toEqual([]); expect(f.dels).toEqual([]); expect(Object.fromEntries(f.m)).toEqual(old);
  });
  it('the first run saved creates the keys and leaves the old ones alone', async () => {
    const old = { 'frostnav.places': '{"recent":[]}', 'frostnav.voiceMuted': 'true' }, f = fakeKV({ ...old }), r = rec(0);
    await saveRunTo(f.kv, r); expect(await loadRunsFrom(f.kv, log)).toEqual([r]); for (const [k, v] of Object.entries(old)) expect(f.m.get(k)).toBe(v);
  });
  it('a weight that was never set is "no weight", a bad one is ignored, a good one is read', async () => {
    expect(await loadWeightFrom(fakeKV().kv)).toBeNull(); expect(await loadWeightFrom(fakeKV({ [WEIGHT_KEY]: 'heavy' }).kv)).toBeNull(); expect(await loadWeightFrom(fakeKV({ [WEIGHT_KEY]: '72.5' }).kv)).toBe(72.5);
  });
});

describe('a corrupt or half-written history', () => {
  it('good runs are kept, each bad one is logged and taken out of the list, and the app does not crash', async () => {
    const good = [rec(1), rec(2), rec(3)], f = fakeKV(); for (const g of good) await saveRunTo(f.kv, g);
    const ids = JSON.parse(f.m.get(INDEX_KEY)!) as string[]; // newest first: 3, 2, 1
    f.m.set(runKey(good[1].id), serializeRun(good[1]).slice(0, 40)); // half written
    f.m.set(runKey('ghost'), 'not json'); f.m.set(INDEX_KEY, JSON.stringify([...ids, 'ghost', 'missing']));
    quiet.length = 0; const got = await loadRunsFrom(f.kv, log);
    expect(got.map((r) => r.id)).toEqual([good[2].id, good[0].id]); expect(quiet).toHaveLength(3); expect(quiet.join('\n')).toContain(good[1].id); expect(quiet.join('\n')).toContain('ghost'); expect(quiet.join('\n')).toContain('missing');
    expect(JSON.parse(f.m.get(INDEX_KEY)!)).toEqual([good[2].id, good[0].id]); expect(f.m.has(runKey(good[1].id))).toBe(false); // the broken text is removed
    quiet.length = 0; expect((await loadRunsFrom(f.kv, log)).length).toBe(2); expect(quiet).toEqual([]); // and it is tidy the next time
  });
  it('a record with a wrong shape (a number that is text, a missing field) is refused, not shown', async () => {
    const r = rec(4), f = fakeKV({ [INDEX_KEY]: JSON.stringify([r.id, 'b']), [runKey(r.id)]: JSON.stringify({ ...r, distM: '5000' }), [runKey('b')]: JSON.stringify({ v: 1, id: 'b' }) });
    expect(await loadRunsFrom(f.kv, log)).toEqual([]);
  });
  it('a broken index text is an empty history, not a crash, and the records are not deleted', async () => {
    const f = fakeKV({ [INDEX_KEY]: '{{{', [runKey('a')]: serializeRun(rec(5)) }); expect(await loadRunsFrom(f.kv, log)).toEqual([]); expect(f.dels).toEqual([]);
  });
  it('a read that fails this time (store busy) leaves that run in the list for next time, and still shows the others', async () => {
    const a = rec(6), b = rec(7), f0 = fakeKV(); await saveRunTo(f0.kv, a); await saveRunTo(f0.kv, b);
    const f = fakeKV(Object.fromEntries(f0.m), [runKey(a.id)]); const got = await loadRunsFrom(f.kv, log);
    expect(got.map((r) => r.id)).toEqual([b.id]); expect(f.sets).toEqual([]); expect(JSON.parse(f.m.get(INDEX_KEY)!)).toEqual([b.id, a.id]);
  });
  it('the whole store failing is an empty history', async () => { const f = fakeKV({}, [INDEX_KEY]); expect(await loadRunsFrom(f.kv, log)).toEqual([]); });
});

describe('a long history', () => {
  it('1,000 saved runs: only the newest 30 are read, opens in well under half a second, the rest are cleaned away', async () => {
    const one = rec(8), init: Record<string, string> = {}, ids: string[] = [];
    for (let i = 0; i < 1000; i++) { const id = String(1_700_000_000_000 + (1000 - i)); ids.push(id); init[runKey(id)] = serializeRun({ ...one, id, startedAt: Number(id) }); }
    init[INDEX_KEY] = JSON.stringify(ids); const f = fakeKV(init);
    const t0 = performance.now(); const got = await loadRunsFrom(f.kv, log); const ms = performance.now() - t0;
    expect(got).toHaveLength(MAX_RUNS); expect(got[0].id).toBe(ids[0]); expect(f.gets()).toBe(1 + MAX_RUNS); expect(ms).toBeLessThan(500);
    expect(f.dels).toHaveLength(1000 - MAX_RUNS); expect(JSON.parse(f.m.get(INDEX_KEY)!)).toHaveLength(MAX_RUNS); expect([...f.m.keys()].filter((k) => k.startsWith('frostnav.run.'))).toHaveLength(MAX_RUNS);
  });
  it('saving the 31st run drops the oldest record from the store too', async () => {
    const f = fakeKV(); const all: RunRecord[] = []; for (let i = 0; i < 31; i++) { const r = rec(i); all.push(r); await saveRunTo(f.kv, r); }
    expect(JSON.parse(f.m.get(INDEX_KEY)!)).toHaveLength(MAX_RUNS); expect(f.m.has(runKey(all[0].id))).toBe(false); expect(f.m.has(runKey(all[30].id))).toBe(true);
  });
  it('deleting one run removes its record and its place in the list', async () => {
    const f = fakeKV(), a = rec(1), b = rec(2); await saveRunTo(f.kv, a); await saveRunTo(f.kv, b); await deleteRunFrom(f.kv, a.id);
    expect((await loadRunsFrom(f.kv, log)).map((r) => r.id)).toEqual([b.id]); expect(f.m.has(runKey(a.id))).toBe(false);
  });
});

describe('the app was killed in the middle of a run', () => {
  /** Run 2.3 km of a 5 km goal (the turn at 2.5 km not reached yet), checkpoint, "kill". */
  function started() { const tr = new RunTracker(5000, 70, 10_000_000); let last = 0; for (let s = 0; s <= 770; s++) { tr.feed({ ...destination(START, 90, 3 * s), t: 10_000_000 + s * 1000, accuracy: 5 }); last = s; } return { tr, now: 10_000_000 + last * 1000 }; }
  it('the checkpoint is small (under 2 KB) and reads back whole', () => {
    const { tr, now } = started(), snap = tr.snapshot(now), raw = serializeActive(snap); expect(raw.length).toBeLessThan(2000);
    const back = parseActive(raw)!; expect(back.goalM).toBe(5000); expect(back.startedAt).toBe(10_000_000); expect(back.savedAt).toBe(now); expect(back.turned).toBe(false); expect(Math.abs(back.dist - snap.dist)).toBeLessThan(1); expect(back.segments.flat().length).toBeGreaterThan(1); expect(back.last).toEqual(snap.last);
  });
  it('after the kill: the run is offered; Carry on keeps the distance, joins the next fix on, and the turn chime still comes at 2.5 km', async () => {
    const { tr, now } = started(), f = fakeKV(); await saveActiveTo(f.kv, tr.snapshot(now));
    const snap = await loadActiveFrom(f.kv, log); expect(snap).not.toBeNull(); const rt = RunTracker.restore(snap!, 70);
    expect(Math.abs(rt.stats(now).distM - tr.stats(now).distM)).toBeLessThan(1);
    // 2 minutes later the phone is back: the first fix is 200 m further on (2.51 km)
    const ev = rt.feed({ ...destination(START, 90, 3 * 770 + 200), t: now + 120_000, accuracy: 5 }); expect(ev).toEqual(['turn']); expect(rt.stats(now + 120_000).distM).toBeGreaterThan(2400);
    expect(rt.feed({ ...destination(START, 90, 3 * 770 + 203), t: now + 121_000, accuracy: 5 })).toEqual([]); // not twice
  });
  it('Save it: the summary uses the time of the last checkpoint (not the time of reopening) and keeps the line', () => {
    const { tr, now } = started(), rt = RunTracker.restore(parseActive(serializeActive(tr.snapshot(now)))!, 70), r = rt.summary(now, lineToString(rt.points));
    expect(r.timeS).toBe(770); expect(r.distM).toBeGreaterThan(2250); expect(r.distM).toBeLessThan(2350); expect(r.line.length).toBeGreaterThan(5); expect(r.kcal).toBe(Math.round(70 * (r.distM / 1000) * 1.036));
  });
  it('a clean finish clears the checkpoint, so nothing is offered next time', async () => {
    const f = fakeKV(); await saveActiveTo(f.kv, started().tr.snapshot(1)); expect(f.m.has(ACTIVE_KEY)).toBe(true); await clearActiveFrom(f.kv); expect(await loadActiveFrom(f.kv, log)).toBeNull();
  });
  it('an unreadable checkpoint is dropped and logged, not offered and not a crash', async () => {
    for (const bad of ['{"v":1', 'null', '{"v":2}', JSON.stringify({ v: 1, goalM: -5, startedAt: 1, savedAt: 2, dist: 1, moving: 1, turned: false, done: false, line: '', last: null })]) {
      const f = fakeKV({ [ACTIVE_KEY]: bad }); quiet.length = 0; expect(await loadActiveFrom(f.kv, log), bad).toBeNull(); expect(quiet).toHaveLength(1); expect(f.m.has(ACTIVE_KEY)).toBe(false);
    }
  });
  it('a store that is busy at start does not drop a good checkpoint', async () => { const f = fakeKV({ [ACTIVE_KEY]: serializeActive(started().tr.snapshot(5)) }, [ACTIVE_KEY]); expect(await loadActiveFrom(f.kv, log)).toBeNull(); expect(f.dels).toEqual([]); expect(f.m.has(ACTIVE_KEY)).toBe(true); });
  it('App: checkpoints at the start, every 15 s, at each chime and is cleared at Finish; the offer has three buttons and is on screen before anything else', () => {
    const app = src('App.tsx'), ui = src('src/RunUi.tsx');
    expect(app).toContain('setOffer(null); saveActiveRun(rt.snapshot(Date.now()));'); expect(app).toContain('if (++n % 15 === 0) { note(); if (rt) saveActiveRun(rt.snapshot(Date.now())); }'); expect(app).toContain('saveActiveRun(rt.snapshot(Date.now())); } // the chime');
    expect(app).toContain('setRunCard({ rec, saved }); clearActiveRun();'); expect(app).toContain('loadActiveRun().then((s) => setOffer((cur) => (runRef.current ? cur : s)))'); expect(app).toContain(': offer ? <RunInterrupted snap={offer} onResume={resumeRun} onSave={saveOffer} onDiscard={discardOffer} />');
    for (const l of ['Carry on', 'Save it', 'Drop it']) expect(ui).toContain(`>${l}</Text>`);
  });
});
