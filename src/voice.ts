// Spoken guidance: one place for speaking, the saved mute choice, and asking Android to lower other audio.
import * as Speech from 'expo-speech';
import * as SecureStore from 'expo-secure-store';
import { setAudioModeAsync } from 'expo-audio';
import { mutedValue, parseMuted } from './core/voicePref';

const KEY = 'frostnav.voiceMuted';
let muted = false;

/** Load the saved choice and tell the system we only need a short moment of audio (other audio ducks, not stops). */
export async function initVoice(): Promise<boolean> {
  try { muted = parseMuted(await SecureStore.getItemAsync(KEY)); } catch { muted = false; }
  try { await setAudioModeAsync({ interruptionMode: 'duckOthers', playsInSilentMode: true, shouldPlayInBackground: false }); } catch { /* best effort */ }
  return muted;
}
export async function setMuted(m: boolean): Promise<void> {
  muted = m;
  if (m) Speech.stop();
  try { await SecureStore.setItemAsync(KEY, mutedValue(m)); } catch { /* keeps the choice for this run only */ }
}
export const isMuted = () => muted;
export function stopSpeech() { Speech.stop(); }
export function say(text: string, urgent = false) {
  if (muted) return;
  if (urgent) Speech.stop(); // drop a late earlier prompt so the turn call is heard on time
  Speech.speak(text, { language: 'en-AU' });
}
