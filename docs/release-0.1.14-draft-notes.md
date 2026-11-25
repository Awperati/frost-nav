What's new in 0.1.14 (DRAFT, not released)

- Free run: pick Run, then slide the distance (0.5 to 21 km, or tap 2, 5 or 10 km) and tap Start run. No destination needed.
- The distance you pick is the whole run. At half of it a short chime plays and a voice says "Halfway. Time to turn around." At the full distance you hear the chime again and "You have reached your goal. Well done."
- While you run you see time, distance, pace now, average pace and calories. Calories are an estimate and always say "about". Add your weight once under Menu > My weight for calories. It stays on your phone.
- Your route is drawn on the map and keeps being tracked with the screen off. GPS jumps are ignored.
- When you finish you get a summary card. Every run is saved on your phone only, nothing is sent anywhere.
- My runs: your newest 30 runs keep their route. Older runs keep their numbers (date, distance, time, pace, calories) and still count in your Lifetime totals, longest run and fastest pace for each goal distance. Delete removes a run's route but not its numbers.
- If the app is closed or killed in the middle of a run, you are asked to carry on, save what you ran, or drop it.
  The time the app was closed is not counted, and neither is the distance you travelled while it was closed. A run you did not answer about is saved when you start the next one, not lost.
- The chime now also plays with the screen off.
- The route is kept in pieces: after a GPS jump or a pause of more than 15 minutes the line starts again instead of being drawn straight across the gap.
- Screen reader: the slider can be stepped up and down, and the numbers are read as words.

This is a new app file (it adds file storage and a sound). Obtainium installs it over 0.1.13 as usual. Arm64 phones only. Same signing key as 0.1.13.

(Version bump: scripts/release.sh 0.1.14 sets the version and versionCode 114 in app.json when it builds. Nothing was bumped by hand.)

Search: while you type, the line under the box now says "Searching…", and when nothing matches it says "No places found for …" with a hint instead of showing nothing. The search waits 300 ms after your last key, drops the older request when you type more, and Enter searches at once. (Business names that are not in our map data, such as "Mackay Psychiatry Group", are still not found. Try the street or suburb.)

Business places (needs the new search files on the Pi; the phone side is only the credit): the map credit line and the menu ("Business data licence") now name Overture Maps Foundation, CDLA-Permissive-2.0. Once the owner has the new search files put on the Pi, search finds about a million more shops, clinics and services, for example dentists in Mackay and Mackay Psychiatry Group.
