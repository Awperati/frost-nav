import { config } from './config';
import { authHeader } from './auth';
import type { Mode, Place } from './core/intents';
import { buildSearchUrl, mapPhoton, rankByDistance, type SearchResult } from './core/geocode';
import { buildTraceRequest, mapSpeedLimits, type SpeedLimit } from './core/progress';
import { buildRouteRequest, mapRoute, type Route } from './core/valhalla';
import { retryAfterS } from './core/ratelimit';
import { PlainError, RateLimitedError, fromFetchError, fromStatus } from './core/failure';
import { searchLoop } from './core/loop';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One server call with a time limit. Throws our own errors: AuthError (401), RateLimitedError (429), HttpError (5xx), TimeoutError, NetworkError. */
async function call(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctl.signal });
    const bad = fromStatus(res.status, retryAfterS(res));
    if (bad) throw bad;
    return res;
  } catch (e) {
    throw fromFetchError(e); // our own errors pass through unchanged, a raw network exception becomes NetworkError
  } finally { clearTimeout(timer); }
}
const post = (url: string, body: unknown, ms: number) => call(url, { method: "POST", headers: { "content-type": "application/json", ...authHeader() }, body: JSON.stringify(body) }, ms);

export async function fetchRoute(points: Place[], mode: Mode): Promise<Route> {
  const go = () => post(config.valhalla, buildRouteRequest(points, mode), 20000);
  let res: Response;
  try { res = await go(); }
  catch (e) {
    if (!(e instanceof RateLimitedError) || e.retryAfterS > 5) throw e;
    await sleep(e.retryAfterS * 1000); res = await go(); // short wait: try once more quietly
  }
  const r = mapRoute(await res.json().catch(() => ({})));
  r.target = { lat: points[points.length - 1].lat, lon: points[points.length - 1].lon, label: points[points.length - 1].label };
  return r;
}

/** Loop of about `targetM` metres: tries a few shapes and keeps the best (see searchLoop). */
/** Points on the line "this many km away along the roads" around a place (Valhalla isochrone, distance contour). */
async function fetchContour(start: Place, km: number): Promise<Place[]> {
  const body = { locations: [{ lat: start.lat, lon: start.lon }], costing: 'pedestrian', contours: [{ distance: km }], polygons: false, denoise: 0.2, generalize: 20 };
  const res = await post(config.isochrone, body, 15000);
  if (!res.ok) throw new PlainError('No contour service.');
  const j: any = await res.json().catch(() => ({}));
  const line: unknown = j?.features?.[0]?.geometry?.coordinates;
  return Array.isArray(line) ? line.filter((c) => Array.isArray(c) && c.length >= 2).map((c: number[]) => ({ lat: c[1], lon: c[0] })) : [];
}

/** Loop of about `targetM` metres: tries a few shapes and keeps the best (see searchLoop). */
export function fetchLoop(start: Place, targetM: number, headingDeg: number, mode: Mode): Promise<Route> {
  return searchLoop(start, targetM, headingDeg, (pts) => fetchRoute(pts, mode), fetchContour);
}

/** Speed limits along a driving route (Valhalla trace_attributes). Best effort: no data means no sign. */
export async function fetchLimits(route: Route): Promise<SpeedLimit[]> {
  const res = await post(config.trace, buildTraceRequest(route.shape), 15000);
  return res.ok ? mapSpeedLimits(await res.json()) : [];
}

/** Address and place search (Photon behind our login), biased toward where you are. */
export async function searchPlaces(q: string, near: Place | null): Promise<SearchResult[]> {
  const res = await call(buildSearchUrl(config.search, q, near), { headers: authHeader() }, 8000);
  return res.ok ? rankByDistance(mapPhoton(await res.json().catch(() => ({}))), near) : [];
}
