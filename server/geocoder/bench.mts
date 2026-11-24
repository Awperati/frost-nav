import { openDb, search } from './src/core.ts';
const db = openDb('data/geocode.db', true);
const near = { lat: -33.87, lon: 151.21 };
const qs = ['Circular Quay', 'Bondi Beach', '12 George St Sydney', '1 Macquarie Street Sydney', 'Flinders Street Station', 'flinders st', 'kangaroo valley', 'sydney', 'st', 'smith street', 'Westfield Bondi Junction', 'Perth Airport', 'circulr quay', '5 nunyar court ocean shores', 'woolworths', 'Manly Wharf'];
for (const pass of [1, 2]) {
  console.log(pass === 1 ? '--- cold-ish' : '--- repeat');
  for (const q of qs) {
    const t = performance.now();
    const r = search(db, q, near, 5);
    const ms = (performance.now() - t).toFixed(0);
    console.log(`${ms.padStart(5)}ms ${q.padEnd(28)} -> ${r.slice(0, 2).map((h) => [h.name, h.hn, h.street, h.city].filter(Boolean).join(' ')).join(' | ')}`);
  }
}
