// Which spoken prompt to say, and when, given distance to the next maneuver and speed.
import type { Maneuver } from './valhalla';
export interface Prompt { at: 'early' | 'far' | 'near' | 'now'; text: string }

/** Prompt distances in metres by speed (m/s): drivers get earlier warnings than walkers. */
export function promptDistances(speedMs: number): { far: number; near: number; now: number } {
  if (speedMs > 16) return { far: 800, near: 250, now: 40 };
  if (speedMs > 6) return { far: 400, near: 150, now: 25 };
  return { far: 80, near: 40, now: 12 };
}
/** On a motorway the first warning comes 2 km out: when you are doing 90 km/h or more, or a ramp, exit, fork or merge is the next step at 60 km/h or more. */
export const EARLY_M = 2000, EARLY_SPEED_MS = 25, EARLY_STEP_SPEED_MS = 16;
export const isMotorwayStep = (m: Pick<Maneuver, 'type'>) => (m.type >= 17 && m.type <= 25) || m.type === 37 || m.type === 38;
export const earlyWarning = (m: Pick<Maneuver, 'type'>, speedMs: number) => speedMs >= EARLY_SPEED_MS || (isMotorwayStep(m) && speedMs > EARLY_STEP_SPEED_MS);
/** The turn after this one counts as close when it comes within this many metres of it: driving 150, on foot 40. */
export const closeGapM = (speedMs: number) => (speedMs > 6 ? 150 : 40);
/** Our own wording of the turn without Valhalla's own ". Then ..." tail and the full stop. */
const bare = (s: string) => s.replace(/[.!]?\s*Then\b.*$/i, '').replace(/[.!]\s*$/, '');
/** A "far" or "near" prompt waits until this long after the last thing said, so two sentences are never on top of each other (a "now" prompt never waits). */
export const MIN_PROMPT_GAP_S = 4;
export function nextPrompt(m: Maneuver, distToM: number, speedMs: number, said: Set<string>, then?: { m: Maneuver; gapM: number } | null, sinceLastS?: number): Prompt | null {
  const d = promptDistances(speedMs);
  const close = !!then && then.gapM <= closeGapM(speedMs) && !(m.type === ENTER_ROUNDABOUT && then.m.type === EXIT_ROUNDABOUT); // (the enter text already says the exit and the street: no "then exit the roundabout")
  // two turns close together are called as one: "Turn left, then turn right"; the second turn's own far prompt is then not needed
  const text = close ? `${bare(m.verbal ?? m.text)}, then ${lower(bare(then!.m.verbal ?? then!.m.text))}` : (m.verbal ?? m.text);
  const key = (a: string) => `${m.shapeStart}:${a}`;
  const at = distToM <= d.now ? 'now' : distToM <= d.near ? 'near' : distToM <= d.far ? 'far' : distToM <= EARLY_M && earlyWarning(m, speedMs) ? 'early' : null;
  if (!at || said.has(key(at))) return null;
  if (at !== 'now' && sinceLastS !== undefined && sinceLastS < MIN_PROMPT_GAP_S) return null; // too soon after the last one: it is asked again on a later fix, nothing is marked said
  // turns are called in route order: once a later turn has had its "near" or "now", this one is behind you (GPS error near a corner can flip the next turn back for a fix)
  for (const k of said) { const [ss, band] = k.split(':'); if (Number(ss) > m.shapeStart && (band === 'near' || band === 'now')) return null; }
  // GPS error can push the distance back out of a band it already left ("now" then "near" again): the later prompts count as the earlier ones said
  if ((['early', 'far', 'near', 'now'] as const).slice(['early', 'far', 'near', 'now'].indexOf(at) + 1).some((later) => said.has(key(later)))) return null;
  // a turn that is only just ahead gets the one short "now" prompt, not "near" and then "now" a second later
  if (at === 'near' && distToM <= d.now * 2 && !(m.type >= 4 && m.type <= 6)) {
    said.add(key(at));
    if (!close) return null;
    said.add(key('now')); said.add(`${then!.m.shapeStart}:far`);
    return { at: 'now', text }; // late but close to the next turn: say both once, now
  }
  said.add(key(at));
  if (close && at !== 'now') said.add(`${then!.m.shapeStart}:far`); // its "near" still comes (with its own "then" if another turn follows)
  if (at === 'now') return { at, text: speakable(isArrive(m) ? 'Your destination is ahead.' : speedMs > FAST_MS && m.short ? m.short : m.text) }; // (at motorway speed the last call is Valhalla's short one: 40 m is under two seconds) // 'You have arrived' is said at the real arrival, which a numbered address reaches later (within 12 m)
  if (isArrive(m)) return { at, text: `Your destination is in ${roundDist(distToM)}` }; // "You have arrived" only at the real arrival
  return { at, text: speakable(at === 'far' || at === 'early' ? `In ${roundDist(distToM)}, ${lower(text)}` : text) };
}
/** Faster than this (m/s, 80 km/h) the last call before a turn is the short one. */
export const FAST_MS = 22;
/** What the voice reads: "A1/Bruce Highway" is said "A1, Bruce Highway" (Valhalla's own spoken text does the same), not "A1 slash Bruce Highway". */
export const speakable = (s: string) => s.replace(/(\S)\/(?=\S)/g, '$1, ');
/** Valhalla's arrive maneuvers: arrive, arrive right, arrive left. */
export const isArrive = (m: Pick<Maneuver, 'type'>) => m.type >= 4 && m.type <= 6;
/** About where the voice says "you have arrived". */
export const ARRIVE_NEAR_M = 30; // the voice says "you have arrived" from about here; the banner waits for the real arrival (a numbered address arrives within 12 m)
export const fmtDist = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 10) * 10} m`);
/** True when the next maneuver is the arrival and we are not there yet (the arrival card takes over at the real arrival). */
export const arrivalAhead = (next: Pick<Maneuver, 'type'> | null | undefined, distM: number | null | undefined) => !!next && isArrive(next) && typeof distM === 'number';
/** The big line of the banner: the maneuver's own words, except the arrival, which reads "Destination in X m" until the real arrival. */
export const ENTER_ROUNDABOUT = 26, EXIT_ROUNDABOUT = 27;
/** Inside a roundabout the big line keeps the exit number: "Take the 3rd exit onto Victoria Street." (Valhalla's own exit text has no number). `before` is the maneuver just passed. */
export function roundaboutExitText(exit: Pick<Maneuver, 'type' | 'text'>, before?: Pick<Maneuver, 'type' | 'text'> | null): string {
  if (exit.type !== EXIT_ROUNDABOUT || !before || before.type !== ENTER_ROUNDABOUT) return exit.text;
  const m = /take the (\d+(?:st|nd|rd|th)) exit(.*)$/i.exec(before.text); return m ? `Take the ${m[1]} exit${m[2]}` : exit.text;
}
export const bannerText = (next: Pick<Maneuver, 'type' | 'text'>, distM: number | null | undefined, before?: Pick<Maneuver, 'type' | 'text'> | null) => (arrivalAhead(next, distM) ? `Destination in ${fmtDist(Math.max(10, distM as number))}` : roundaboutExitText(next, before));
/** The small line under it. */
export const tripLine = (next: Pick<Maneuver, 'type'> | null, distM: number, remainingM: number) => `${arrivalAhead(next, distM) ? '' : `${fmtDist(distM)} to the next turn, `}${(remainingM / 1000).toFixed(1)} km left`;
/** A straight stretch at least this long gets one "Continue for X kilometres" and then nothing until the "far" prompt of the next turn. */
export const CONTINUE_MIN_M = 2000;
export function continuePrompt(m: Maneuver, distToM: number, said: Set<string>, sinceLastS?: number): Prompt | null {
  const key = `${m.shapeStart}:cont`;
  if (distToM < CONTINUE_MIN_M || said.has(key) || (sinceLastS !== undefined && sinceLastS < MIN_PROMPT_GAP_S)) return null;
  said.add(key);
  return { at: 'far', text: `Continue for ${(Math.round(distToM / 100) / 10).toFixed(1).replace(/\.0$/, '')} kilometres` };
}
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
export function roundDist(m: number): string {
  if (m >= 1000) return `${(m / 1000).toFixed(1).replace(/\.0$/, '')} kilometres`;
  if (m < 200) return `${Math.max(10, Math.round(m / 10) * 10)} metres`; // a walker at 78 m hears "80", not "100"
  return `${Math.round(m / 50) * 50} metres`;
}
