# Business places from Overture Maps (built 25 Nov 2026, search files on the Pi since 27 Nov)

Source: Overture Maps Places release 2026-11-18.0 (CDLA-Permissive-2.0), Australian rows only (1,298,667 rows read at confidence 0.25 or more, about 100-200 MB pulled from the public S3 bucket with DuckDB).
Foursquare OS Places was not used: it is gated on Hugging Face (account and terms), the owner's call. Healthdirect skipped as told.

Kept: open, named, confidence 0.4 or more, not a suburb/park/beach. 1,045,094 added; 130,521 dropped; 123,052 skipped (same name within 250 m of an OpenStreetMap or earlier Overture place).
Files (server/geocoder/data, not in git): geocode-places.db 2,836,594,688 bytes (was geocode-cells.db 2,564,251,648: +272 MB), geocode-places-cat.db 33.8 MB (was 13.4 MB), vocab-places.txt 1.3 MB.
Rebuild: python server/geocoder/tools/overture-extract.py out.jsonl ; node --max-old-space-size=6144 server/geocoder/src/overture.ts geocode-cells.db out.jsonl geocode-places.db 0.4 ; node src/addcat.ts ... ; node src/vocab.ts ... (about 5 minutes).

| 12 km box | named places without a number, before -> after | all named places (shops, clinics...), before -> after | dentists | doctors | psychology/psychiatry | cafes | pharmacies |
|---|---|---|---|---|---|---|---|
| Mackay | 577 -> 1,299 | 667 -> 4,793 | 0 -> 38 | 5 -> 40 | 1 -> 14 | 12 -> 81 | 10 -> 38 |
| Brisbane | 6,824 -> 12,760 | 13,374 -> 63,264 | 164 -> 654 | 143 -> 548 | 18 -> 263 | 822 -> 2,230 | 128 -> 416 |
| Townsville | 1,212 -> 2,342 | 1,460 -> 8,632 | 3 -> 38 | 12 -> 60 | 0 -> 37 | 57 -> 234 | 14 -> 60 |
| Rockhampton | 794 -> 1,293 | 1,019 -> 4,227 | 3 -> 23 | 1 -> 25 | 1 -> 11 | 36 -> 99 | 12 -> 18 |

"Mackay Psychiatry Group" (142 Nebo Road, Mackay, Overture confidence 0.51) is found first from Mackay: 2.9 km. "Stanganelli Psychiatry" (confidence 0.27) is not kept.
Search from Mackay: dentist -> Mackay Sedation Dental 0.2 km, Paul Lange Dental ...; arch dental -> Arch Dental, 137 Shakespeare Street; psychiatrist/psychologist are category words now; hospital -> real hospitals (Overture files aged care and surgeries as "hospital", so only places called a hospital get that kind).
Search time on this PC 1-60 ms. The Pi is slower; test there before the owner relies on it.

## On the Pi (27 Nov 2026, owner approved the file copy)
Copied geocode.db (2,826,051,584 bytes; 1,011,804 places added after the near-duplicate merge, 156,342 skipped), geocode-cat.db (30.8 MB) and vocab.txt to /mnt/TOURO_S/frost-nav/geocoder (2.8 TB free), sha256 checked, geocoder restarted. The counts in the table above are from the first build, before the duplicate merge.
Rollback: the previous three files are there as *.bak-2026-11-27; move them back and `docker restart frost-nav-geocoder-1`.
Code: the geocoder container on the Pi was rebuilt from c96152b the same day (owner approved), so "psychiatrist", "psychologist", "dentis" and "pharmacey" work there. The Pi differed only in src/categories.ts. Code rollback: image tag frost-nav-geocoder:rollback-2026-11-27 and app/geocoder.bak-2026-11-27.
From inside the container, from Mackay: first searches after the restart 30-970 ms (the files had just been written, so not a cold-disk test), warm 3-110 ms.

## Cold-cache test on the Pi (27 Nov 2026)
Method (no root, no reboot, nothing restarted): `python3` on the Pi opens geocode.db, geocode-cat.db and vocab.txt read-only and calls `os.posix_fadvise(fd, 0, 0, os.POSIX_FADV_DONTNEED)`, which drops only those files from the Linux page cache (buff/cache fell from 2225 to 1360 MB), then the searches run inside the geocoder container. The geocoder's own small SQLite cache stays, so this is slightly kinder than a reboot.
Two runs, first search of each, from Mackay: most 18-430 ms; "49 bridge road" 926-937 ms; "psychologist" 815-826 ms. 0 restarts, no out-of-memory.

## Ranking changes (e32d5b7), on the Pi since 27 Nov (geocoder rebuilt from cbdd9e5, owner approved)
src/core.ts and src/categories.ts: a town above its own station ("ballarat"); a place filed twice listed once ("Blooms The Chemist"); psychiatry places first for "psychiatrist"; numbered searches look near you first again (a lost backslash had switched that off, so "49 bridge road" scanned the whole country).

After the rebuild, same cold method: "49 bridge road" 305 ms (was about 930), warm 16 ms; others 34-660 ms cold, 3-25 ms warm. Rollback image: frost-nav-geocoder:rollback-2026-11-27b (old source: app/geocoder.bak-2026-11-27b).
