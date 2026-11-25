import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RunTracker, type RunRecord } from '../src/core/run';
import { MAX_RUNS, lineToString, serializeRun } from '../src/core/runHistory';
import { INDEX_KEY, deleteRunFrom, loadRunsFrom, runKey, saveRunTo, type KV } from '../src/core/runStorage';
import { ROWS_KEY, bestList, computeStats, emptyStats, foldRow, loadRows, olderRows, parseRows, rowOf, type Row } from '../src/core/runStats';
import { destination } from '../src/core/loop';

const src = (f: string) => readFileSync(join(process.cwd(), f), 'utf8').replace(/\r\n/g, '\n');
const DAY = 86_400_000, T = 1_700_000_000_000;
/** An in-memory store. `ops` is shared so the ORDER of writes and deletes across both stores can be checked. */
function store(ops: string[], name: string, init: Record<string, string> = {}, failSet?: (k: string) => boolean) {
  const m = new Map(Object.entries(init));
  const kv: KV = { get: async (k) => m.get(k) ?? null, set: async (k, v) => { if (failSet?.(k)) throw new Error('no space'); ops.push(`${name}:set:${k}`); m.set(k, v); }, del: async (k) => { ops.push(`${name}:del:${k}`); m.delete(k); } };
  return { kv, m };
}
const START = { lat: -21.14, lon: 149.18 };
/** A real record from a replayed run: day `i`, goal `goalM`, running `distM` metres at `paceS` s/km. */
function rec(i: number, goalM = 5000, distM = goalM, paceS = 330, weight: number | null = 70): RunRecord {
  const t0 = T + i * DAY, v = 1000 / paceS, tr = new RunTracker(goalM, weight, t0);
  for (let s = 0; s * v <= distM + 5; s++) tr.feed({ ...destination(START, 40 + (i % 7) * 20, v * s), t: t0 + s * 1000, accuracy: 5 });
  return tr.summary(t0 + Math.round((distM / v) * 1000), lineToString(tr.points));
}
const row = (i: number, goalM: number, distM: number, paceS: number | null, kcal: number | null = 100): Row => [T + i * DAY, goalM, distM, paceS === null ? 0 : Math.round((distM / 1000) * paceS), paceS, kcal];
const quiet = () => {};

describe('folding runs into lifetime stats', () => {
  it('totals: runs, distance, moving time, calories', () => {
    const st = computeStats([row(0, 5000, 5000, 330, 360), row(1, 2000, 2010, 300, 140), row(2, 10000, 10050, 340, null)]);
    expect(st.runs).toBe(3); expect(st.distM).toBe(17060); expect(st.movingS).toBe(1650 + 603 + 3417); expect(st.kcal).toBe(500); expect(st.kcalRuns).toBe(2);
  });
  it('fastest pace per goal distance (2, 5, 10 and any other the slider can set); a slower run does not replace it', () => {
    const st = computeStats([row(0, 5000, 5000, 330), row(1, 5000, 5000, 310), row(2, 5000, 5000, 320), row(3, 2000, 2000, 290), row(4, 7500, 7500, 360), row(5, 10000, 10000, 350)]);
    expect(bestList(st).map((b) => [b.goalM, b.paceS])).toEqual([[2000, 290], [5000, 310], [7500, 360], [10000, 350]]); expect(st.bests['5000'].at).toBe(T + DAY);
  });
  it('a run stopped short of its goal (under 95 %) sets no pace best, but its distance still counts and it can be the longest', () => {
    const st = computeStats([row(0, 5000, 5000, 330), row(1, 10000, 4800, 250), row(2, 5000, 4700, 280)]);
    expect(st.bests['10000']).toBeUndefined(); expect(st.bests['5000'].paceS).toBe(330); expect(st.distM).toBe(14500);
  });
  it('a run with no pace (too short) or no kcal is counted without a best', () => { const st = computeStats([row(0, 5000, 40, null, null)]); expect(st.runs).toBe(1); expect(st.bests).toEqual({}); expect(st.kcalRuns).toBe(0); });
  it('longest run, and the date of the most recent best', () => {
    const st = computeStats([row(0, 5000, 5000, 330), row(1, 10000, 10020, 340), row(2, 5000, 5000, 320), row(3, 5000, 5000, 400)]);
    expect(st.longest).toEqual({ distM: 10020, at: T + DAY }); expect(st.lastBestAt).toBe(T + 2 * DAY); // day 3 was slower: it holds nothing
  });
  it('a tie keeps the earlier run', () => { const st = computeStats([row(1, 5000, 5000, 320), row(0, 5000, 5000, 320)]); expect(st.bests['5000'].at).toBe(T); });
  it('a new best arriving later updates the bests and the date', () => {
    const rows = [row(0, 5000, 5000, 330), row(1, 5000, 5000, 320)]; const a = computeStats(rows), b = computeStats([...rows, row(2, 5000, 5000, 300)]);
    expect(a.bests['5000'].paceS).toBe(320); expect(b.bests['5000'].paceS).toBe(300); expect(b.lastBestAt).toBe(T + 2 * DAY);
  });
  it('folding one run at a time gives the same answer as working it all out, in any order of arrival', () => {
    const rows = Array.from({ length: 60 }, (_, i) => row(i, [2000, 5000, 10000][i % 3], [2000, 5000, 10000][i % 3] + (i % 5) * 7, 280 + ((i * 37) % 90), i % 4 ? 100 + i : null));
    let st = emptyStats(); for (const r of rows) st = foldRow(st, r); const all = computeStats(rows), shuffled = computeStats([...rows].reverse());
    expect({ ...st, lastBestAt: all.lastBestAt }).toEqual(all); expect(shuffled).toEqual(all);
  });
  it('no runs: all zeros, nothing to show', () => { expect(computeStats([])).toEqual({ ...emptyStats(), lastBestAt: null }); });
});

describe('summary rows', () => {
  it('a row is about 50 bytes and has date, goal, distance, moving time, pace, kcal', () => {
    const r = rec(3, 5000, 5000, 330), w = rowOf(r); expect(w[0]).toBe(r.startedAt); expect(w[1]).toBe(5000); expect(w[2]).toBe(r.distM); expect(w[3]).toBe(r.movingS); expect(w[4]).toBe(r.avgPaceSPerKm); expect(w[5]).toBe(r.kcal);
    expect(JSON.stringify(w).length).toBeLessThan(60);
  });
  it('bad rows in the file are skipped, a repeated run keeps the last row, a broken file is no rows', () => {
    const good = row(1, 5000, 5000, 330);
    expect(parseRows(JSON.stringify([good, [1, 2], 'x', [T, 5000, -1, 1, 1, 1], [...good.slice(0, 5), 'a'], { ...good }]))).toEqual([good]); expect(parseRows('{{')).toEqual([]); expect(parseRows(null)).toEqual([]);
    expect(parseRows(JSON.stringify([row(1, 5000, 5000, 330), row(1, 5000, 4000, 330)]))).toHaveLength(1);
  });
  it('1,000 runs: the file is about 50 KB, loading and working out the stats takes well under 100 ms', () => {
    const rows = Array.from({ length: 1000 }, (_, i) => row(i, [2000, 5000, 10000][i % 3], 2000 + (i % 9) * 1000, 270 + (i % 80), 100 + (i % 300))), raw = JSON.stringify(rows);
    expect(raw.length).toBeLessThan(65_000); const t0 = performance.now(); const st = computeStats(parseRows(raw)); const ms = performance.now() - t0; expect(ms).toBeLessThan(100); expect(st.runs).toBe(1000);
  });
});

describe('the 31st run pushes the oldest out, but its numbers stay', () => {
  it('35 runs saved: 30 full records, 35 rows, stats cover all 35, and each old record is deleted only AFTER its row was written', async () => {
    const ops: string[] = [], secure = store(ops, 'secure'), files = store(ops, 'files'), all: RunRecord[] = [];
    for (let i = 0; i < 35; i++) { const r = rec(i, 5000, 5000, 330 - i); all.push(r); await saveRunTo(secure.kv, r, files.kv); }
    expect(JSON.parse(secure.m.get(INDEX_KEY)!)).toHaveLength(MAX_RUNS); expect([...secure.m.keys()].filter((k) => k.startsWith('frostnav.run.'))).toHaveLength(MAX_RUNS);
    const rows = parseRows(files.m.get(ROWS_KEY)); expect(rows).toHaveLength(35); const st = computeStats(rows);
    expect(st.runs).toBe(35); expect(st.distM).toBe(all.reduce((a, r) => a + r.distM, 0)); expect(st.bests['5000'].paceS).toBe(all[34].avgPaceSPerKm); // the newest was the fastest
    const dropped = all.slice(0, 5); for (const d of dropped) { const del = ops.indexOf(`secure:del:${runKey(d.id)}`); expect(del).toBeGreaterThan(-1); expect(ops.lastIndexOf(`files:set:${ROWS_KEY}`, del)).toBeGreaterThan(-1); }
    expect(olderRows(rows, new Set(JSON.parse(secure.m.get(INDEX_KEY)!)), 30).map((r) => r[0])).toEqual(dropped.map((d) => d.startedAt).reverse());
  });
  it('a best set by a run that has since lost its full record is still the best', async () => {
    const secure = store([], 'secure'), files = store([], 'files'); await saveRunTo(secure.kv, rec(0, 5000, 5000, 250), files.kv); for (let i = 1; i <= 31; i++) await saveRunTo(secure.kv, rec(i, 5000, 5000, 340), files.kv);
    expect(secure.m.has(runKey(String(T)))).toBe(false); const st = computeStats(parseRows(files.m.get(ROWS_KEY))); expect(Math.round(st.bests['5000'].paceS)).toBeLessThan(260); expect(st.bests['5000'].at).toBe(T);
  });
  it('if the rows cannot be written, nothing is deleted: the old records stay listed, and the next good save catches up', async () => {
    const ops: string[] = [], secure = store(ops, 'secure'), good = store(ops, 'files'); for (let i = 0; i < 30; i++) await saveRunTo(secure.kv, rec(i), good.kv);
    const broken = store(ops, 'files', {}, (k) => k === ROWS_KEY); const before = ops.length; await saveRunTo(secure.kv, rec(30), broken.kv);
    expect(ops.slice(before).some((o) => o.startsWith('secure:del:'))).toBe(false); expect(JSON.parse(secure.m.get(INDEX_KEY)!)).toHaveLength(31); expect(secure.m.has(runKey(String(T)))).toBe(true);
    await saveRunTo(secure.kv, rec(31), good.kv); expect(JSON.parse(secure.m.get(INDEX_KEY)!)).toHaveLength(MAX_RUNS); expect(parseRows(good.m.get(ROWS_KEY)).length).toBe(31); // the two oldest were folded in before their records went; the run saved while the file failed is still in full
    expect(secure.m.has(runKey(String(T)))).toBe(false); expect(parseRows(good.m.get(ROWS_KEY)).some((r) => r[0] === T)).toBe(true);
    await loadRunsFrom(secure.kv, quiet, good.kv); expect(parseRows(good.m.get(ROWS_KEY)).length).toBe(32); // the next start gives it its row too
  });
  it('the owner\'s own Delete removes the full record and route and the list entry, but the totals and bests stay (owner: "Keep in stats")', async () => {
    const ops: string[] = [], secure = store(ops, 'secure'), files = store(ops, 'files'), a = rec(1, 5000, 5000, 250), b = rec(2); await saveRunTo(secure.kv, a, files.kv); await saveRunTo(secure.kv, b, files.kv);
    const before = computeStats(parseRows(files.m.get(ROWS_KEY))); ops.length = 0; await deleteRunFrom(secure.kv, a.id, files.kv);
    expect(secure.m.has(runKey(a.id))).toBe(false); expect(JSON.parse(secure.m.get(INDEX_KEY)!)).toEqual([b.id]); expect(ops.some((o) => o === `files:del:${ROWS_KEY}`)).toBe(false);
    const after = computeStats(parseRows(files.m.get(ROWS_KEY))); expect(after).toEqual(before); expect(after.runs).toBe(2); expect(after.bests['5000'].at).toBe(a.startedAt);
    expect(olderRows(parseRows(files.m.get(ROWS_KEY)), new Set([b.id]), 30).map((r) => r[0])).toEqual([a.startedAt]); // and it shows under Older runs
    expect((await loadRunsFrom(secure.kv, quiet, files.kv)).map((r) => r.id)).toEqual([b.id]); // a restart does not bring it back or drop its row
    expect(parseRows(files.m.get(ROWS_KEY))).toHaveLength(2);
  });
  it('Delete on a run whose row is missing makes the row first; if the rows cannot be written, the record is kept (nothing lost)', async () => {
    const secure = store([], 'secure'), good = store([], 'files'), a = rec(1); await saveRunTo(secure.kv, a); // saved before stats existed: no row
    await deleteRunFrom(secure.kv, a.id, good.kv); expect(secure.m.has(runKey(a.id))).toBe(false); expect(parseRows(good.m.get(ROWS_KEY)).map((r) => r[0])).toEqual([a.startedAt]);
    const s2 = store([], 'secure'), bad = store([], 'files', {}, () => true), c = rec(3); await saveRunTo(s2.kv, c); await deleteRunFrom(s2.kv, c.id, bad.kv); expect(s2.m.has(runKey(c.id))).toBe(true); expect(JSON.parse(s2.m.get(INDEX_KEY)!)).toEqual([]);
  });
});

describe('upgrading from the build before stats (822fb9e data)', () => {
  it('30 full runs, no rows file: first start writes a row for each, changes nothing else', async () => {
    const ops: string[] = [], old = store(ops, 'secure'); const rs: RunRecord[] = []; for (let i = 0; i < 30; i++) { const r = rec(i); rs.push(r); await saveRunTo(old.kv, r); }
    const files = store(ops, 'files'), snapshot = new Map(old.m); ops.length = 0;
    const got = await loadRunsFrom(old.kv, quiet, files.kv); expect(got).toHaveLength(30); expect(Object.fromEntries(old.m)).toEqual(Object.fromEntries(snapshot)); expect(ops.every((o) => o.startsWith('files:set:'))).toBe(true);
    expect(computeStats(parseRows(files.m.get(ROWS_KEY))).runs).toBe(30); ops.length = 0; await loadRunsFrom(old.kv, quiet, files.kv); expect(ops).toEqual([]); // second start: nothing to do
  });
  it('a phone with no runs at all: nothing is written, no error', async () => { const ops: string[] = [], s = store(ops, 'secure'), f = store(ops, 'files'); expect(await loadRunsFrom(s.kv, quiet, f.kv)).toEqual([]); expect(ops).toEqual([]); expect(await loadRows(f.kv)).toEqual([]); });
  it('more than 30 records still stored: their rows are written first, then the extras go', async () => {
    const ops: string[] = [], old = store(ops, 'secure'), ids: string[] = []; for (let i = 0; i < 34; i++) { const r = rec(i); ids.unshift(r.id); old.m.set(runKey(r.id), serializeRun(r)); } old.m.set(INDEX_KEY, JSON.stringify(ids));
    const files = store(ops, 'files'); await loadRunsFrom(old.kv, quiet, files.kv); expect(parseRows(files.m.get(ROWS_KEY))).toHaveLength(34); expect(JSON.parse(old.m.get(INDEX_KEY)!)).toHaveLength(30); expect(old.m.has(runKey(ids[33]))).toBe(false);
    expect(ops.indexOf(`files:set:${ROWS_KEY}`)).toBeLessThan(ops.indexOf(`secure:del:${runKey(ids[33])}`));
  });
  it('same, but the file store is not working: the extras are NOT deleted and stay listed', async () => {
    const ops: string[] = [], old = store(ops, 'secure'), ids: string[] = []; for (let i = 0; i < 34; i++) { const r = rec(i); ids.unshift(r.id); old.m.set(runKey(r.id), serializeRun(r)); } old.m.set(INDEX_KEY, JSON.stringify(ids));
    const broken = store(ops, 'files', {}, () => true); const got = await loadRunsFrom(old.kv, quiet, broken.kv); expect(got).toHaveLength(30); expect(JSON.parse(old.m.get(INDEX_KEY)!)).toHaveLength(34); expect(ops.some((o) => o.startsWith('secure:del:'))).toBe(false);
  });
  it('the old behaviour with no file store given is unchanged (tests of the 30-run list still hold)', async () => { const s = store([], 'secure'); for (let i = 0; i < 31; i++) await saveRunTo(s.kv, rec(i)); expect(JSON.parse(s.m.get(INDEX_KEY)!)).toHaveLength(30); });
});

describe('screens and wiring', () => {
  const ui = src('src/RunUi.tsx'), app = src('App.tsx'), store2 = src('src/runStore.ts');
  it('My runs: a Stats card with totals and bests, then the 30 detailed runs, then a plain list of older runs from the summaries', () => {
    expect(ui).toContain('<StatsCard st={stats} />'); for (const w of ['>Lifetime<', 'Fastest {fmtGoal(b.goalM)}', 'Longest {fmtKm(st.longest.distM)}', 'Latest best {fmtDate(st.lastBestAt)}', 'Older runs', 'keep their numbers and count in your totals']) expect(ui).toContain(w);
    expect(ui.indexOf('<StatsCard')).toBeLessThan(ui.indexOf('{runs.map((r) => (')); expect(ui.indexOf('{runs.map((r) => (')).toBeLessThan(ui.indexOf('Older runs'));
  });
  it('calories in the totals say how many runs they cover when some had no weight set ("about")', () => { expect(ui).toContain('with your weight set'); expect(ui).toContain('`about ${st.kcal} kcal'); });
  it('the stats card is one TalkBack item that reads in words', () => { expect(ui).toContain('accessibilityLabel={[\'Lifetime\''); expect(ui).toContain('paceSpoken(b.paceS)'); expect(ui).toContain('kmSpoken(st.distM)'); });
  it('App keeps the rows in step: added when a run is saved, and kept on the owner\'s Delete', () => { expect(app).toContain('setRows((r) => addRow(r, rowOf(rec)))'); expect(app).not.toContain('removeRow'); expect(app).toContain('the summary row stays, so the totals and bests never go down'); expect(app).toContain('<RunHistory runs={runs} rows={rows}'); });
  it('the rows live in a file in the app\'s own folder, written to a temporary file first; runs, weight and the checkpoint stay in the secure store', () => {
    expect(store2).toContain("new Directory(Paths.document, 'frostnav-runs')"); expect(store2).toContain('await tmp.write(v); await tmp.move(fileOf(k), { overwrite: true })'); expect(store2).toContain('loadRunsFrom(secure, undefined, files)'); expect(store2).toContain('saveRunTo(secure, r, files)'); expect(store2).toContain('deleteRunFrom(secure, id, files)');
  });
  it('nothing leaves the phone', () => { for (const f of ['src/core/runStats.ts', 'src/core/runStorage.ts', 'src/runStore.ts']) expect(src(f), f).not.toMatch(/fetch\(|XMLHttpRequest|WebSocket|https?:\/\//); });
});
