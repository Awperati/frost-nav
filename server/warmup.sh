#!/bin/sh
# Valhalla warm-up sidecar. Watches the route server and, each time it comes up (first start or a restart), sends a dozen greater-Sydney
# routes so their road tiles are in the page cache before the first real request. Runs beside Valhalla, so routing never waits for it.
# No timer: it only reacts to "Valhalla was down, now it answers". Uses busybox wget (alpine). Log lines go to `docker compose logs warmup`.
V=http://valhalla:8002
up=0
route() { # name lat1 lon1 lat2 lon2 [costing]
  s=$(date +%s%N 2>/dev/null || echo 0)
  if wget -q -T 60 -O /dev/null --header='Content-Type: application/json' \
    --post-data="{\"locations\":[{\"lat\":$2,\"lon\":$3},{\"lat\":$4,\"lon\":$5}],\"costing\":\"${6:-auto}\"}" "$V/route"; then r=ok; else r=failed; fi
  e=$(date +%s%N 2>/dev/null || echo 0)
  echo "warmup $1: $(( (e - s) / 1000000 )) ms $r"
}
warm() {
  t0=$(date +%s)
  route "CBD to Parramatta"     -33.8688 151.2093 -33.8150 151.0011
  route "CBD to Bondi"          -33.8688 151.2093 -33.8915 151.2767
  route "CBD to Manly"          -33.8688 151.2093 -33.7971 151.2878
  route "CBD to Penrith"        -33.8688 151.2093 -33.7510 150.6942
  route "CBD to Cronulla"       -33.8688 151.2093 -34.0540 151.1520
  route "CBD to Liverpool"      -33.8688 151.2093 -33.9200 150.9240
  route "CBD to Hornsby"        -33.8688 151.2093 -33.7030 151.0990
  route "CBD to Airport"        -33.8688 151.2093 -33.9399 151.1753
  route "Parramatta to Penrith" -33.8150 151.0011 -33.7510 150.6942
  route "Chatswood to Bondi Jn" -33.7969 151.1830 -33.8915 151.2500
  route "Campbelltown to CBD"   -34.0650 150.8140 -33.8688 151.2093
  route "Walk CBD to Bondi"     -33.8688 151.2093 -33.8915 151.2767 pedestrian
  echo "warmup done in $(( $(date +%s) - t0 )) s"
}
echo "warmup watcher started"
while true; do
  if wget -q -T 2 -O /dev/null "$V/status"; then
    if [ "$up" = 0 ]; then up=1; echo "valhalla is up, warming"; warm; fi
  else
    [ "$up" = 1 ] && echo "valhalla went away"
    up=0
  fi
  sleep 1
done
