// The saved runs: one small record per run (date, distance, time, pace, calories, the line on the map), newest first. Phone only.
import { encodePolyline6 } from './progress';
import { decodePolyline6 } from './valhalla';
import type { RunRecord } from './run';

export const MAX_RUNS = 30, MAX_LINE_POINTS = 100;
type P = [number, number];
const metres = (a: P, b: P) => ({ x: (b[0] - a[0]) * 111320 * Math.cos((a[1] * Math.PI) / 180), y: (b[1] - a[1]) * 111320 });
function perp(p: P, a: P, b: P): number {
  const ab = metres(a, b), ap = metres(a, p), l2 = ab.x * ab.x + ab.y * ab.y;
  if (l2 === 0) return Math.hypot(ap.x, ap.y);
  const t = Math.max(0, Math.min(1, (ap.x * ab.x + ap.y * ab.y) / l2));
  return Math.hypot(ap.x - t * ab.x, ap.y - t * ab.y);
}
function douglasPeucker(pts: P[], tol: number): P[] {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = 1; keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!; let m = 0, k = -1;
    for (let x = i + 1; x < j; x++) { const d = perp(pts[x], pts[i], pts[j]); if (d > m) { m = d; k = x; } }
    if (k >= 0 && m > tol) { keep[k] = 1; stack.push([i, k], [k, j]); }
  }
  return pts.filter((_, i) => keep[i] === 1);
}
/** Fewer points, same look: widens the tolerance until there are at most `max` points. */
export function simplifyLine(pts: P[], max = MAX_LINE_POINTS): P[] {
  let tol = 4, out = douglasPeucker(pts, tol);
  while (out.length > max && tol < 2000) { tol *= 1.5; out = douglasPeucker(pts, tol); }
  return out;
}
export const lineToString = (pts: P[]) => (pts.length < 2 ? '' : encodePolyline6(simplifyLine(pts)));
export const lineFromString = (s: string): P[] => (s ? decodePolyline6(s) : []);

const num = (x: unknown) => typeof x === 'number' && Number.isFinite(x);
export function parseRun(raw: string | null | undefined): RunRecord | null {
  if (!raw) return null;
  try {
    const j = JSON.parse(raw);
    if (!j || j.v !== 1 || typeof j.id !== 'string' || !num(j.startedAt) || !num(j.distM) || !num(j.timeS) || !num(j.movingS) || !num(j.goalM) || typeof j.line !== 'string') return null;
    if (j.avgPaceSPerKm !== null && !num(j.avgPaceSPerKm)) return null;
    if (j.kcal !== null && !num(j.kcal)) return null;
    return j as RunRecord;
  } catch { return null; }
}
export const serializeRun = (r: RunRecord) => JSON.stringify(r);
export function parseIndex(raw: string | null | undefined, cap = MAX_RUNS): string[] {
  try { const j = raw ? JSON.parse(raw) : []; return Array.isArray(j) ? j.filter((x) => typeof x === 'string').slice(0, cap) : []; } catch { return []; }
}
/** The new id goes first; ids pushed off the end are returned so their records can be deleted. */
export function addToIndex(index: string[], id: string): { index: string[]; dropped: string[] } {
  const all = [id, ...index.filter((x) => x !== id)];
  return { index: all.slice(0, MAX_RUNS), dropped: all.slice(MAX_RUNS) };
}
export const removeFromIndex = (index: string[], id: string) => index.filter((x) => x !== id);
/** Totals for the history header. */
export function totals(runs: RunRecord[]) { return { count: runs.length, distM: runs.reduce((a, r) => a + r.distM, 0), timeS: runs.reduce((a, r) => a + r.timeS, 0) }; }
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function fmtDate(ms: number): string { const d = new Date(ms); return `${d.getDate()} ${MONTHS[d.getMonth()]}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; }
