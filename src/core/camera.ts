// Follow-camera maths: smooth the heading so the view turns gently, and keep the puck low on screen.
export const FOLLOW_PITCH = 45;

/** Shortest signed turn from a to b in degrees, -180..180. */
export function angleDiff(a: number, b: number): number {
  return ((b - a + 540) % 360) - 180;
}
export function norm360(d: number): number {
  return ((d % 360) + 360) % 360;
}
/** Move `current` toward `target` by `k` of the gap (0..1), the short way round. */
export function smoothHeading(current: number, target: number, k = 0.35): number {
  return norm360(current + angleDiff(current, target) * k);
}
/** Below this speed (m/s) the GPS heading is noise; keep the last heading. */
export function usableHeading(prev: number, gps: number | null | undefined, speedMs: number | null | undefined): number {
  return gps != null && gps >= 0 && (speedMs ?? 0) > 1 ? gps : prev;
}
/** Top padding (px) so the puck sits in the lower third: more room ahead of you. */
export function followPadding(screenH: number): { top: number; bottom: number; left: number; right: number } {
  return { top: Math.round(screenH * 0.45), bottom: 0, left: 0, right: 0 };
}
