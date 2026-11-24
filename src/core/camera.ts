// Follow-camera maths: smooth the heading so the view turns gently, and keep the puck low on screen.
import { metresPerPixel, toPixels } from './houseLabels';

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
export function followPadding(screenH: number, screenW?: number): { top: number; bottom: number; left: number; right: number } {
  if (screenW !== undefined && isLandscape(screenW, screenH)) return { top: Math.round(screenH * 0.3), bottom: 0, left: landscapeLeft(screenW), right: 0 }; // sideways: the panels are a column on the left, the puck sits in the middle of the free map
  return { top: Math.round(screenH * 0.45), bottom: 0, left: 0, right: 0 };
}
/** The phone is turned sideways. */
export const isLandscape = (w: number, h: number) => w > h;
/** Sideways, the route text and the buttons stack in one column this wide on the left. */
export const landscapeColumn = (w: number) => Math.round(Math.min(w * 0.46, 420));
/** Sideways the data credit has one line along the bottom (always shown, whatever else is on screen); the buttons, the menu and the speed sign keep this much clear of the bottom edge for it. */
export const LANDSCAPE_CREDIT_H = 40;
/** The free map starts this far from the left edge when sideways (the column and its margins). */
export const landscapeLeft = (w: number) => landscapeColumn(w) + 40;

/** Which side the speed sign sits on so the destination pin is not drawn under it: the usual right side, the left when the pin is there, faded when both are in the way. The pin is at `pin` (screen dp, the point of the pin), its number tag stands above it. */
export function speedSignSide(pin: { x: number; y: number } | null, wPx: number, hPx: number, bottomPx: number, pad = 20, size = 90, lift = 16, leftPx = 0): 'right' | 'left' | 'faded' {
  if (!pin) return 'right';
  const top = hPx - bottomPx - lift - size, bottom = hPx - bottomPx - lift;
  const hit = (x0: number) => pin.x + 32 > x0 && pin.x - 32 < x0 + size && pin.y + 8 > top && pin.y - 64 < bottom;
  if (!hit(wPx - pad - size)) return 'right';
  return hit(pad + leftPx) ? 'faded' : 'left';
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

/** Within this far of the destination the camera keeps the pin on the map. */
export const FIT_WITHIN_M = 200, FIT_FADE_M = 100, FIT_MIN_ZOOM = 15.5, PIN_TAG_PX = 60;
/**
 * The zoom that keeps the destination pin (and the number tag above it) inside the free map: clear of the edges, the top panel and the buttons.
 * Within FIT_WITHIN_M of the pin (easing in from 300 m) the map zooms out only as far as needed, and not at all when the pin is already in view, so heading-up stays as it is.
 * The puck sits where followPadding puts it. Pure screen maths (the tilt is ignored); sizes are in dp.
 */
export function fitZoom(zoom: number, you: { lat: number; lon: number } | null, pin: { lat: number; lon: number } | null, bearingDeg: number, wPx: number, hPx: number, topPx: number, bottomPx: number, pad = 16): number {
  if (!you || !pin || !(wPx > 0) || !(hPx > 0)) return zoom;
  const o = toPixels(pin, you, zoom, bearingDeg);
  const dM = Math.hypot(o.x, o.y) * metresPerPixel(zoom, you.lat);
  if (dM >= FIT_WITHIN_M + FIT_FADE_M) return zoom;
  const w = Math.min(1, (FIT_WITHIN_M + FIT_FADE_M - dM) / FIT_FADE_M); // full strength within 200 m, fading to nothing by 300 m so the camera never jumps
  const pd = followPadding(hPx, wPx), top = pd.top, puckY = top + (hPx - top) / 2;
  let s = 1;
  const cap = (room: number, off: number) => { if (off > 1e-6) s = Math.min(s, Math.max(room, 0) / off); };
  cap((wPx - pd.left) / 2 - pad - PIN_TAG_PX / 2, Math.abs(o.x)); // the number tag is as wide as PIN_TAG_PX, centred on the pin
  cap(puckY - PIN_TAG_PX - topPx - pad, -o.y); // above the puck
  cap(hPx - bottomPx - pad - puckY, o.y); // below it
  return s >= 1 ? zoom : Math.max(FIT_MIN_ZOOM, Math.min(zoom, zoom + w * Math.log2(Math.max(s, 1e-3))));
}
