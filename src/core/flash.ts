// Flash deep link: frostnav://route?pickup=LAT,LON&dropoff=LAT,LON[&mode=drive|walk|run]
import type { Mode, Place } from './intents';
export interface FlashRoute { pickup: Place; dropoff: Place; mode: Mode }
const pt = (s: string | null): Place | null => {
  const m = s && /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(s);
  return m && Math.abs(+m[1]) <= 90 && Math.abs(+m[2]) <= 180 ? { lat: +m[1], lon: +m[2] } : null;
};
export function parseFlashLink(uri: string): FlashRoute | null {
  const m = /^frostnav:\/\/route\?(.*)$/i.exec(uri.trim());
  if (!m) return null;
  const p = new URLSearchParams(m[1]);
  const pickup = pt(p.get('pickup')), dropoff = pt(p.get('dropoff'));
  if (!pickup || !dropoff) return null;
  const mode = p.get('mode');
  return { pickup, dropoff, mode: mode === 'walk' || mode === 'run' ? mode : 'drive' };
}
