import { config } from './config';
import { authHeader } from './auth';
import type { Mode, Place } from './core/intents';
import { buildSearchUrl, mapPhoton, rankByDistance, type SearchResult } from './core/geocode';
import { buildTraceRequest, mapSpeedLimits, type SpeedLimit } from './core/progress';
import { buildRouteRequest, mapRoute, type Route } from './core/valhalla';
import { retryAfterS } from './core/ratelimit';
import { RateLimitedError, fromFetchError, fromStatus } from './core/failure';
import { correctScale, loopWaypoints } from './core/loop';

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
    if (e instanceof Error && (e as { name?: string }).name !== "AbortError" && !(e instanceof TypeError)) throw e; // our own typed errors pass through
    throw fromFetchError(e);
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
  const res = await post(config.trace, buildTraceRequest(route.shape), 15000);
  return res.ok ? mapSpeedLimits(await res.json()) : [];
}

/** Address and place search (Photon behind our login), biased toward where you are. */
export async function searchPlaces(q: string, near: Place | null): Promise<SearchResult[]> {
  const res = await call(buildSearchUrl(config.search, q, near), { headers: authHeader() }, 8000);
  return res.ok ? rankByDistance(mapPhoton(await res.json().catch(() => ({}))), near) : [];
}
