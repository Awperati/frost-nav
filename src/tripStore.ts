// The unfinished trip lives in Android's encrypted store on this phone. Nothing here touches the network.
import * as SecureStore from 'expo-secure-store';
import { parseTrip, serializeTrip, type TripRecord } from './core/trip';

const KEY = 'frostnav.trip';
export async function loadTrip(now = Date.now()): Promise<TripRecord | null> {
  try { return parseTrip(await SecureStore.getItemAsync(KEY), now); } catch { return null; }
}
export async function saveTrip(t: TripRecord): Promise<void> {
  try { await SecureStore.setItemAsync(KEY, serializeTrip(t)); } catch { /* the trip still runs, it just cannot be resumed after a kill */ }
}
export async function clearTrip(): Promise<void> { try { await SecureStore.deleteItemAsync(KEY); } catch { /* nothing stored */ } }
