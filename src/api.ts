import { config } from './config';
import { authHeader } from './auth';
import type { Mode, Place } from './core/intents';
import { buildSearchUrl, mapPhoton, rankByDistance, type SearchResult } from './core/geocode';
import { addressesUrl, parseAddresses, type Box, type Pt } from './core/houseLabels';
import { buildTraceRequest, mapSpeedLimits, tracePieces, type SpeedLimit } from './core/progress';
import { COSTING, buildRouteRequest, mapRoute, type Route } from './core/valhalla';
import type { RouteOptions } from './core/routeOptions';
import { retryAfterS } from './core/ratelimit';
import { AuthError, PlainError, RateLimitedError, TimeoutError, fromFetchError, fromStatus } from './core/failure';
import { searchLoop } from './core/loop';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * One server call with a time limit that also covers reading the answer (a connection that stalls half way is a timeout, not a hang).
 * Throws our own errors: AuthError (401), RateLimitedError (429), HttpError (5xx), TimeoutError, NetworkError.
 * `body` is the JSON answer, or {} when the answer is not JSON.
 */
async function callJson(url: string, init: RequestInit, timeoutMs: number): Promise<{ res: Response; body: any }> {
  const ctl = new AbortController();
  if (init.signal) { if (init.signal.aborted) ctl.abort(); else init.signal.addEventListener('abort', () => ctl.abort()); } // the caller can cancel too (a newer search replaces an older one)
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctl.signal });
    const bad = fromStatus(res.status, retryAfterS(res));
    if (bad) throw bad;
    let body: any = {};
    try { body = await res.json(); } catch { if (ctl.signal.aborted) throw new TimeoutError(); }
    return { res, body };
  } catch (e) {
    throw fromFetchError(e); // our own errors pass through unchanged, a raw network exception becomes NetworkError
  } finally { clearTimeout(timer); }
}
const postJson = (url: string, body: unknown, ms: number) => callJson(url, { method: "POST", headers: { "content-type": "application/json", ...authHeader() }, body: JSON.stringify(body) }, ms);

export async function fetchRoute(points: Place[], mode: Mode, routeOptions?: RouteOptions): Promise<Route> {
  const go = () => postJson(config.valhalla, buildRouteRequest(points, mode, 'en-AU', routeOptions), 20000);
  let out: { body: any };
  try { out = await go(); }
  catch (e) {
    if (!(e instanceof RateLimitedError) || e.retryAfterS > 5) throw e;
    await sleep(e.retryAfterS * 1000); out = await go(); // short wait: try once more quietly
  }
  const r = mapRoute(out.body, COSTING[mode]);
  r.target = { lat: points[points.length - 1].lat, lon: points[points.length - 1].lon, label: points[points.length - 1].label, ...(points[points.length - 1].street ? { street: points[points.length - 1].street } : {}) };
  return r;
}

/** Points on the line "this many km away along the roads" around a place (Valhalla isochrone, distance contour). */
async function fetchContour(start: Place, km: number): Promise<Place[]> {
  const body = { locations: [{ lat: start.lat, lon: start.lon }], costing: 'pedestrian', contours: [{ distance: km }], polygons: false, denoise: 0.2, generalize: 20 };
  const { res, body: j } = await postJson(config.isochrone, body, 15000);
  if (!res.ok) throw new PlainError('No contour service.');
  const line: unknown = j?.features?.[0]?.geometry?.coordinates;
  return Array.isArray(line) ? line.filter((c) => Array.isArray(c) && c.length >= 2).map((c: number[]) => ({ lat: c[1], lon: c[0] })) : [];
}

/** Loop of about `targetM` metres: tries a few shapes and keeps the best (see searchLoop). */
export function fetchLoop(start: Place, targetM: number, headingDeg: number, mode: Mode): Promise<Route> {
  return searchLoop(start, targetM, headingDeg, (pts) => fetchRoute(pts, mode), fetchContour);
}

/** Speed limits along a driving route (Valhalla trace_attributes). Best effort: no data means no sign. */
export async function fetchLimits(route: Route): Promise<SpeedLimit[]> {
  const out: SpeedLimit[] = [];
  for (const piece of tracePieces(route.shape)) { // very long drives are asked in pieces (the router has a size limit)
    try {
      const { res, body } = await postJson(config.trace, buildTraceRequest(piece.shape), 15000);
      if (res.ok) out.push(...mapSpeedLimits(body).map((l) => ({ ...l, fromIndex: l.fromIndex + piece.from, toIndex: l.toIndex + piece.from })));
    } catch (e) {
      if (!out.length || e instanceof AuthError) throw e;
      break; // keep the limits already read
    }
  }
  return out;
}

/** Address and place search (Photon behind our login), biased toward where you are. */
export async function searchPlaces(q: string, near: Place | null, signal?: AbortSignal): Promise<SearchResult[]> {
  const { res, body } = await callJson(buildSearchUrl(config.search, q, near), { headers: authHeader(), signal }, 8000);
  return res.ok ? rankByDistance(mapPhoton(body), near) : [];
}

/** The house numbers in one square of the map (zoom 17 and closer only: see HouseNumbers). */
export async function fetchAddresses(box: Box): Promise<Pt[]> {
  const { res, body } = await callJson(addressesUrl(config.addresses, box), { headers: authHeader() }, 8000);
  return res.ok ? parseAddresses(body) : [];
}
