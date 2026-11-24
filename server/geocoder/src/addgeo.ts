// Adds the spatial index to an existing geocode.db in place (same result as a fresh build). Usage: node src/addgeo.ts <geocode.db>
import { addGeoIndex, openDb } from './core.ts';
const p = process.argv[2];
if (!p) { console.error('usage: addgeo.ts <geocode.db>'); process.exit(1); }
const db = openDb(p);
db.exec('PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA temp_store=FILE;');
const t = Date.now();
addGeoIndex(db);
db.exec('VACUUM');
console.log(`geo index added in ${Math.round((Date.now() - t) / 1000)}s`);
