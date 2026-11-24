# Frost Nav on the Pi: plan, deploy, rollback

Status: DEPLOYED on the Pi (Nov 2026). Public name nav.frosttechnology.com.au via the Debian Server tunnel to 127.0.0.1:8799.

## What runs
Five containers in one compose project `frost-nav`, files under `/mnt/TOURO_S/frost-nav`. Only the auth database lives on the SD card (`/home/henwy/frost-nav-auth`, mode 700). The Pi kernel has no memory cgroup, so the limits below are not enforced.

| Container | Job | Memory limit | Reachable from |
|---|---|---|---|
| caddy | single entry, checks login | 64 MB | `127.0.0.1:8799` only |
| auth | login: password + TOTP, 30-day tokens | 128 MB | Docker network only |
| valhalla | routing (serves tiles built on the PC) | 1200 MB | Docker network only |
| martin | map tiles from one MBTiles file | 256 MB | Docker network only |
| geocoder | address and place search, own SQLite FTS5 file `/mnt/TOURO_S/frost-nav/geocoder/geocode.db` (1.1 GB, built on the PC from the OSM data by `server/geocoder/src/build.ts`; replaces Photon) | 256 MB | Docker network only |

Public path: Cloudflare hostname `nav.frosttechnology.com.au` -> tunnel "Debian Server" -> `http://localhost:8799` (Top Dog adds it in the dashboard).
`/auth/*` is open by design (it needs password + code). `/route` and `/tiles/*` need `Authorization: Bearer <token>`.

## Why a small custom auth service, not Authelia
Authelia is built for browser cookies and its login steps (first factor, then second factor, then a session cookie) are not a documented API for native apps, and it has no long-lived revocable per-device token.
The custom service is about 150 lines on proven parts: argon2id (`@node-rs/argon2`), RFC 6238 TOTP (`otpauth`), SQLite (`node:sqlite`). It has lockout, a replay guard and hashed revocable tokens. 22 tests cover wrong password, wrong code, replay, expiry, lockout.

## Layout on the Pi
```
/mnt/TOURO_S/frost-nav/
  app/        docker-compose.yml, Caddyfile, auth/ (Dockerfile + src), .env
  valhalla/   valhalla.json, valhalla_tiles.tar   (built on the PC)
  tiles/      australia.mbtiles                    (built on the PC)
  auth/       auth.db   (owner's password hash + TOTP seed; mode 700, owner uid)
```
`.env` on the Pi holds only paths, no secrets.

## Deploy (after go)
1. On the PC: finish `server/build-australia.sh` (writes `server/au/`). Report sizes.
2. Copy: `rsync -a server/{docker-compose.yml,Caddyfile,auth} henwy@pihost:/mnt/TOURO_S/frost-nav/app/` (without `node_modules`), then `server/au/valhalla/{valhalla.json,valhalla_tiles.tar}` and `server/au/tiles/australia.mbtiles`.
3. On the Pi:
   ```
   cd /mnt/TOURO_S/frost-nav/app
   printf 'PORT=8799\nVALHALLA_DIR=/mnt/TOURO_S/frost-nav/valhalla\nTILES_DIR=/mnt/TOURO_S/frost-nav/tiles\nTILES_FILE=australia.mbtiles\nAUTH_DIR=/mnt/TOURO_S/frost-nav/auth\n' > .env
   mkdir -p ../auth && chmod 700 ../auth && sudo chown 1000:1000 ../auth
   docker compose up -d --build
   ```
4. Enrol the owner (he does this himself; nobody else sees the password or the QR):
   ```
   ssh -t henwy@pihost 'cd /mnt/TOURO_S/frost-nav/app && docker compose exec auth node src/cli.ts enroll --show-secret'
   ```
   He types a username and password (hidden), scans the QR with his authenticator app, types one code. The TOTP seed goes only into `auth/auth.db`.
5. Test from the Pi with curl (no key = 401, then log in with his own details).

## Day-to-day
- Sign out every phone: `docker compose exec auth node src/cli.ts revoke <user>`
- List logins: `docker compose exec auth node src/cli.ts sessions <user>`
- Lost phone or authenticator: run `enroll` again with the same username. It replaces the password and TOTP seed and signs everything out.

## Rollback (one command)
Stops and removes the four containers and leaves all data in place:
```
cd /mnt/TOURO_S/frost-nav/app && docker compose down
```
Remove everything including data and images (only if he wants it gone):
```
cd /mnt/TOURO_S/frost-nav/app && docker compose down --rmi all && cd / && sudo rm -rf /mnt/TOURO_S/frost-nav
```
Also remove the hostname `nav.frosttechnology.com.au` from the tunnel in the Cloudflare dashboard.

## Checks before "ready for hostname"
- `curl -s -o /dev/null -w '%{http_code}\n' -X POST localhost:8799/route -d '{}'` gives 401.
- `curl -s -o /dev/null -w '%{http_code}\n' localhost:8799/tiles/australia/0/0/0` gives 401.
- `docker stats --no-stream` shows Valhalla under 1200 MB and the Pi has at least 800 MB free.
- Port 8795 and 8799/8800 free before `up` (`ss -ltn | grep -E ':879[59]|:8800'`).

## Known limits
- No rate limit on `/route` itself: Caddy's rate limiter is a plugin. Every `/route` call needs a valid token, and logins are rate limited and locked out (5 per username, 20 per IP, 15 min).
- Tokens are not tied to a device or IP.
- The TOTP seed is stored unencrypted in a mode-700 directory on the Pi. Anyone with root on the Pi can read it.
