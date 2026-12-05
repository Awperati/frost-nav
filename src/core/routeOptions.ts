// Route options for DRIVE mode: avoid tolls, motorways and unpaved roads. Pure: no storage, no network.
// The Valhalla auto costing option names below (use_tolls, use_highways, exclude_unpaved) are from the
// Valhalla documentation. They were NOT tried against a live routing server here: live behaviour is UNVERIFIED.
import { PlainError } from './failure';
import type { Mode } from './intents';

export interface RouteOptions {
  avoidTolls: boolean;
  avoidMotorways: boolean;
  avoidUnpaved: boolean;
}

/** All options off: the request is exactly the same as before this feature existed. */
export const emptyRouteOptions = (): RouteOptions => ({ avoidTolls: false, avoidMotorways: false, avoidUnpaved: false });
export const DEFAULT_ROUTE_OPTIONS: RouteOptions = Object.freeze(emptyRouteOptions());

const on = (v: unknown) => v === true;

/** Reads what was stored. Garbled, missing or partial values mean "off" for the parts that are not a plain true. */
export function parseRouteOptions(raw: string | null | undefined): RouteOptions {
  if (!raw) return emptyRouteOptions();
  try {
    const j = JSON.parse(raw);
    if (!j || typeof j !== 'object' || Array.isArray(j)) return emptyRouteOptions();
    return { avoidTolls: on(j.avoidTolls), avoidMotorways: on(j.avoidMotorways), avoidUnpaved: on(j.avoidUnpaved) };
  } catch { return emptyRouteOptions(); }
}

/** JSON to store, always all three booleans so a partial old value is corrected on the next save. */
export function serializeRouteOptions(o: RouteOptions): string {
  return JSON.stringify({ avoidTolls: o.avoidTolls === true, avoidMotorways: o.avoidMotorways === true, avoidUnpaved: o.avoidUnpaved === true });
}

export const anyRouteOption = (o: RouteOptions): boolean => o.avoidTolls === true || o.avoidMotorways === true || o.avoidUnpaved === true;

const CHIP_PARTS: [keyof RouteOptions, string][] = [
  ['avoidTolls', 'Avoiding tolls'],
  ['avoidMotorways', 'Avoiding motorways'],
  ['avoidUnpaved', 'Avoiding unpaved'],
];

/** The route-card chip: the options that are on, in a fixed order; null when none is on. */
export function routeOptionsChip(o: RouteOptions): string | null {
  const parts = CHIP_PARTS.filter(([k]) => o[k] === true).map(([, text]) => text);
  return parts.length ? parts.join(', ') : null;
}

/** Plain words when the router finds no route while an option is on; the app offers to turn them off. */
export function routeOptionsRefusalText(o: RouteOptions): string {
  return anyRouteOption(o) ? 'No route found with those route options. Turn them off and try again.' : 'No route found between those places.';
}

// 154 (too far for the costing) and 171 (no road by a point) are about the places, not the route options.
const EXPLAINED_ENGINE_CODES = new Set([154, 171]);

/**
 * The text to show for a refused route, or null when the normal failure message and Retry must be kept.
 * Only a DRIVE request that actually carried options may blame the options; walk/run never send them, and
 * the engine's own "too far" / "no road near that place" answers explain themselves.
 */
export function routeOptionsRefusal(e: unknown, mode: Mode, options: RouteOptions): string | null {
  if (mode !== 'drive' || !anyRouteOption(options)) return null;
  if (!(e instanceof PlainError)) return null;
  if (e.errorCode !== undefined && EXPLAINED_ENGINE_CODES.has(e.errorCode)) return null;
  return routeOptionsRefusalText(options);
}

/** The three switch rows: option key, label and the one-line help under it. */
export const ROUTE_OPTION_ROWS: { key: keyof RouteOptions; label: string; help: string }[] = [
  { key: 'avoidTolls', label: 'Avoid tolls', help: 'Skip toll roads where another way exists.' },
  { key: 'avoidMotorways', label: 'Avoid motorways', help: 'Keep off highways and motorways where possible.' },
  { key: 'avoidUnpaved', label: 'Avoid unpaved', help: 'Stay on sealed roads where possible.' },
];

/** The Valhalla auto costing_options for the options that are on; null when none is on. */
export function autoCostingOptions(o: RouteOptions): { use_tolls?: number; use_highways?: number; exclude_unpaved?: boolean } | null {
  if (!anyRouteOption(o)) return null;
  const c: { use_tolls?: number; use_highways?: number; exclude_unpaved?: boolean } = {};
  if (o.avoidTolls === true) c.use_tolls = 0;
  if (o.avoidMotorways === true) c.use_highways = 0;
  if (o.avoidUnpaved === true) c.exclude_unpaved = true;
  return c;
}
