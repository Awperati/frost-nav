// Server addresses. Dev builds talk to the full stack running on this PC (server/docker-compose.yml), release builds to the Pi.
declare const __DEV__: boolean;
// TEST BUILDS ONLY (scripts/build-test-x86.sh): when this variable is set at build time the app talks to the fake backend (tools/fake-backend) and signs in with a fixed test token.
// Release builds never set it, and scripts/check-no-test-backend.mjs fails the release if its values are found in the app.
export const TEST_BACKEND: string | undefined = process.env.EXPO_PUBLIC_FROSTNAV_TEST_BACKEND || undefined;
export const TEST_TOKEN: string | undefined = process.env.EXPO_PUBLIC_FROSTNAV_TEST_TOKEN || undefined;
const base = TEST_BACKEND ?? (__DEV__ ? 'http://10.0.2.2:8799' : 'https://nav.frosttechnology.com.au'); // 10.0.2.2 = the PC, as seen from the Android emulator
const tileset = TEST_BACKEND ? 'australia' : __DEV__ ? 'sydney' : 'australia';
export const config = {
  base,
  valhalla: `${base}/route`,
  search: `${base}/search`,
  addresses: `${base}/addresses`,
  trace: `${base}/trace_attributes`,
  isochrone: `${base}/isochrone`,
  auth: `${base}/auth`,
  tiles: `${base}/tiles/${tileset}/{z}/{x}/{y}`,
  glyphs: undefined as string | undefined, // the style has no text layers yet
};
