// The chime for the turnaround point and the finish: our own two notes (assets/chime.wav, made by tools/gen-chime.cjs). Best effort: no sound is never an error.
import { createAudioPlayer, type AudioPlayer } from 'expo-audio';
import { say } from './voice';

let player: AudioPlayer | null = null;
/** Plays the chime; false when it could not (the voice line still comes). */
export function chime(): boolean {
  try {
    if (!player) player = createAudioPlayer(require('../assets/chime.wav'));
    player.seekTo(0); player.play();
    return true;
  } catch { return false; }
}
/**
 * The chime, then the spoken line(s) so they do not talk over each other.
 * With the screen off React Native's timers stop, so the line is spoken when the sound ENDS (a native event, which still arrives);
 * the timer is only the back-up. Spoken once, in order, the first line cutting in and the next ones waiting their turn.
 */
export function chimeAndSay(text: string | string[], afterMs = 1000) {
  const lines = Array.isArray(text) ? text : [text];
  let spoken = false, sub: { remove(): void } | undefined;
  const speak = () => { if (spoken) return; spoken = true; sub?.remove(); lines.forEach((l, i) => say(l, i === 0)); };
  try {
    if (!player) player = createAudioPlayer(require('../assets/chime.wav'));
    sub = player.addListener('playbackStatusUpdate', (st) => { if (st.didJustFinish) speak(); });
  } catch { /* no sound: the timer or the check below speaks */ }
  const played = chime();
  if (!played) speak();
  else setTimeout(speak, afterMs + 1500);
}
