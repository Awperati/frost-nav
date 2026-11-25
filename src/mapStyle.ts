// Dark navy map style in the Frost suite colours. Expects OpenMapTiles-schema vector tiles (OpenStreetMap data).
import { c } from './theme';

export const OSM_CREDIT = '© OpenStreetMap contributors';
/** Address data: Open G-NAF EULA asks for the creator, the licence, and a note that it was modified (merged with OpenStreetMap). */
export const GNAF_CREDIT = 'Addresses: G-NAF © Geoscape Australia, Open G-NAF EULA, modified';
export const GNAF_LICENCE_URL = 'https://data.gov.au/data/dataset/geocoded-national-address-file-g-naf';
/** Business places (shops, clinics, services): Overture Maps Places, CDLA-Permissive-2.0 (asks for the creator and the licence). */
export const OVERTURE_CREDIT = 'Places © Overture Maps Foundation, CDLA-Permissive-2.0';
export const OVERTURE_LICENCE_URL = 'https://docs.overturemaps.org/attribution/';

export function navyStyle(tileUrl: string, glyphsUrl?: string) {
  const road = (id: string, classes: string[], color: string, width: number | unknown[]) => ({
    id, type: 'line', source: 'osm', 'source-layer': 'transportation',
    filter: ['in', ['get', 'class'], ['literal', classes]],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': color, 'line-width': width },
  });
  return {
    version: 8,
    ...(glyphsUrl ? { glyphs: glyphsUrl } : {}),
    sources: { osm: { type: 'vector', tiles: [tileUrl], maxzoom: 14, attribution: OSM_CREDIT } },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': c.navy } },
      { id: 'landuse', type: 'fill', source: 'osm', 'source-layer': 'landuse', paint: { 'fill-color': c.navyTop } },
      { id: 'park', type: 'fill', source: 'osm', 'source-layer': 'park', paint: { 'fill-color': '#0f2c3a' } },
      { id: 'water', type: 'fill', source: 'osm', 'source-layer': 'water', paint: { 'fill-color': '#06121c' } },
      road('minor', ['minor', 'service', 'path', 'track'], c.panel, ['interpolate', ['linear'], ['zoom'], 12, 0.5, 18, 5]),
      road('major', ['secondary', 'tertiary'], '#26506f', ['interpolate', ['linear'], ['zoom'], 10, 0.8, 18, 9]),
      road('trunk', ['motorway', 'trunk', 'primary'], '#4a7898', ['interpolate', ['linear'], ['zoom'], 8, 0.8, 18, 12]),
      {
        id: 'buildings', type: 'fill-extrusion', source: 'osm', 'source-layer': 'building', minzoom: 14,
        paint: { 'fill-extrusion-color': c.panel, 'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 6], 'fill-extrusion-opacity': 0.85 },
      },
    ],
  };
}

/** The route line colour and camera defaults used by the live view. */
// Only the route uses the bright ice blue. Roads stay in muted steel blues so the route is never lost against a motorway.
export const ROUTE_COLOR = '#c4ecff';
export const ROUTE_GLOW = c.iceDeep;
export const ROAD_COLORS = ['#26506f', '#4a7898', c.panel] as const;
export const FOLLOW = { pitch: 45, zoom: { drive: 16.5, walk: 18, run: 17.5 } } as const;
