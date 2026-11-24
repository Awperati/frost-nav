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

## Addresses: G-NAF (Geoscape Australia)
Street addresses that OpenStreetMap lacks come from the open Geocoded National Address File (G-NAF), November 2026 release, downloaded from
https://data.gov.au/data/dataset/geocoded-national-address-file-g-naf and used under the Open G-NAF End User Licence Agreement (based on CC BY 4.0;
copy kept at `server/geocoder/data/gnaf/20160226-eula-open-g-naf.pdf`, not in git). Conditions we meet: the creator and licence are named in the app
credit line and the menu links to the licence page; the credit says the data was modified (merged with OpenStreetMap, one entry per street number);
no extra restrictions are placed on users; no endorsement by Geoscape is claimed. Use restriction: the data is not used to generate or compile
addresses for sending mail; it only places a pin on a map. Built by `server/geocoder/src/gnaf.ts`.
