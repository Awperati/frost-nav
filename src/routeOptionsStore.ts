// Drive route options live in Android's encrypted store on this phone. Nothing here touches the network.
import * as SecureStore from 'expo-secure-store';
import { emptyRouteOptions, parseRouteOptions, serializeRouteOptions, type RouteOptions } from './core/routeOptions';

const KEY = 'frostnav.routeoptions';
export async function loadRouteOptions(): Promise<RouteOptions> {
  try { return parseRouteOptions(await SecureStore.getItemAsync(KEY)); } catch { return emptyRouteOptions(); }
}
export async function saveRouteOptions(o: RouteOptions): Promise<void> {
  try { await SecureStore.setItemAsync(KEY, serializeRouteOptions(o)); } catch { /* keeps working for this run only */ }
}
export async function wipeRouteOptions(): Promise<void> { try { await SecureStore.deleteItemAsync(KEY); } catch { /* nothing stored */ } }
