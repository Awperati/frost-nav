# Frost Nav: open items

## Status (24 Nov 2026)
- Released: v0.1.0 (Obtainium, arm64). Built locally, unpublished: v0.1.1 (voice fixes, mute button). Publishing needs the owner's OK.
- Pi: auth with rate limits, Caddy with X-Limit-Kind, geocoder (SQLite), sea tiles. `tiles/australia.mbtiles.bak` is kept until the owner OKs deleting it.

## Dependabot
Two "dynamic" Dependabot update runs (45289597069, 45279831452: vitest, vite, esbuild bumps) sat queued for a day. They need a
GitHub-hosted runner, and Actions minutes for private repos are not available (same reason android.yml is manual-only).
Both were cancelled on 24 Nov. They will queue again on the next Dependabot schedule. Options: switch Dependabot version updates off in
repo settings, or accept that they queue. Bumps can be done by hand: `npm outdated`, update, full suite, push.

## Voice ducking (needs a device test first)
Now: `src/voice.ts` sets expo-audio `interruptionMode: 'duckOthers'`. `expo-speech` itself does not request Android audio focus, so
music may keep playing at full volume under the spoken prompt. Test on the owner's phone with music playing.
If music does not lower, the planned fix (small, local, no new service):
1. Local Expo module `modules/frost-audio-focus` (Kotlin, ~30 lines): `AudioManager.requestAudioFocus` with
   `AudioFocusRequest.Builder(AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)`, `AudioAttributes` usage `USAGE_ASSISTANCE_NAVIGATION_GUIDANCE`,
   content type `CONTENT_TYPE_SPEECH`; `abandonAudioFocusRequest` when done.
2. In `say()`: request focus, `Speech.speak(text, { onDone, onStopped, onError })`, abandon focus in each callback (and on `stopSpeech`).
3. Unit-test the focus bookkeeping (a counter so overlapping prompts abandon only after the last one).
Alternative: `react-native-tts` (has `setDucking`), but its React Native 0.88 support is unchecked.

## Other
- No logged-in check from the build side: the owner's phone is the logged-in check.
- Release: `bash scripts/release.sh <version>` builds and signs on the PC; `gh release create v<version> frost-nav.apk -R Awperati/frost-nav`.
