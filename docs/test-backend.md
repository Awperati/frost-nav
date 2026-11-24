# Test backend (testing only)

Lets the emulator get past the login and use the map, routes, loops, search and the speed sign with no real account and no Pi.

## Parts
- `tools/fake-backend/server.ts` runs on this PC (port 8798). It accepts one fixed test token and answers `/route`, `/search`, `/isochrone`, `/trace_attributes` and `/tiles/...` from answers recorded from the real Valhalla and geocoder (`tools/fake-backend/recorded/*.json`, Mackay). Tiles come from `server/au/tiles/australia.mbtiles` (set `FAKE_MBTILES` to use another file); without it the map is blank.
- `scripts/build-test-x86.sh` builds `frost-nav-FAKE-BACKEND-x86_64-TEST-ONLY.apk`. It sets `EXPO_PUBLIC_FROSTNAV_TEST_BACKEND` and `EXPO_PUBLIC_FROSTNAV_TEST_TOKEN`, so the app points at `http://10.0.2.2:8798` and signs in with the test token at start (no login screen). It is debug-signed, so it can never update a real install. Never publish it.
- `scripts/check-no-test-backend.mjs` looks inside an apk. `scripts/release.sh` unsets the flags, builds, and refuses to keep the apk if the token, the address or the flag name is found. The test build script runs the same check the other way round (`--expect`) to prove the flag got in.

## Use
1. `node tools/fake-backend/server.ts`
2. `bash scripts/build-test-x86.sh`, then `adb install -r frost-nav-FAKE-BACKEND-x86_64-TEST-ONLY.apk` on the x86_64 emulator.
3. Put the emulator where the recorded routes start: `adb emu geo fix 149.19 -21.14` (Mackay centre). The recorded routes start at the points printed by `tests/fixtures/*.json` (first shape point); a drive from there to "mater hospital" replays the Mater route.
4. Search words recorded: mater hospital, mackay airport, bunnings, caneland central, harvey norman, mcdonalds, woolworths, mackay base hospital, queens park, harbour beach.

## Record again
With the Pi's Valhalla and geocoder reachable on 18002 and 12322 (read-only calls): `node tools/fake-backend/record.ts`.

## What it is not
It is not a copy of the live service: a route request gets the recorded route nearest its start and end, any walking loop request gets the one recorded loop, and an unknown search word gives no results. It checks nothing about rate limits or real logins.
