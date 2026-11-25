// The chime for the turnaround point and the finish: our own two notes (assets/chime.wav, made by tools/gen-chime.cjs). Best effort: no sound is never an error.
import { createAudioPlayer, type AudioPlayer } from 'expo-audio';
import { say } from './voice';

let player: AudioPlayer | null = null;
export function chime() {
  try {
    if (!player) player = createAudioPlayer(require('../assets/chime.wav'));
    player.seekTo(0); player.play();
  } catch { /* the voice line still comes */ }
}
/** The chime, then the spoken line a moment later so they do not talk over each other. */
export function chimeAndSay(text: string | string[], afterMs = 1000) {
  const lines = Array.isArray(text) ? text : [text];
  chime();
  setTimeout(() => lines.forEach((l, i) => say(l, i === 0)), afterMs); // the first line cuts in, the next ones wait their turn
}
