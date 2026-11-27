// The trip's foreground service (modules/trip-service): keeps GPS fixes coming with the screen off, with a small ongoing notification.
// Without the native module (tests, other platforms) every call does nothing.
import { PermissionsAndroid, Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

interface Native { show(title: string, text: string): boolean; stop(): boolean; keepScreenOn(on: boolean): boolean; addListener(name: 'onStop', cb: () => void): { remove(): void } }
const native = requireOptionalNativeModule<Native>('TripService');

/** Android 13 and later ask before showing a notification. Asked once; refusing does not stop the trip (the keep-alive still runs). */
export function askNotificationPermission(): Promise<boolean> {
  if (Platform.OS !== 'android' || Number(Platform.Version) < 33) return Promise.resolve(true);
  // One question at a time: two requests at once opened two permission screens and Android closed the app.
  inFlight ??= (async () => {
    try {
      const perm = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS;
      if (await PermissionsAndroid.check(perm)) return true;
      return (await PermissionsAndroid.request(perm)) === PermissionsAndroid.RESULTS.GRANTED;
    } catch { return false; }
  })().finally(() => { inFlight = null; });
  return inFlight;
}
let inFlight: Promise<boolean> | null = null;

export const tripService = {
  /** Start the service, or change its notification. */
  show(title: string, text: string): boolean { try { return native?.show(title, text) ?? false; } catch { return false; } },
  /** Hold the screen on (a drive trip, see core/gps.ts), or let it time out again. */
  keepScreenOn(on: boolean): void { try { native?.keepScreenOn(on); } catch { /* the screen times out as before */ } },
  /** End it (trip over, cancelled or arrived). */
  stop(): void { try { native?.stop(); } catch { /* nothing running */ } },
  /** Stop was pressed in the notification. Returns the function that unsubscribes. */
  onStop(cb: () => void): () => void { try { const s = native?.addListener('onStop', cb); return () => s?.remove(); } catch { return () => {}; } },
};
