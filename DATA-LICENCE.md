# Data and licences

Frost Nav ships no map data in this repository. The server builds its own files from open data.

| Data | Source | Licence | Used for |
|---|---|---|---|
| Roads, places, buildings, addresses | OpenStreetMap contributors, Geofabrik Australia extract | ODbL 1.0 | map tiles, routing, search |
| Sea (water polygons) | osmdata.openstreetmap.de `water-polygons-split-4326.zip`, derived from OpenStreetMap coastlines | ODbL 1.0 | the sea in the map tiles |
| Vector tile schema | OpenMapTiles schema, built with tilemaker (config and Lua script in `server/tilemaker/`) | BSD-3 (tilemaker), CC-BY 4.0 (OpenMapTiles schema) | tile layout |

The app shows "Maps (c) OpenStreetMap contributors" as the required credit. ODbL needs that credit and share-alike for any
database derived from the data (the finished `.mbtiles`, routing tiles and `geocode.db` stay private on the owner's Pi).
Licence text: https://opendatacommons.org/licenses/odbl/1-0/
