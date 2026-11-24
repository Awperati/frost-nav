// Saved places live in Android's encrypted store on this phone. Nothing here touches the network.
import * as SecureStore from 'expo-secure-store';
import { emptyPlaces, parsePlaces, serializePlaces, type PlacesState } from './core/places';

const KEY = 'frostnav.places';
export async function loadPlaces(): Promise<PlacesState> {
  try { return parsePlaces(await SecureStore.getItemAsync(KEY)); } catch { return emptyPlaces(); }
}
export async function savePlaces(s: PlacesState): Promise<void> {
  try { await SecureStore.setItemAsync(KEY, serializePlaces(s)); } catch { /* keeps working for this run only */ }
}
export async function wipePlaces(): Promise<void> { try { await SecureStore.deleteItemAsync(KEY); } catch { /* nothing stored */ } }
