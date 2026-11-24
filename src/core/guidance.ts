// Which spoken prompt to say, and when, given distance to the next maneuver and speed.
import type { Maneuver } from './valhalla';
export interface Prompt { at: 'far' | 'near' | 'now'; text: string }

/** Prompt distances in metres by speed (m/s): drivers get earlier warnings than walkers. */
export function promptDistances(speedMs: number): { far: number; near: number; now: number } {
  if (speedMs > 16) return { far: 800, near: 250, now: 40 };
  if (speedMs > 6) return { far: 400, near: 150, now: 25 };
  return { far: 80, near: 40, now: 12 };
}
export function nextPrompt(m: Maneuver, distToM: number, speedMs: number, said: Set<string>): Prompt | null {
  const d = promptDistances(speedMs);
  const text = m.verbal ?? m.text;
  const key = (a: string) => `${m.shapeStart}:${a}`;
  const at = distToM <= d.now ? 'now' : distToM <= d.near ? 'near' : distToM <= d.far ? 'far' : null;
  if (!at || said.has(key(at))) return null;
  // a turn that is only just ahead gets the one short "now" prompt, not "near" and then "now" a second later
  if (at === 'near' && distToM <= d.now * 2 && !(m.type >= 4 && m.type <= 6)) { said.add(key(at)); return null; }
  said.add(key(at));
  if (at === 'now') return { at, text: m.text };
  return { at, text: at === 'far' ? `In ${roundDist(distToM)}, ${lower(text)}` : text };
}
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
export function roundDist(m: number): string {
  if (m >= 1000) return `${(m / 1000).toFixed(1).replace(/\.0$/, '')} kilometres`;
  if (m < 200) return `${Math.max(10, Math.round(m / 10) * 10)} metres`; // a walker at 78 m hears "80", not "100"
  return `${Math.round(m / 50) * 50} metres`;
}
