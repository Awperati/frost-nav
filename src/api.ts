import { config } from './config';
import { AuthError, authHeader } from './auth';
import type { Mode, Place } from './core/intents';
import { buildSearchUrl, mapPhoton, type SearchResult } from './core/geocode';
import { buildTraceRequest, mapSpeedLimits, type SpeedLimit } from './core/progress';
import { buildRouteRequest, mapRoute, type Route } from './core/valhalla';
import { retryAfterS } from './core/ratelimit';
import { correctScale, loopWaypoints } from './core/loop';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function fetchRoute(points: Place[], mode: Mode): Promise<Route> {
  const send = () => fetch(config.valhalla, {
    method: 'POST', headers: { 'content-type': 'application/json', ...authHeader() },
    body: JSON.stringify(buildRouteRequest(points, mode)),
  });
  let res = await send();
  const wait = retryAfterS(res);
  if (wait && wait <= 5) { await sleep(wait * 1000); res = await send(); } // short wait: try once more quietly
  if (retryAfterS(res)) throw new Error(`Busy, try again in ${retryAfterS(res)} s`);
  if (res.status === 401) throw new AuthError('Please log in again');
  const r = mapRoute(await res.json());
  r.target = { lat: points[points.length - 1].lat, lon: points[points.length - 1].lon };
  return r;
}

/** Loop of about `targetM` metres: route, measure, rescale, route again (max 3 tries). */
export async function fetchLoop(start: Place, targetM: number, headingDeg: number, mode: Mode): Promise<Route> {
  let scale = 0.7;
  let best: Route | null = null;
  for (let i = 0; i < 3; i++) {
    const r = await fetchRoute(loopWaypoints(start, targetM, headingDeg, 4, scale), mode);
    if (!best || Math.abs(r.distanceM - targetM) < Math.abs(best.distanceM - targetM)) best = r;
    if (Math.abs(r.distanceM - targetM) / targetM < 0.1) break;
    scale = correctScale(scale, targetM, r.distanceM);
  }
  return best!;
}

/** Speed limits along a driving route (Valhalla trace_attributes). Best effort: no data means no sign. */
export async function fetchLimits(route: Route): Promise<SpeedLimit[]> {
  const res = await fetch(config.trace, { method: 'POST', headers: { 'content-type': 'application/json', ...authHeader() }, body: JSON.stringify(buildTraceRequest(route.shape)) });
  return res.ok ? mapSpeedLimits(await res.json()) : [];
}

/** Address and place search (Photon behind our login), biased toward where you are. */
export async function searchPlaces(q: string, near: Place | null): Promise<SearchResult[]> {
  const res = await fetch(buildSearchUrl(config.search, q, near), { headers: authHeader() });
  if (res.status === 401) throw new AuthError('Please log in again');
  return res.ok ? mapPhoton(await res.json()) : []; // a 429 just means no new results this time
}
