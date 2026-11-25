// Lifetime numbers for runs. Only the newest 30 runs keep their full record and route; EVERY run ever keeps one small summary row,
// and the totals and personal bests are worked out from those rows, so a run pushed out of the 30 never drops out of the stats.
import { parseRun } from './runHistory';
import type { RunRecord } from './run';
import type { KV } from './runStorage';

/** [startedAt (also the run's id), goal m, distance m, moving s, average pace s/km or null, kcal or null] about 50 bytes. */
export type Row = [number, number, number, number, number | null, number | null];
export const ROWS_KEY = 'frostnav.runRows';
export const rowOf = (r: RunRecord): Row => [r.startedAt, r.goalM, Math.round(r.distM), Math.round(r.movingS), r.avgPaceSPerKm, r.kcal];
export const rowId = (r: Row) => String(r[0]);
/** A run counts toward the best pace for its goal when it got at least this far (a run stopped at 3 km does not set a 5 km best). */
export const BEST_MIN_FRACTION = 0.95;

const num = (x: unknown) => typeof x === 'number' && Number.isFinite(x);
const validRow = (r: unknown): r is Row => Array.isArray(r) && r.length === 6 && num(r[0]) && num(r[1]) && num(r[2]) && num(r[3]) && (r[4] === null || num(r[4])) && (r[5] === null || num(r[5])) && (r[2] as number) >= 0;
/** Bad rows are skipped, a repeated run keeps its last row, the list is oldest first. */
export function parseRows(raw: string | null | undefined): Row[] {
  try { const j = raw ? JSON.parse(raw) : []; if (!Array.isArray(j)) return []; const by = new Map<number, Row>(); for (const r of j) if (validRow(r)) by.set(r[0], r); return [...by.values()].sort((a, b) => a[0] - b[0]); } catch { return []; }
}
export const addRow = (rows: Row[], row: Row): Row[] => [...rows.filter((r) => r[0] !== row[0]), row].sort((a, b) => a[0] - b[0]);
export const removeRow = (rows: Row[], id: string): Row[] => rows.filter((r) => rowId(r) !== id);

export interface Best { paceS: number; at: number }
export interface Stats { runs: number; distM: number; movingS: number; kcal: number; kcalRuns: number; longest: { distM: number; at: number } | null; bests: Record<string, Best>; lastBestAt: number | null }
export const emptyStats = (): Stats => ({ runs: 0, distM: 0, movingS: 0, kcal: 0, kcalRuns: 0, longest: null, bests: {}, lastBestAt: null });
/** Add one run (oldest to newest) to the totals and bests. A tie keeps the earlier run. */
export function foldRow(st: Stats, r: Row): Stats {
  const [at, goalM, distM, movingS, pace, kc] = r;
  const bests = { ...st.bests }; let lastBestAt = st.lastBestAt, longest = st.longest;
  if (!longest || distM > longest.distM) { longest = { distM, at }; lastBestAt = Math.max(lastBestAt ?? 0, at); }
  if (pace !== null && pace > 0 && distM >= goalM * BEST_MIN_FRACTION) { const k = String(goalM); if (!bests[k] || pace < bests[k].paceS) { bests[k] = { paceS: pace, at }; lastBestAt = Math.max(lastBestAt ?? 0, at); } }
  return { runs: st.runs + 1, distM: st.distM + distM, movingS: st.movingS + movingS, kcal: st.kcal + (kc ?? 0), kcalRuns: st.kcalRuns + (kc === null ? 0 : 1), longest, bests, lastBestAt };
}
/** The lifetime stats from every row. `lastBestAt` is the date of the most recent run that still holds a best. */
export function computeStats(rows: Row[]): Stats {
  let st = emptyStats(); for (const r of [...rows].sort((a, b) => a[0] - b[0])) st = foldRow(st, r);
  const held = [st.longest?.at, ...Object.values(st.bests).map((b) => b.at)].filter((x): x is number => typeof x === 'number');
  return { ...st, lastBestAt: held.length ? Math.max(...held) : null };
}
/** Bests in goal order (2 km, 5 km, 10 km ...). */
export const bestList = (st: Stats) => Object.entries(st.bests).map(([g, b]) => ({ goalM: Number(g), ...b })).sort((a, b) => a.goalM - b.goalM);
/** The rows that have no full record any more, newest first. */
export const olderRows = (rows: Row[], detailIds: Set<string>, max = 30) => rows.filter((r) => !detailIds.has(rowId(r))).sort((a, b) => b[0] - a[0]).slice(0, max);

// ---- the rows on the phone (a file: every run ever is too much for the small secure store) ----
export async function loadRows(files: KV): Promise<Row[] | null> { try { return parseRows(await files.get(ROWS_KEY)); } catch { return null; } }
export async function saveRows(files: KV, rows: Row[]): Promise<boolean> { try { await files.set(ROWS_KEY, JSON.stringify(rows)); return true; } catch { return false; } }
/** Make sure every run that has a full record also has a row (first start after the update, or a kill between the two writes). Returns the rows, or null when the file store is not working. */
export async function syncRows(files: KV, details: RunRecord[]): Promise<Row[] | null> {
  const rows = await loadRows(files); if (rows === null) return null;
  const have = new Set(rows.map(rowId)); const add = details.filter((d) => !have.has(d.id)); if (!add.length) return rows;
  const next = add.reduce((acc, d) => addRow(acc, rowOf(d)), rows); return (await saveRows(files, next)) ? next : null;
}
/** Rows for records that are about to be deleted. True only when every one of them is safely in the rows. */
export async function foldBeforeDelete(files: KV, getRaw: (id: string) => Promise<string | null>, ids: string[], log: (m: string) => void = (m) => console.warn(m)): Promise<boolean> {
  if (!ids.length) return true;
  const rows = await loadRows(files); if (rows === null) return false;
  const have = new Set(rows.map(rowId)); let next = rows;
  for (const id of ids) {
    if (have.has(id)) continue;
    let raw: string | null; try { raw = await getRaw(id); } catch { return false; } // cannot read it now: keep it
    const rec = parseRun(raw); if (!rec) { if (raw !== null) log(`run stats: record ${id} is unreadable, it has no summary`); continue; }
    next = addRow(next, rowOf(rec));
  }
  return next === rows ? true : saveRows(files, next);
}
