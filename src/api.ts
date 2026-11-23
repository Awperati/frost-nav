import { config } from './config';
import { AuthError, authHeader } from './auth';
import type { Mode, Place } from './core/intents';
import { buildRouteRequest, mapRoute, type Route } from './core/valhalla';
import { correctScale, loopWaypoints } from './core/loop';

export async function fetchRoute(points: Place[], mode: Mode): Promise<Route> {
  const res = await fetch(config.valhalla, {
    method: 'POST', headers: { 'content-type': 'application/json', ...authHeader() },
    body: JSON.stringify(buildRouteRequest(points, mode)),
  });
  if (res.status === 401) throw new AuthError('Please log in again');
  return mapRoute(await res.json());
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
