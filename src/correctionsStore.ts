// Corrections live in Android's encrypted store on this phone. Nothing here touches the network.
import * as SecureStore from 'expo-secure-store';
import { emptyCorrections, parseCorrections, serializeCorrections, type CorrectionsState } from './core/corrections';

const KEY = 'frostnav.corrections';
export async function loadCorrections(): Promise<CorrectionsState> {
  try { return parseCorrections(await SecureStore.getItemAsync(KEY)); } catch { return emptyCorrections(); }
}
export async function saveCorrections(s: CorrectionsState): Promise<void> {
  try { await SecureStore.setItemAsync(KEY, serializeCorrections(s)); } catch { /* keeps working for this run only */ }
}
export async function wipeCorrections(): Promise<void> { try { await SecureStore.deleteItemAsync(KEY); } catch { /* nothing stored */ } }
