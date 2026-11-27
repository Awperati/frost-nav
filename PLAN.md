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

## Cold-route speed on the Pi (plan only, nothing changed on the Pi)
Measured earlier on the Pi: first (cold) routes 2.2, 4.7 and 6.3 s; repeat (warm) routes 0.04 to 2.6 s.

### What makes a route cold
- Valhalla reads its road graph from one 1.42 GB file, `valhalla_tiles.tar`, on `/mnt/TOURO_S` (a spinning HDD formatted exFAT).
  The file is memory-mapped, so "cold" means the pages for the roads around the route are not in the Linux page cache yet and each
  one is a random read from the HDD (about 10 ms a seek, and the disk is shared with other services).
- A route across town touches a few hundred tile pages; a first request after idle, a restart, or after the kernel dropped the cache
  (4 GB Pi, about 2.4 GB available, about 900 MB of swap in use) pays that cost. Warm routes only compute.
- Not the CPU: the warm times are 0.04 to 2.6 s for the same routes.
- Not measured yet (read-only checks I can run once the owner OKs touching the Pi): `iostat -x 1` during a cold route (HDD busy and await),
  `grep -E 'Cached|SwapCached' /proc/meminfo` before and after, and the same route run twice.

### Options (cheapest first). RAM cost is page cache, which the kernel gives back under pressure, unless stated.
| # | Option | What it does | RAM cost on the Pi | Risk |
|---|---|---|---|---|
| 1 | Warm-up requests after the container starts | A small script sends 5 to 10 routes (Sydney CBD to suburbs, a long NSW route) to Valhalla through its own port, so the hot tiles are in cache before the owner's first request. No login needed (it talks to Valhalla inside the Docker network). | About 50 to 150 MB of cache, not pinned | None. Does nothing if Valhalla restarts later unless it runs on every start. |
| 2 | Keep-warm: repeat option 1 every 20 to 30 minutes (cron or a loop in a sidecar) | Stops the kernel from evicting the Sydney tiles while the Pi is busy with media. | Same, plus 1 tiny process | Wakes the HDD, so it never spins down. The HDD is already busy with other services. |
| 3 | Read the whole tar once at start (`cat valhalla_tiles.tar > /dev/null`) | Fills the cache with all of Australia. | Up to 1.4 GB of cache, evicted first under pressure, and it pushes media cache out | Slow first minute (HDD sequential, roughly 15 to 30 s), evicts other services' cache. Not recommended on 4 GB. |
| 4 | Pin the hot region in RAM (`vmtouch -l` on a regional extract) | Guaranteed warm. | Locked RAM, 300 MB or more, not given back | Risks swapping the media services. Only if the first two options are not enough. |
| 5 | Smaller graph: build NSW (or Sydney plus a corridor) only, about 300 MB | The whole graph fits in cache. | 300 MB of cache | A rebuild on the PC (about 15 to 60 min), a copy to the Pi, and routes outside NSW stop working. |
| 6 | Put the tar on faster storage (SD card or a USB SSD) | Seeks drop from about 10 ms to under 1 ms. | None | SD card is 90 % full with 5.6 GB free (needs 1.4 GB, plus wear); an SSD is new hardware. |

### Recommendation
Do 1 first (a warm-up script that runs after Valhalla starts, about 10 requests, a few seconds), measure cold versus warm again, and add 2
only if the first route after an idle hour is still slow. Skip 3 and 4. Option 5 is the fallback if the owner mostly drives in NSW.
Any of this changes the Pi, so each step needs the owner's OK, and each is reversible (remove the script, `docker compose up -d`).

### Measurements (24 Nov 2026, read-only on the Pi, nothing changed or installed)
One route far from the Sydney tiles (Perth CBD to Fremantle, `auto`), sent to Valhalla inside the Docker network, then the same route again.
Times include about 105 ms of `docker exec` overhead.

| | Cold (first) | Warm (second) |
|---|---|---|
| Time | 2,595 ms | 231 ms |
| Disk read during the request (`/proc/diskstats`, sda) | 1,879 reads, 128,288 sectors = about 63 MB | about 0 |
| Disk busy time (`ms_io`) | +2,336 ms (the whole request) | about 0 |
| vmstat `wa` (CPU waiting on disk) | 21 %, 24 %, 12 % in the three busy seconds (idle otherwise 0 to 3 %) | 0 to 3 % |
| vmstat `bi` (blocks in) | 21,696 to 32,756 KB/s | about 0 |

Memory before and after: MemAvailable 2.42 GB then 2.40 GB, Cached 2.07 GB (no growth worth noting), swap used about 860 MB then 850 MB
(the 13 MB of swap-in during the cold route is vmstat noise from other services).

Reading: a cold route is disk-bound. The HDD was busy for essentially the whole 2.6 s and read about 63 MB for a 20 km route; a warm route
is CPU only (0.1 s). That supports option 1 (warm-up requests): the cost of warming a region is tens of MB of cache, not the 1.4 GB.
It does not support options 3 or 4. Each cold route in a new area costs about 2.5 s again, so a warm-up only helps for the areas it covers
(Sydney and the owner's usual drives).

## Arrow, glide and GPS rate (battery note)
Changed on the owner's request after a real drive (0.1.3):
- The "me" dot is now a heading arrow (ice fill, navy outline), drawn above the route line, labels and buildings (route and arrow layers are
  always mounted in that order, so the arrow can no longer end up underneath after a new route).
- GPS updates were every 2 m or 1 s, now every 1 m or 0.5 s (`GPS_UPDATES` in `src/core/puck.ts`, tested as exactly half of `GPS_OLD`).
- The arrow glides between fixes (about 20 redraws a second of the arrow only, not of the whole screen).
- The route line is trimmed as you travel: only the part ahead of your snapped position is drawn. A reroute starts with the whole new line.

Battery cost (an estimate, not measured: I have no phone to measure on). While navigating the screen is on and dominates the drain. The GPS chip
runs continuously either way; asking for 2 fixes a second instead of 1 costs a little extra CPU wake-up and radio work, I would expect a few
percent more per hour of navigation, and the arrow glide adds a small amount of CPU for 20 redraws a second of one map source.
Measure it on the phone: note the battery % and `adb shell dumpsys batterystats` (or Settings, Battery usage) after a one hour drive on 0.1.2
and on 0.1.3. If it is too much, the cheap fixes are: keep 1 s / 2 m again when speed is under 1 m/s, or glide at 10 redraws a second.

## Emulator checks (24 Nov 2026)
Release APKs are arm64-only, so they crash on the x86_64 frostnav AVD ("couldn't find DSO to load: libreactnative.so"; 0.1.2 does the same). Install, icon and
signature checks work there; the app itself does not. Later job: add x86_64 to debug builds only (`-PreactNativeArchitectures=arm64-v8a,x86_64` in a debug script),
so the arrow, mock-GPS drive, arrival and flight-mode checks can run on the emulator. Until then the owner's phone covers them (device test list above).

## Search near you (geocoder)
With a position, the 200 most important text matches are read as before, then matches inside 10 km and 100 km of you are added (stops once 40 are found), and the same ranking runs (exact name first, good matches nearest first). Skipped when fewer than 200 matches exist, since nothing was cut off. It is a plain lat/lon filter on the places table, so geocode.db is unchanged. An R*Tree was built first (+350 MB) and was slower: its IN-subquery was rebuilt on every search (Pi warm worst 2.4 s against 0.1-0.4 s before).

### Order of results with a position (rules, 24 Nov 2026)
1. Matches that read as well as the best one (exact address, exact name) come first, nearest first. Weaker matches follow, also nearest first.
2. Exception, only when a house number was typed: if every exact address is more than 50 km away, the street itself near you (the road, not shops on it) comes first, one row per town. "49 Bridge Road" from Mackay: the data has the road in South Mackay but no number 49 there (OSM has 221 numbered addresses around Mackay), so Bridge Road, South Mackay is first, then the 49s in other states by distance.
3. A town word in the query that matches nothing as a whole puts that town first, and the rest of the words are ranked nearest to it.

## Address database with G-NAF (24 Nov 2026)
`geocode.db` = OpenStreetMap rows + open G-NAF (Nov 2026) street numbers, built on the PC by `server/geocoder/src/gnaf.ts` (about 9 min; needs the G-NAF zip from data.gov.au unzipped, see DATA-LICENCE.md). 2.56 GB, 13.8M rows, 11.7M with a house number. Every row also carries two grid-cell words (`gca…` 0.1 degree, `gcb…` 1 degree), so "matches near you" is an index lookup (user_version 2). On the Pi (cold, first search) the slowest test search is about 1 s over HTTP; the first attempt without cells took up to 14.7 s and was not deployed. Rollback: `geocode.db.bak` (old OSM-only file, no cells; the code still handles it).

## Business places from Overture Maps (25 Nov 2026; search files on the Pi 27 Nov, geocoder code there not yet rebuilt)
`server/geocoder/src/overture.ts` merges Overture Maps Places (Australia, confidence 0.4 or more, open, named) into geocode.db the same way gnaf.ts did for addresses: it keeps every old row, skips an Overture place when OpenStreetMap already has the same name within 250 m, and gives each place an OpenStreetMap-style kind so the category words find it (dentist, doctor, psychiatrist, hospital, pharmacy ...). Importance sits between G-NAF and OpenStreetMap, so exact names and OpenStreetMap places still rank first; near you, nearest first as before. Numbers and the rebuild steps: `docs/overture-places-2026-11-25.md`. Licence: DATA-LICENCE.md.
