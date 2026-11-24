import { openDb, search } from './src/core.ts';
const files = process.argv.slice(2);
const bondi = { lat: -33.8915, lon: 151.2767 };
const perth = { lat: -31.95, lon: 115.86 };
const qs: [string, any][] = [['coles', bondi], ['woolworths', bondi], ['sydney', bondi], ['st', bondi], ['smith street', bondi], ['coles', perth], ['mcdonalds', bondi], ['a', bondi], ['the', bondi], ['bondi beach', bondi], ['12 george st', bondi], ['circular quay', bondi], ['kangaroo valley', bondi], ['zzzqq', bondi], ['road', perth], ['cafe', bondi], ['49 bridge road', {lat:-21.14,lon:149.19}], ['12 george st', {lat:-21.14,lon:149.19}], ['smith street', {lat:-21.14,lon:149.19}]];
for (const f of files) {
  const db = openDb(f, true);
  console.log('==', f);
  for (const pass of [1, 2]) {
    const times: number[] = [];
    for (const [q, near] of qs) {
      const t = performance.now(); const r = search(db, q, near, 5); const ms = performance.now() - t; times.push(ms);
      if (pass === 1) console.log(`${ms.toFixed(0).padStart(6)}ms ${q.padEnd(18)} -> ${r.slice(0, 3).map((h) => `${h.name || h.street} ${h.city} ${Math.round((h.distKm ?? 0))}km`).join(' | ')}`);
    }
    times.sort((a, b) => a - b);
    console.log(`pass ${pass}: median ${times[Math.floor(times.length/2)].toFixed(0)} ms, worst ${times[times.length - 1].toFixed(0)} ms`);
  }
}
