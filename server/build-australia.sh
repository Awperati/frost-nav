#!/bin/bash
# Builds Australia vector tiles then Valhalla routing tiles, in Docker, on the PC. Logs times to au/build-times.txt.
cd "$(dirname "$0")"
# Tile config and Lua live in tilemaker/. The sea comes from au/water/ (water-polygons-split-4326.zip from osmdata.openstreetmap.de, see ../DATA-LICENCE.md).
mkdir -p au/water/coastline && [ -f au/water/coastline/water_polygons.shp ] || unzip -oj au/water/water-polygons-split-4326.zip '*/water_polygons.*' -d au/water/coastline
cp tilemaker/config.json tilemaker/process.lua au/tiles/
export MSYS_NO_PATHCONV=1
t0=$(date +%s)
docker run --rm -w /data -v "$(pwd -W)/au/tiles:/data" -v "$(pwd -W)/au/water/coastline:/data/coastline:ro" -v "$(pwd -W)/data/australia.osm.pbf:/data/australia.osm.pbf:ro" ghcr.io/systemed/tilemaker:master --input /data/australia.osm.pbf --output /data/australia.mbtiles --config /data/config.json --process /data/process.lua --store /data/store --bbox 112,-45,155,-9 > au/tilemaker.log 2>&1
t1=$(date +%s); echo "tilemaker $((t1-t0))s" > au/build-times.txt
[ "$1" = tiles ] && exit 0   # `build-australia.sh tiles` rebuilds only the map tiles
docker run --rm --name frost-valhalla-au-build -v "$(pwd -W)/au/valhalla:/custom_files" -e use_tiles_ignore_pbf=False -e build_elevation=False -e build_admins=True -e build_time_zones=False -e serve_tiles=False -e server_threads=4 ghcr.io/gis-ops/docker-valhalla/valhalla:latest > au/valhalla.log 2>&1
t2=$(date +%s); echo "valhalla $((t2-t1))s" >> au/build-times.txt
