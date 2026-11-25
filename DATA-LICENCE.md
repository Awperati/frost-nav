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

## Business places: Overture Maps Places
Shops, clinics, services and other businesses that OpenStreetMap lacks come from Overture Maps Foundation "Places", release 2026-11-18.0, public bucket
`s3://overturemaps-us-west-2/release/2026-11-18.0/theme=places/type=place/`, licence CDLA-Permissive-2.0 (https://cdla.dev/permissive-2-0/,
attribution notes at https://docs.overturemaps.org/attribution/). The data in Overture Places comes from several providers (Meta, Microsoft, Foursquare and others; see the
`sources` field); the Overture licence covers the merged release. Conditions we meet: the credit line names the Overture Maps Foundation and the licence,
and the menu links to the attribution page. Only Australian rows are read (`server/geocoder/tools/overture-extract.py`, about 100-200 MB read, 1.3M rows at confidence 0.25 or more),
and `server/geocoder/src/overture.ts` keeps open places of confidence 0.4 or more with a name, a point and the address text, and skips any place whose name OpenStreetMap already has within 250 m.
Foursquare's own OS Places dataset was not used: it is gated on Hugging Face (needs an account and agreeing to terms), which is the owner's call.
