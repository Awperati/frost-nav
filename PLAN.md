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

## Device test list (owner's phone, tick off)
Install 0.1.1 (or the next build) through Obtainium first. Each item says what you should see.

### Sea (tiles on the Pi)
- [ ] Open the map near the coast (Sydney, Manly to Bondi). The sea is filled right up to the shore, a shade darker than the land. Zoom out to the whole coast: no empty "holes" past the coastline.
- [ ] Pan fast along the coast. Tiles keep appearing, no long blank patches. (If many stay blank: tell me, the rate limit may be too tight.)

### Voice and ducking
- [ ] Start a route with the phone volume up. A prompt is spoken at about 400 m, 150 m and at the turn (driving). Walking: about 80 m, 40 m and at the turn.
- [ ] Short distances sound right: a walker hears "80 metres", not "100 metres".
- [ ] "Voice on" chip on the navigation screen: tap it, it says "Voice off" and nothing is spoken. Close the app, open it again: it is still off. Tap again: spoken prompts return.
- [ ] Play music, then navigate. When a prompt is spoken, does the music get quieter for a moment and come back? If it plays over the music at full volume, or stops: tell me. That triggers the native audio-focus plan above.
- [ ] A prompt that is late is cut off when the turn call comes (you hear the turn call, not a stale "In 400 metres").

### Failure messages (flight mode)
- [ ] Open the app signed in, switch on flight mode, search for a place: no crash, no blank screen. Pick a place or start a loop: one plain line "Cannot reach the server. Check your connection." and a Retry chip. Switch flight mode off, tap Retry: the route appears.
- [ ] Start a route, then flight mode on, then leave the route on purpose: the old route stays on screen, one message, Retry works after flight mode off.
- [ ] Sign-in gone: ask me to revoke your session on the Pi (`cli.ts revoke`). Return to the app: it should send you to the sign-in screen within a minute, before or soon after the map goes blank.
- [ ] Sign out (Menu, Sign out) and sign in again with password and authenticator code: works, map and search come back.

### Real drive
- [ ] Drive a route of 5 km or more. The blue dot stays on the road, the camera follows at 45 degrees, the speed sign shows a limit and turns red when you are over it.
- [ ] Take a wrong turn on purpose: after about 6 seconds off the route it says "Rerouting." once and shows a new route. No repeated "Rerouting." every few seconds. A short detour or a GPS wobble in a tunnel or between buildings does not reroute.
- [ ] Arrive: "You have arrived." once, and the route clears.
- [ ] Walk/run: same checks with mode Walk or Run; a reroute needs about 10 seconds off route.
- [ ] A loop (3 km): it ends back where it started and does not say "arrived" at the start.
