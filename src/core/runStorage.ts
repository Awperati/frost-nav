// What is kept on the phone for runs: the weight, the saved runs, and the run that is on right now (so a kill does not lose it).
// The phone's store is passed in as `kv`, so this can be tested without a phone.
import { parseWeight, type RunRecord, type RunSnapshot } from './run';
import { addRow, foldBeforeDelete, loadRows, rowOf, saveRows, syncRows } from './runStats';
import { MAX_LINE_POINTS, MAX_RUNS, lineFromString, lineToString, parseIndex, parseRun, removeFromIndex, serializeRun } from './runHistory';

export interface KV { get(k: string): Promise<string | null>; set(k: string, v: string): Promise<void>; del(k: string): Promise<void> }
export const WEIGHT_KEY = 'frostnav.weightKg', INDEX_KEY = 'frostnav.runs', ACTIVE_KEY = 'frostnav.runActive', runKey = (id: string) => `frostnav.run.${id}`;

export async function loadWeightFrom(kv: KV): Promise<number | null> { try { return parseWeight(await kv.get(WEIGHT_KEY)); } catch { return null; } }
export async function saveWeightTo(kv: KV, kg: number | null): Promise<void> { try { if (kg === null) await kv.del(WEIGHT_KEY); else await kv.set(WEIGHT_KEY, String(kg)); } catch { /* kept for this run only */ } }

/**
 * The saved runs, newest first, at most MAX_RUNS read (a long history opens as fast as a short one).
 * A record that is there but unreadable is logged and dropped from the list (and deleted); one that could not be read this time is left alone.
 * Records past the cap are deleted, but ONLY after each has its summary row in `files` (see core/runStats.ts): their numbers stay in the lifetime stats.
 * If the rows cannot be written the old records are kept and listed, and it is tried again next time.
 */
export async function loadRunsFrom(kv: KV, log: (m: string) => void = (m) => console.warn(m), files?: KV): Promise<RunRecord[]> {
  let all: string[];
  try { all = parseIndex(await kv.get(INDEX_KEY), Infinity); } catch { return []; }
  const ids = all.slice(0, MAX_RUNS), extra = all.slice(MAX_RUNS);
  const got = await Promise.all(ids.map(async (id) => {
    try { const raw = await kv.get(runKey(id)); const rec = parseRun(raw); return { id, rec, state: rec ? 'ok' : raw === null ? 'missing' : 'corrupt' } as const; } catch { return { id, rec: null, state: 'unread' } as const; }
  }));
  const runs = got.flatMap((g) => (g.rec ? [g.rec] : [])), drop = got.filter((g) => g.state === 'missing' || g.state === 'corrupt');
  for (const d of drop) log(`run history: dropped ${d.state} run ${d.id}`);
  if (files) await syncRows(files, runs); // every run with a full record has a row (also the first start after the update)
  if (drop.length || extra.length) {
    try {
      const safe = !files || (await foldBeforeDelete(files, (id) => kv.get(runKey(id)), extra, log));
      const keep = (safe ? ids : all).filter((id) => !drop.some((d) => d.id === id));
      await kv.set(INDEX_KEY, JSON.stringify(keep));
      for (const d of drop) if (d.state === 'corrupt') await kv.del(runKey(d.id));
      if (safe) for (const e of extra) await kv.del(runKey(e));
    } catch { /* tidied next time */ }
  }
  return runs;
}
/** The summary row goes in first; the full record of a run that falls out of the newest 30 is deleted only when its row is safe. */
export async function saveRunTo(kv: KV, r: RunRecord, files?: KV): Promise<void> {
  try {
    const all = [r.id, ...parseIndex(await kv.get(INDEX_KEY), Infinity).filter((x) => x !== r.id)], dropped = all.slice(MAX_RUNS);
    let safe = true;
    if (files) { const rows = await loadRows(files); safe = rows !== null && (await saveRows(files, addRow(rows, rowOf(r)))) && (await foldBeforeDelete(files, (id) => kv.get(runKey(id)), dropped)); }
    await kv.set(runKey(r.id), serializeRun(r)); await kv.set(INDEX_KEY, JSON.stringify(safe ? all.slice(0, MAX_RUNS) : all));
    if (safe) for (const d of dropped) await kv.del(runKey(d));
  } catch { /* the summary is still on screen */ }
}
/**
 * The owner's own Delete: the run's full record and route go and it leaves the list, but its summary row STAYS, so the totals and bests never go down.
 * (If the row cannot be made safe the full record is kept, so nothing is lost.)
 */
export async function deleteRunFrom(kv: KV, id: string, files?: KV): Promise<void> {
  try {
    const safe = !files || (await foldBeforeDelete(files, (i) => kv.get(runKey(i)), [id]));
    await kv.set(INDEX_KEY, JSON.stringify(removeFromIndex(parseIndex(await kv.get(INDEX_KEY), Infinity), id)));
    if (safe) await kv.del(runKey(id));
  } catch { /* ignore */ }
}

// ---- the run that is on right now ----
const num = (x: unknown) => typeof x === 'number' && Number.isFinite(x);
/** Stored small: the line is simplified to the same size as a saved run. */
export function serializeActive(s: RunSnapshot): string {
  return JSON.stringify({ v: 1, goalM: s.goalM, startedAt: s.startedAt, savedAt: s.savedAt, dist: Math.round(s.dist), moving: Math.round(s.moving), turned: s.turned, done: s.done, line: lineToString(s.points), last: s.last });
}
export function parseActive(raw: string | null | undefined): RunSnapshot | null {
  if (!raw) return null;
  try {
    const j = JSON.parse(raw);
    if (!j || j.v !== 1 || !num(j.goalM) || !num(j.startedAt) || !num(j.savedAt) || !num(j.dist) || !num(j.moving) || typeof j.turned !== 'boolean' || typeof j.done !== 'boolean' || typeof j.line !== 'string') return null;
    if (j.last !== null && !(j.last && num(j.last.lat) && num(j.last.lon) && num(j.last.t))) return null;
    if (j.dist < 0 || j.goalM <= 0) return null;
    return { v: 1, goalM: j.goalM, startedAt: j.startedAt, savedAt: j.savedAt, dist: j.dist, moving: j.moving, turned: j.turned, done: j.done, points: lineFromString(j.line).slice(0, MAX_LINE_POINTS * 2), last: j.last };
  } catch { return null; }
}
export async function saveActiveTo(kv: KV, s: RunSnapshot): Promise<void> { try { await kv.set(ACTIVE_KEY, serializeActive(s)); } catch { /* the next checkpoint tries again */ } }
export async function clearActiveFrom(kv: KV): Promise<void> { try { await kv.del(ACTIVE_KEY); } catch { /* ignore */ } }
/** A run that was on when the app was killed, or null (nothing, or unreadable: an unreadable one is removed). */
export async function loadActiveFrom(kv: KV, log: (m: string) => void = (m) => console.warn(m)): Promise<RunSnapshot | null> {
  let raw: string | null; try { raw = await kv.get(ACTIVE_KEY); } catch { return null; }
  if (raw === null) return null;
  const s = parseActive(raw); if (s) return s;
  log('run: dropped an unreadable unfinished run'); await clearActiveFrom(kv); return null;
}
