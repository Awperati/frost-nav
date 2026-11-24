// Stress test from Mackay: everyday searches and A-to-B trips a local would type. Needs the Pi's geocoder and Valhalla reachable:
//   ssh -N -L 12322:<geocoder ip>:2322 -L 18002:<valhalla ip>:8002 pi      then   node stress-mackay.mts
// Each search "hits" when one of the first 3 results matches `want` (name, street, suburb or city) within `km` of Mackay.
const GEO = process.env.GEO ?? 'http://127.0.0.1:12322/api', VAL = process.env.VAL ?? 'http://127.0.0.1:18002/route';
const HOME = { lat: -21.14, lon: 149.19 };
const rad = (d: number) => (d * Math.PI) / 180;
const km = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => { const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2; return 12742 * Math.asin(Math.sqrt(h)); };

interface Hit { text: string; lat: number; lon: number; name: string }
async function search(q: string): Promise<{ hits: Hit[]; ms: number }> {
  const t = performance.now();
  const u = `${GEO}?q=${encodeURIComponent(q)}&lat=${HOME.lat}&lon=${HOME.lon}&limit=10`;
  const j: any = await (await fetch(u)).json();
  const ms = performance.now() - t;
  const hits = (j.features ?? []).map((f: any) => {
    const p = f.properties ?? {};
    return { text: [p.name, p.housenumber, p.street, p.district ?? p.locality, p.city, p.state].filter(Boolean).join(' '), name: p.name ?? '', lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] };
  });
  return { hits, ms };
}

// [what a local types, regex the top 3 should match, max km from Mackay]
const SEARCHES: [string, RegExp, number?][] = [
  // shops and chains
  ['woolworths', /woolworths/i, 8], ['coles', /coles/i, 8], ['kmart', /kmart/i, 8], ['bunnings', /bunnings/i, 10], ['maccas', /mcdonald/i, 8],
  ['kfc', /kfc|kentucky/i, 8], ['chemist warehouse', /chemist warehouse/i, 8], ['caneland', /caneland/i, 8], ['harvey norman', /harvey norman/i, 10],
  ['aldi', /aldi/i, 10], ['bp servo', /\bbp\b/i, 10], ['hungry jacks', /hungry jack/i, 8], ['subway', /subway/i, 8], ['officeworks', /officeworks/i, 10],
  // services
  ['mackay base hospital', /base hospital/i, 8], ['mater hospital mackay', /mater/i, 8], ['police station', /police/i, 8], ['post office', /post/i, 8],
  ['vet', /vet|animal/i, 10], ['dentist', /dent/i, 8], ['pharmacy', /pharm|chemist|priceline/i, 8], ['atm', /atm|bank|westpac|commonwealth|nab|anz|bendigo|suncorp/i, 8],
  // schools and landmarks
  ['mackay state high school', /mackay state high/i, 8], ['pioneer state high school', /pioneer state high/i, 10], ['st patricks college mackay', /patrick/i, 10], ['mount pleasant state school', /northview state|mount pleasant state/i, 10],
  ['mackay airport', /mackay airport|airport/i, 10], ['harbour beach', /harbour beach|harbour/i, 10], ['queens park mackay', /queens park/i, 8], ['mackay showgrounds', /showground/i, 8], ['mackay marina', /marina/i, 10],
  ['greenmount homestead', /greenmount/i, 25], ['bluewater trail', /bluewater/i, 10], ['mackay railway station', /railway|station/i, 10],
  // suburbs and towns
  ['slade point', /slade point/i, 15], ['andergrove', /andergrove/i, 12], ['beaconsfield', /beaconsfield/i, 12], ['north mackay', /north mackay/i, 8], ['walkerston', /walkerston/i, 25],
  ['sarina', /sarina/i, 50], ['mount pleasant', /mount pleasant/i, 12], ['eimeo', /eimeo/i, 15], ['ooralea', /ooralea/i, 12], ['bucasia', /bucasia/i, 20],
  // streets
  ['victoria street', /victoria st/i, 10], ['wood street', /wood st/i, 10], ['nebo road', /nebo r/i, 12], ['bruce highway', /bruce h/i, 20], ['shakespeare st', /shakespeare/i, 10],
  // addresses
  ['49 bridge road', /49 .*bridge road|bridge road.*49/i, 10], ['1 sydney street', /sydney st/i, 10], ['100 wood st mackay', /wood st/i, 10], ['12 george st', /george st/i, 10], ['5 gordon st', /gordon st/i, 10],
  // misspellings and shorthand
  ['woolworth mt pleasant', /woolworths/i, 10], ['bunings', /bunnings/i, 10], ['mckay airport', /airport/i, 10], ['caneland centrl', /caneland/i, 8], ['andergove', /andergrove/i, 12],
  ['beaconsfeild', /beaconsfield/i, 12], ['mackay hospitl', /hospital/i, 8], ['slade pt', /slade point/i, 15], ['nebo rd mackay', /nebo r/i, 12], ['victoria st mackay', /victoria st/i, 10],
  ['mcdonalds juliet st', /mcdonald/i, 8], ['maccas north mackay', /mcdonald/i, 10], ['coles mt pleasant', /coles/i, 12], ['woolies', /woolworths/i, 8], ['kmart caneland', /kmart/i, 8],
];

// [from, to]: both typed as text, the first result near Mackay is used; the drive must be found and look sane
const TRIPS: [string, string][] = [
  ['caneland central', 'mackay airport'], ['49 bridge road', 'mater hospital mackay'], ['mackay airport', 'bunnings'], ['harbour beach', 'mackay base hospital'],
  ['slade point', 'caneland central'], ['andergrove', 'mackay railway station'], ['mount pleasant', 'mackay state high school'], ['north mackay', 'queens park mackay'],
  ['beaconsfield', 'woolworths mount pleasant'], ['mackay marina', 'mackay showgrounds'], ['sarina', 'mackay airport'], ['walkerston', 'caneland central'],
  ['mcdonalds juliet st', 'bunnings'], ['eimeo', 'harvey norman'], ['ooralea', 'mater hospital mackay'], ['bucasia', 'mackay base hospital'],
];

let hits = 0;
const ms: number[] = [];
console.log('--- searches ---');
for (const [q, want, maxKm = 60] of SEARCHES) {
  const { hits: r, ms: t } = await search(q); ms.push(t);
  const ok = r.slice(0, 3).some((h) => want.test(h.text) && km(HOME, h) <= maxKm);
  if (ok) hits++;
  else console.log(`MISS ${q.padEnd(26)} ${Math.round(t)} ms | ${r.slice(0, 3).map((h) => `${h.text.slice(0, 48)} (${km(HOME, h).toFixed(0)} km)`).join(' ; ') || 'nothing'}`);
}
const sorted = [...ms].sort((a, b) => a - b);
console.log(`searches: ${hits}/${SEARCHES.length} hit; time median ${Math.round(sorted[sorted.length >> 1])} ms, p95 ${Math.round(sorted[Math.floor(sorted.length * 0.95)])} ms, max ${Math.round(sorted.at(-1)!)} ms (includes the tunnel)`);

console.log('--- trips ---');
let tripsOk = 0;
for (const [a, b] of TRIPS) {
  const [ra, rb] = [await search(a), await search(b)];
  const pa = ra.hits[0], pb = rb.hits[0];
  if (!pa || !pb) { console.log(`MISS trip ${a} -> ${b}: ${!pa ? 'from' : 'to'} not found`); continue; }
  const t = performance.now();
  const body = { locations: [{ lat: pa.lat, lon: pa.lon }, { lat: pb.lat, lon: pb.lon }], costing: 'auto', directions_options: { units: 'kilometers', language: 'en-AU' } };
  const j: any = await (await fetch(VAL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
  const rt = performance.now() - t;
  const s = j?.trip?.summary, straight = km(pa, pb);
  const sane = !!s && s.length >= straight * 0.95 && s.length <= straight * 3 + 2 && s.time < 5400;
  const nearHome = km(HOME, pa) <= 60 && km(HOME, pb) <= 60;
  if (sane && nearHome) tripsOk++;
  console.log(`${sane && nearHome ? 'ok  ' : 'ODD '} ${a} -> ${b}: ${s ? `${s.length.toFixed(1)} km, ${(s.time / 60).toFixed(0)} min (straight ${straight.toFixed(1)} km)` : 'no route'}; from "${pa.text.slice(0, 36)}" to "${pb.text.slice(0, 36)}"; route ${Math.round(rt)} ms`);
}
console.log(`trips: ${tripsOk}/${TRIPS.length} found and sane`);
