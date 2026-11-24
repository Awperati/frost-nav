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

/** Which side the speed sign sits on so the destination pin is not drawn under it: the usual right side, the left when the pin is there, faded when both are in the way. The pin is at `pin` (screen dp, the point of the pin), its number tag stands above it. */
export function speedSignSide(pin: { x: number; y: number } | null, wPx: number, hPx: number, bottomPx: number, pad = 20, size = 90, lift = 16): 'right' | 'left' | 'faded' {
  if (!pin) return 'right';
  const top = hPx - bottomPx - lift - size, bottom = hPx - bottomPx - lift;
  const hit = (x0: number) => pin.x + 32 > x0 && pin.x - 32 < x0 + size && pin.y + 8 > top && pin.y - 64 < bottom;
  if (!hit(wPx - pad - size)) return 'right';
  return hit(pad) ? 'faded' : 'left';
}

/** Compass changes smaller than this (degrees) are sensor wobble and do not turn the map while you are standing still. */
export const COMPASS_DEADBAND = 8;
/** The compass reading to use: true north when the phone has it, else magnetic; null when there is none (-1). */
export function compassReading(trueHeading: number | null | undefined, magHeading: number | null | undefined): number | null {
  if (trueHeading != null && Number.isFinite(trueHeading) && trueHeading >= 0) return norm360(trueHeading);
  if (magHeading != null && Number.isFinite(magHeading) && magHeading >= 0) return norm360(magHeading);
  return null;
}
/**
 * Map heading while you are slow or stopped: follow the compass (GPS course is noise below about 1 m/s), gently, ignoring small wobble.
 * Above that speed the GPS course drives the map instead (usableHeading), so the compass is ignored.
 */
export function compassFollow(prev: number, compass: number | null, speedMs: number | null | undefined): number {
  if (compass == null || (speedMs ?? 0) > 1) return prev;
  if (Math.abs(angleDiff(prev, compass)) < COMPASS_DEADBAND) return prev;
  return smoothHeading(prev, compass, 0.3);
}
/** The bearing the camera uses: 0 in north-up mode, else the heading. */
export function cameraBearing(heading: number, northUp: boolean): number {
  return northUp ? 0 : heading;
}
