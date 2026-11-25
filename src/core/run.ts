// Free run (no destination): a distance goal, live stats, a chime at the turnaround point, and a saved summary. Pure and testable; nothing here touches the phone.
import { distanceM } from './corrections';

/** ONE-LINE SWITCH. true: the slider value is the TOTAL run (2 km = 1 km out, turn, 1 km back). false: the slider is how far OUT you go (2 km = turn at 2 km, 4 km in all). */
export const SLIDER_IS_TOTAL = true;
export const GOAL_MIN_M = 500, GOAL_MAX_M = 21000, GOAL_STEP_M = 500;
export const GOAL_PRESETS_M = [2000, 5000, 10000] as const;
export const DEFAULT_GOAL_M = 5000;
export const clampGoal = (m: number) => Math.min(GOAL_MAX_M, Math.max(GOAL_MIN_M, Math.round(m / GOAL_STEP_M) * GOAL_STEP_M));
/** Where you turn round (metres run). */
export const turnPointM = (goalM: number) => (SLIDER_IS_TOTAL ? goalM / 2 : goalM);
/** Where the whole run is done. */
export const totalM = (goalM: number) => (SLIDER_IS_TOTAL ? goalM : goalM * 2);
/** Slider track position (0..1) and back. */
export const goalToFrac = (goalM: number) => (clampGoal(goalM) - GOAL_MIN_M) / (GOAL_MAX_M - GOAL_MIN_M);
export const fracToGoal = (f: number) => clampGoal(GOAL_MIN_M + Math.min(1, Math.max(0, f)) * (GOAL_MAX_M - GOAL_MIN_M));
export const TURN_SAY = 'Halfway. Time to turn around.';
export const TURN_SAY_OUT = 'You have reached your turning point. Time to turn around.';
export const DONE_SAY = 'You have reached your goal. Well done.';
export const turnSay = () => (SLIDER_IS_TOTAL ? TURN_SAY : TURN_SAY_OUT);

export interface RunFix { lat: number; lon: number; t: number; accuracy?: number | null; speed?: number | null }
export type RunEvent = 'turn' | 'done';
/** A fix with a worse accuracy than this (metres) is not used. */
export const MAX_ACCURACY_M = 35;
/** Faster than this (m/s, 43 km/h) is not a runner: the fix is thrown away. */
export const MAX_RUN_SPEED_MS = 12;
/** Fixes closer than this to the last used one (metres) are standing still or GPS wobble. */
export const MIN_STEP_M = 3;
/** No fix for longer than this (seconds, 15 minutes) is a pause or a restart, not running: the next fix only starts the line again, no distance is added. A shorter gap (a tunnel) is counted in a straight line. */
export const MAX_GAP_S = 900;
/** After this many thrown-away fixes in a row the next one becomes the new start point (no distance added), so a real jump does not freeze the run. */
export const RESYNC_AFTER = 3;
/** The current pace looks back this long (seconds). */
export const PACE_WINDOW_S = 30;
/** Calories: about 1.036 kcal per kg per km for running (net). */
export const KCAL_PER_KG_KM = 1.036;
export const kcal = (weightKg: number | null, distM: number): number | null => (weightKg && weightKg > 0 ? Math.round(weightKg * (distM / 1000) * KCAL_PER_KG_KM) : null);

export interface RunStats { distM: number; elapsedS: number; movingS: number; paceNowSPerKm: number | null; paceAvgSPerKm: number | null; kcal: number | null; turned: boolean; done: boolean; goalM: number; turnAtM: number; totalM: number }
export interface RunRecord { v: 1; id: string; startedAt: number; distM: number; timeS: number; movingS: number; avgPaceSPerKm: number | null; kcal: number | null; goalM: number; line: string }

/** Everything needed to carry on a run after the app was killed (saved every few seconds while running). */
export interface RunSnapshot { v: 1; goalM: number; startedAt: number; savedAt: number; dist: number; moving: number; turned: boolean; done: boolean; segments: [number, number][][]; last: { lat: number; lon: number; t: number } | null }

export class RunTracker {
  /** [lon, lat] of the used fixes, in pieces: a new piece starts after a GPS jump or a long gap, so no line is drawn across them. */
  readonly segments: [number, number][][] = [];
  get points(): [number, number][] { return this.segments.flat(); }
  get pointCount(): number { let n = 0; for (const g of this.segments) n += g.length; return n; }
  private dist = 0; private moving = 0; private last: RunFix | null = null; private rejected = 0;
  private pausedMs = 0; // time the app was closed in the middle of the run (after a kill); it is not part of the clock
  private turned = false; private done = false; private recent: { t: number; d: number }[] = [];
  constructor(readonly goalM: number, private weightKg: number | null, readonly startedAt: number) {}

  /** Feed one GPS fix. Returns the events it caused ("turn" once, "done" once). */
  feed(f: RunFix): RunEvent[] {
    if (typeof f.accuracy === 'number' && f.accuracy > MAX_ACCURACY_M) return [];
    if (!this.last) { this.accept(f); return []; }
    const dt = (f.t - this.last.t) / 1000;
    if (dt <= 0) return [];
    if (dt > MAX_GAP_S) { this.accept(f, true); return []; }
    const seg = distanceM(this.last.lat, this.last.lon, f.lat, f.lon);
    if (seg / dt > MAX_RUN_SPEED_MS) { if (++this.rejected >= RESYNC_AFTER) this.accept(f, true); return []; }
    this.rejected = 0;
    if (seg < MIN_STEP_M) return [];
    this.dist += seg;
    if (seg / dt >= 0.5) this.moving += Math.min(dt, 30);
    this.accept(f);
    const ev: RunEvent[] = [];
    if (!this.turned && this.dist >= turnPointM(this.goalM)) { this.turned = true; ev.push('turn'); }
    if (!this.done && this.dist >= totalM(this.goalM)) { this.done = true; ev.push('done'); }
    return ev;
  }
  private accept(f: RunFix, fresh = false) {
    this.last = f; this.rejected = 0; if (fresh || !this.segments.length) this.segments.push([]); this.segments[this.segments.length - 1].push([f.lon, f.lat]); this.recent.push({ t: f.t, d: this.dist });
    while (this.recent.length > 2 && f.t - this.recent[0].t > PACE_WINDOW_S * 2000) this.recent.shift();
  }
  setWeight(kg: number | null) { this.weightKg = kg; }
  snapshot(now: number): RunSnapshot { return { v: 1, goalM: this.goalM, startedAt: this.startedAt, savedAt: now, dist: this.dist, moving: this.moving, turned: this.turned, done: this.done, segments: this.segments.map((g) => g.slice()), last: this.last ? { lat: this.last.lat, lon: this.last.lon, t: this.last.t } : null }; }
  /** Carry on from a snapshot: the distance so far stays, the first new fix joins on in a straight line (the time in between is not counted as moving). */
  static restore(s: RunSnapshot, weightKg: number | null, now?: number): RunTracker {
    const t = new RunTracker(s.goalM, weightKg, s.startedAt); t.dist = s.dist; t.moving = s.moving; t.turned = s.turned; t.done = s.done; for (const g of s.segments) t.segments.push(g.map((p) => [p[0], p[1]] as [number, number])); t.last = s.last ? { ...s.last } : null;
    if (now !== undefined) t.pausedMs = Math.max(0, now - s.savedAt); // reopened `now`: the time since the checkpoint does not count
    return t;
  }
  stats(now: number): RunStats {
    const elapsedS = Math.max(0, Math.round((now - this.startedAt - this.pausedMs) / 1000));
    const km = this.dist / 1000, avg = km >= 0.05 && this.moving > 0 ? this.moving / km : null;
    let paceNow: number | null = null;
    const r = this.recent, end = r[r.length - 1];
    if (end) { const from = r.find((p) => end.t - p.t <= PACE_WINDOW_S * 1000); if (from && end.t - from.t >= 5000 && end.d - from.d >= 10) paceNow = (end.t - from.t) / 1000 / ((end.d - from.d) / 1000); }
    return { distM: this.dist, elapsedS, movingS: Math.round(this.moving), paceNowSPerKm: paceNow, paceAvgSPerKm: avg, kcal: kcal(this.weightKg, this.dist), turned: this.turned, done: this.done, goalM: this.goalM, turnAtM: turnPointM(this.goalM), totalM: totalM(this.goalM) };
  }
  summary(now: number, line: string): RunRecord {
    const s = this.stats(now);
    return { v: 1, id: String(this.startedAt), startedAt: this.startedAt, distM: Math.round(s.distM), timeS: s.elapsedS, movingS: s.movingS, avgPaceSPerKm: s.paceAvgSPerKm === null ? null : Math.round(s.paceAvgSPerKm), kcal: s.kcal, goalM: this.goalM, line };
  }
}

/** The record of an interrupted run as it was at its last checkpoint (Save it, or a new run started while it was waiting). `saved` is false under 50 m. */
export function finishedFromSnapshot(s: RunSnapshot, weightKg: number | null, line: string): { rec: RunRecord; saved: boolean } {
  const rec = RunTracker.restore(s, weightKg).summary(s.savedAt, line);
  return { rec, saved: rec.distM >= 50 };
}

/** The checkpoint and the notification are written from the GPS fixes (timers stop with the screen off), at most this often. */
export const CHECKPOINT_MS = 15000;
export const due = (lastAt: number, now: number, everyMs = CHECKPOINT_MS) => now - lastAt >= everyMs;

// ---- words and numbers on the screen ----
const p2 = (n: number) => String(n).padStart(2, '0');
/** 5:42 for 342 s/km; "--:--" when unknown or absurd (slower than 30 min/km). */
export const fmtPace = (sPerKm: number | null): string => { if (sPerKm === null || !Number.isFinite(sPerKm) || sPerKm <= 0 || sPerKm > 1800) return '--:--'; const s = Math.round(sPerKm); return `${Math.floor(s / 60)}:${p2(s % 60)}`; };
export const fmtTime = (s: number): string => { const t = Math.max(0, Math.round(s)); const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60); return h > 0 ? `${h}:${p2(m)}:${p2(t % 60)}` : `${m}:${p2(t % 60)}`; };
export const fmtKm = (m: number): string => `${(Math.floor(Math.max(0, m) / 10) / 100).toFixed(2)} km`;
export const fmtGoal = (m: number): string => `${m / 1000} km`;
export const fmtKcal = (k: number | null): string => (k === null ? 'add your weight for calories' : `about ${k} kcal`);

/** The words under the slider: what the number means and where the chime will sound. */
export const goalWords = (goalM: number) => `${fmtGoal(totalM(goalM))} run. Chime at ${fmtGoal(turnPointM(goalM))}, then turn round.`;
export const sliderLabel = (goalM: number) => `Run distance, ${fmtGoal(goalM)}${SLIDER_IS_TOTAL ? ' in all' : ' out'}`;


/** What the voice says for the events one fix caused, in order: the turn line, then the finish line (one fix can pass both). */
export const eventLines = (ev: RunEvent[]): string[] => ev.map((e) => (e === 'turn' ? turnSay() : DONE_SAY));

// ---- words for TalkBack: "5:42 /km" would be read as "5 colon 42 slash k m" ----
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
export const timeSpoken = (s: number): string => { const t = Math.max(0, Math.round(s)), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), x = t % 60; return [h ? plural(h, 'hour') : '', h || m ? plural(m, 'minute') : '', plural(x, 'second')].filter(Boolean).join(' '); };
export const paceSpoken = (sPerKm: number | null): string => { if (fmtPace(sPerKm) === '--:--') return 'not known yet'; const t = Math.round(sPerKm as number); return `${plural(Math.floor(t / 60), 'minute')} ${plural(t % 60, 'second')} per kilometre`; };
export const kmSpoken = (m: number): string => { const k = Math.floor(Math.max(0, m) / 10) / 100; return k === 1 ? '1 kilometre' : `${k.toFixed(2)} kilometres`; };
/** The status line's spoken words change only when the phase changes, so a live region does not read out every fix. */
export const phaseLabel = (st: Pick<RunStats, 'turned' | 'done'>): string => (st.done ? 'Goal reached. Finish when you are ready.' : st.turned ? 'Heading back' : 'Out to the turn');

// ---- weight (kept on the phone only) ----
export const WEIGHT_MIN = 30, WEIGHT_MAX = 250;
export function parseWeight(s: string | null | undefined): number | null {
  if (!s) return null;
  const n = Number(String(s).trim().replace(',', '.'));
  return Number.isFinite(n) && n >= WEIGHT_MIN && n <= WEIGHT_MAX ? Math.round(n * 10) / 10 : null;
}
