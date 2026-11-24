// Fails when an app file holds the test backend's address, its fixed token or its build flag: a release must never talk to the fake backend or sign in with a test token.
//   node scripts/check-no-test-backend.mjs <app.apk>            release: exits 1 if any marker is found
//   node scripts/check-no-test-backend.mjs <app.apk> --expect   test build: exits 1 if the markers are NOT there (proves the flag reached the app)
import { spawnSync } from 'node:child_process';

/** Strings that only a test build contains. */
export const MARKERS = ['frostnav-test-token', '10.0.2.2:8798', 'EXPO_PUBLIC_FROSTNAV_TEST', 'tools/fake-backend'];

/** Which markers appear in these bytes. */
export function findMarkers(bytes) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  return MARKERS.filter((m) => buf.includes(m) || buf.includes(Buffer.from(m, 'utf16le')));
}

/** Every file inside an apk, one after the other (Hermes keeps string literals readable in the bundle). */
function apkBytes(apk) {
  const r = spawnSync('unzip', ['-p', apk], { maxBuffer: 1024 * 1024 * 1024 });
  if (r.error || r.status !== 0) throw new Error(`cannot read ${apk}: ${r.error?.message ?? 'unzip failed'}`);
  return r.stdout;
}

if (import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('check-no-test-backend.mjs')) {
  const [apk, flag] = process.argv.slice(2);
  if (!apk) { console.error('usage: check-no-test-backend.mjs <app.apk> [--expect]'); process.exit(2); }
  const found = findMarkers(apkBytes(apk));
  if (flag === '--expect') {
    if (!found.includes('frostnav-test-token') || !found.includes('10.0.2.2:8798')) { console.error(`TEST BUILD CHECK FAILED: the test backend address and token are not in ${apk} (found: ${found.join(', ') || 'nothing'})`); process.exit(1); }
    console.log(`ok: ${apk} is a test build (markers: ${found.join(', ')})`);
  } else if (found.length) {
    console.error(`RELEASE CHECK FAILED: ${apk} contains the test backend: ${found.join(', ')}. Build without EXPO_PUBLIC_FROSTNAV_TEST_* set (and without a .env that sets them).`); process.exit(1);
  } else console.log(`ok: no test backend in ${apk}`);
}
