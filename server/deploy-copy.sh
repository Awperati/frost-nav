#!/bin/bash
# Copies the Frost Nav server stack and data to the Pi over Tailscale SSH (tar over ssh, resumable per part). Logs to deploy-copy.log.
cd "$(dirname "$0")"
SSH="ssh -o BatchMode=yes henwy@pihost"
D=/mnt/TOURO_S/frost-nav
log(){ echo "$(date +%H:%M:%S) $*" >> deploy-copy.log; }
: > deploy-copy.log
log "start app"
tar -cf - docker-compose.yml Caddyfile photon.Dockerfile env.example auth/Dockerfile auth/package.json auth/package-lock.json auth/src | $SSH "tar -xf - -C $D/app" && log "app ok" || { log "app FAILED"; exit 1; }
log "start valhalla"
tar -cf - -C au/valhalla valhalla.json valhalla_tiles.tar | $SSH "tar -xf - -C $D/valhalla" && log "valhalla ok" || { log "valhalla FAILED"; exit 1; }
log "start tiles"
tar -cf - -C au/tiles australia.mbtiles | $SSH "tar -xf - -C $D/tiles" && log "tiles ok" || { log "tiles FAILED"; exit 1; }
log "start photon"
tar -cf - -C photon/data . | $SSH "tar -xf - -C $D/photon" && log "photon ok" || { log "photon FAILED"; exit 1; }
log "ALL DONE"
