// How hard to ask the phone for GPS. The GPS chip is the biggest battery cost, so it only works hard while a trip is on.
import { GPS_UPDATES } from './puck';

export type GpsPlan =
  | { watch: false }
  | { watch: true; accuracy: 'balanced' | 'best'; distanceInterval: number; timeInterval: number; compass: boolean };

/** Idle (no trip, app in front): a fix every 10 m or 4 s at balanced accuracy is enough for the dot, the search distances and planning a route. */
export const IDLE_GPS = { distanceInterval: 10, timeInterval: 4000 } as const;

/**
 * - Trip on: the best fixes, as often as the arrow needs (GPS_UPDATES), also with the screen off or another app in front, so the trip does not lose its place.
 * - No trip, app in front: balanced accuracy and slow updates.
 * - No trip, app out of sight: no GPS at all; it starts again when you come back.
 * The compass only matters while the screen is in use.
 */
export function gpsPlan(navigating: boolean, appActive: boolean): GpsPlan {
  if (navigating) return { watch: true, accuracy: 'best', ...GPS_UPDATES, compass: appActive };
  if (!appActive) return { watch: false };
  return { watch: true, accuracy: 'balanced', ...IDLE_GPS, compass: true };
}
