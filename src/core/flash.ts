// Flash deep link: frostnav://route?pickup=LAT,LON&dropoff=LAT,LON[&mode=drive|walk|run]
import type { Mode, Place } from './intents';
import { distanceM } from './loop';
export interface FlashRoute { pickup: Place; dropoff: Place; mode: Mode }
const pt = (s: string | null): Place | null => {
  const m = s && /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(s);
  return m && Math.abs(+m[1]) <= 90 && Math.abs(+m[2]) <= 180 ? { lat: +m[1], lon: +m[2] } : null;
};
/** By the pickup, in metres. */
const AT_PICKUP_M = 80;
/** A pickup this far from the road its route starts on is still that route's pickup. */
const SET_BACK_M = 500;
/** Have you been to the pickup? By the place itself; or at the start of the first route (it starts at the pickup); or, on a rerouted trip, driven past the stop on it. */
export function pickupVisited(pos: Place, pickup: Place, shape: [number, number][], cum: number[], maneuvers: { stop?: boolean; shapeStart: number }[], alongM: number, onRoute: boolean): boolean {
  if (distanceM(pos, pickup) < AT_PICKUP_M) return true;
  const stop = maneuvers.find((m) => m.stop);
  const start = { lat: shape[0][1], lon: shape[0][0] };
  if (!stop) return distanceM(start, pickup) < SET_BACK_M && distanceM(pos, start) < AT_PICKUP_M; // every reroute before the pickup has the stop, so no stop = the first route (or an older one, which starts elsewhere)
  return onRoute && alongM >= cum[stop.shapeStart] - AT_PICKUP_M / 2;
}
export function parseFlashLink(uri: string): FlashRoute | null {
  const m = /^frostnav:\/\/route\?(.*)$/i.exec(uri.trim());
  if (!m) return null;
  const p = new URLSearchParams(m[1]);
  const pickup = pt(p.get('pickup')), dropoff = pt(p.get('dropoff'));
  if (!pickup || !dropoff) return null;
  const mode = p.get('mode');
  return { pickup, dropoff, mode: mode === 'walk' || mode === 'run' ? mode : 'drive' };
}
