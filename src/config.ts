// Server addresses. Dev builds talk to the full stack running on this PC (server/docker-compose.yml), release builds to the Pi.
declare const __DEV__: boolean;
const base = __DEV__ ? 'http://10.0.2.2:8799' : 'https://nav.frosttechnology.com.au'; // 10.0.2.2 = the PC, as seen from the Android emulator
const tileset = __DEV__ ? 'sydney' : 'australia';
export const config = {
  base,
  valhalla: `${base}/route`,
  search: `${base}/search`,
  trace: `${base}/trace_attributes`,
  isochrone: `${base}/isochrone`,
  auth: `${base}/auth`,
  tiles: `${base}/tiles/${tileset}/{z}/{x}/{y}`,
  glyphs: undefined as string | undefined, // the style has no text layers yet
};
