import { PlainError } from './failure';
// Builds Valhalla /route requests and maps the answer to our own shape. Open engine, OSM data only.
import type { Mode, Place } from './intents';
import { autoCostingOptions, emptyRouteOptions, type RouteOptions } from './routeOptions';

export const COSTING: Record<Mode, 'auto' | 'pedestrian'> = { drive: 'auto', walk: 'pedestrian', run: 'pedestrian' };

export function buildRouteRequest(points: Place[], mode: Mode, lang = 'en-AU', options?: RouteOptions) {
  if (points.length < 2) throw new Error('a route needs at least two points');
  const req: Record<string, unknown> = {
    // A numbered address on foot: end on a street, not on the footpath or trail that happens to be nearer the property point (49 Bridge Road, Mackay: the Bluewater Trail is 22 m away, Bridge Road 34 m).
    // Tried on a local Valhalla 3.5.1: this filter moves that walk end onto Bridge Road, and a "street" name on the location changes nothing, so no name is sent.
    locations: points.map((p, i) => ({ lat: p.lat, lon: p.lon, type: i === 0 || i === points.length - 1 ? 'break' : 'through', ...(i === 0 && typeof p.heading === 'number' && Number.isFinite(p.heading) ? { heading: Math.round(((p.heading % 360) + 360) % 360), heading_tolerance: 60 } : {}), ...(i === points.length - 1 && p.street && COSTING[mode] === 'pedestrian' ? { search_filter: { min_road_class: 'residential' } } : {}) })),
    costing: COSTING[mode],
    directions_options: { units: 'kilometers', language: lang },
  };
  if (mode === 'run') req.costing_options = { pedestrian: { walking_speed: 9, use_hills: 0.3, walkway_factor: 0.9 } };
  // Route options are for driving only; walk and run never get them. With every option off this adds nothing,
  // so the request is byte-for-byte what it was before the feature. (The auto names were not tried live here.)
  const auto = COSTING[mode] === 'auto' ? autoCostingOptions(options ?? emptyRouteOptions()) : null;
  if (auto) req.costing_options = { auto };
  return req;
}

export interface Maneuver { text: string; verbal?: string; /** Valhalla's short call for the last moment ("Keep left to take exit 66.") */ short?: string; type: number; lengthM: number; timeS: number; shapeStart: number; shapeEnd: number }
/** target = the place that was asked for; the road-snapped route end can sit tens of metres away from it. */
export interface Route { distanceM: number; timeS: number; shape: [number, number][]; maneuvers: Maneuver[]; target?: { lat: number; lon: number; label?: string; street?: string } }

/** Valhalla encodes shapes as polyline with 6 decimals; returns [lon, lat] pairs for MapLibre. */
export function decodePolyline6(str: string): [number, number][] {
  const out: [number, number][] = [];
  let i = 0, lat = 0, lon = 0;
  while (i < str.length) {
    for (const axis of [0, 1]) {
      let shift = 0, result = 0, b: number;
      do { b = str.charCodeAt(i++) - 63; result |= (b & 31) << shift; shift += 5; } while (b >= 32);
      const d = result & 1 ? ~(result >> 1) : result >> 1;
      if (axis === 0) lat += d; else lon += d;
    }
    out.push([lon / 1e6, lat / 1e6]);
  }
  return out;
}

/** Why Valhalla refused, in plain words. 154 = farther than it plans for (250 km on foot), 171 = no road by one of the points. */
export function refusalText(errorCode: unknown, costing: 'auto' | 'pedestrian' = 'auto'): string {
  if (errorCode === 154) return costing === 'pedestrian' ? 'Too far to walk or run (over 250 km). Pick Drive.' : 'Too far to plan a route there.';
  if (errorCode === 171) return 'No road near that place.';
  return 'No route found between those places.';
}

export function mapRoute(resp: any, costing: 'auto' | 'pedestrian' = 'auto'): Route {
  const trip = resp?.trip;
  if (!trip || trip.status !== 0 || !trip.legs?.length) {
    const code = Number(resp?.error_code);
    throw new PlainError(refusalText(resp?.error_code, costing), Number.isFinite(code) ? code : undefined);
  }
  const shape: [number, number][] = [];
  const maneuvers: Maneuver[] = [];
  for (const leg of trip.legs) {
    const offset = shape.length ? shape.length - 1 : 0;
    const pts = decodePolyline6(leg.shape);
    shape.push(...(offset ? pts.slice(1) : pts));
    for (const m of leg.maneuvers ?? []) {
      maneuvers.push({
        text: m.instruction, verbal: m.verbal_pre_transition_instruction ?? m.verbal_succinct_transition_instruction, short: m.verbal_transition_alert_instruction,
        type: m.type, lengthM: Math.round(m.length * 1000), timeS: Math.round(m.time),
        shapeStart: m.begin_shape_index + offset, shapeEnd: m.end_shape_index + offset,
      });
    }
  }
  return { distanceM: Math.round(trip.summary.length * 1000), timeS: Math.round(trip.summary.time), shape, maneuvers };
}
