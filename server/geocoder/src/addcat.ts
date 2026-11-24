// Writes the small category file next to geocode.db. Usage: node src/addcat.ts <geocode.db> <geocode-cat.db>
import { rmSync } from 'node:fs';
import { buildCategoryTable } from './categories.ts';
import { openDb } from './core.ts';
const [src, out] = process.argv.slice(2);
if (!src || !out) { console.error('usage: addcat.ts <geocode.db> <geocode-cat.db>'); process.exit(1); }
rmSync(out, { force: true });
const target = openDb(out);
buildCategoryTable(openDb(src, true), target);
console.log('rows', (target.prepare('SELECT count(*) c FROM cat').get() as any).c);
