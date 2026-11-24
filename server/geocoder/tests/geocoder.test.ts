import { describe, it, expect, beforeAll } from 'vitest';
import { Builder, DB_VERSION, buildMatch, cellWords, km, openDb, search, toGeoJson, tokens, withoutUnit, type Doc } from '../src/core.ts';
import { toDoc } from '../src/build.ts';
import { attachVocab } from '../src/core.ts';
import { attachCategories } from '../src/categories.ts';
import { editDistance, makeVocab, nearestWord } from '../src/vocab.ts';

const d_ = (o: Partial<Doc>): Doc => ({ name: '', hn: '', street: '', locality: '', city: '', state: '', postcode: '', lat: -33.87, lon: 151.21, imp: 0.0001, kind: 'place:house', ...o });
const d = (o: Partial<Doc>): Doc => ({ name: '', hn: '', street: '', locality: '', city: '', state: '', postcode: '', lat: -33.87, lon: 151.21, imp: 0.0001, kind: 'place:house', ...o });
const docs: Doc[] = [
  d({ name: 'Sydney', city: 'Sydney', state: 'New South Wales', imp: 0.9, kind: 'place:city' }),
  d({ name: 'Circular Quay', locality: 'Quay Quarter', city: 'Sydney', state: 'New South Wales', imp: 0.5, kind: 'railway:station', lat: -33.8614, lon: 151.2108 }),
  d({ name: 'Bondi Beach', city: 'Sydney', state: 'New South Wales', imp: 0.6, kind: 'natural:beach', lat: -33.8915, lon: 151.2767 }),
  d({ name: 'Bondi Beach', city: 'Bondi Beach', state: 'Queensland', imp: 0.2, kind: 'place:suburb', lat: -20.1, lon: 148.2 }),
  d({ name: 'George Street', street: 'George Street', city: 'Sydney', state: 'New South Wales', imp: 0.4, kind: 'highway:primary', lat: -33.865, lon: 151.208 }),
  d({ name: 'Flinders Street Station', city: 'Melbourne', state: 'Victoria', imp: 0.55, kind: 'railway:station', lat: -37.818, lon: 144.967 }),
  d({ hn: '12', street: 'George Street', locality: 'The Rocks', city: 'Sydney', postcode: '2000', imp: 0.0002, lat: -33.8601, lon: 151.2085 }),
  d({ hn: '1', street: 'Macquarie Street', city: 'Sydney', postcode: '2000', imp: 0.0001, lat: -33.8591, lon: 151.2131 }),
  d({ name: 'Café Crème', street: 'Smith Street', city: 'Melbourne', imp: 0.01, kind: 'amenity:cafe', lat: -37.8, lon: 144.98 }),
];
let db: ReturnType<typeof openDb>;
beforeAll(() => {
  db = openDb(':memory:');
  const b = new Builder(db); for (const x of docs) b.add(x); b.finish();
});

describe('tokens and match strings', () => {
  it('splits on punctuation and lowercases', () => expect(tokens("12 George-St., Sydney")).toEqual(['12', 'george', 'street', 'sydney']));
  it('strips accents', () => expect(tokens('Café')).toEqual(['cafe']));
  it('keeps only 8 words', () => expect(tokens('a b c d e f g h i j')).toHaveLength(8));
  it('last word is a prefix', () => expect(buildMatch(['circular', 'qua'])).toBe('"circular" "qua"*'));
  it('prefixAll', () => expect(buildMatch(['a', 'b'], true)).toBe('"a"* "b"*'));
  it('empty query gives nothing', () => expect(search(db, '   ')).toEqual([]));
});

describe('abbreviations and missing numbers', () => {
  it('expands st to street after the first word', () => expect(tokens('12 George St')).toEqual(['12', 'george', 'street']));
  it('leaves a leading St alone (St Kilda)', () => expect(tokens('St Kilda')).toEqual(['st', 'kilda']));
  it('expands rd, ave, dr', () => expect(tokens('1 Main Rd Ave Dr')).toEqual(['1', 'main', 'road', 'avenue', 'drive']));
  it('12 george st sydney finds the address', () => { const h = search(db, '12 george st sydney')[0]; expect(h.hn).toBe('12'); expect(h.street).toBe('George Street'); });
  it('a house number that does not exist falls back to the street', () => { const h = search(db, '999 george street')[0]; expect(h.street).toBe('George Street'); });
});

describe('search', () => {
  it('finds a place by name', () => expect(search(db, 'Circular Quay')[0].name).toBe('Circular Quay'));
  it('finds while still typing', () => expect(search(db, 'circular qu')[0].name).toBe('Circular Quay'));
  it('finds a street address by number', () => { const h = search(db, '12 george st')[0]; expect(h.hn).toBe('12'); expect(h.street).toBe('George Street'); });
  it('finds an address with the suburb', () => expect(search(db, '1 macquarie street sydney')[0].hn).toBe('1'));
  it('puts the more important match first', () => expect(search(db, 'Bondi Beach')[0].state).toBe('New South Wales'));
  it('being close to you can win', () => {
    const r = search(db, 'Bondi Beach', { lat: -20.1, lon: 148.2 });
    expect(r[0].state).toBe('Queensland');
  });
  it('finds accented names without accents', () => expect(search(db, 'cafe creme')[0].name).toBe('Café Crème'));
  it('tolerates a missing last letter on a long word', () => expect(search(db, 'flinder street')[0].name).toBe('Flinders Street Station'));
  it('returns nothing for nonsense', () => expect(search(db, 'zzzzqqq')).toEqual([]));
  it('does not crash on FTS syntax in the query', () => { expect(() => search(db, '"" OR * ( NEAR')).not.toThrow(); expect(() => search(db, 'a" b')).not.toThrow(); });
  it('respects the limit and removes duplicates', () => { const r = search(db, 'george', null, 1); expect(r).toHaveLength(1); });
});

describe('geojson', () => {
  it('has Photon-shaped output with lon,lat order', () => {
    const f = toGeoJson(search(db, 'Circular Quay')).features[0];
    expect(f.geometry.coordinates).toEqual([151.2108, -33.8614]);
    expect(f.properties).toMatchObject({ name: 'Circular Quay', city: 'Sydney', state: 'New South Wales', osm_key: 'railway', osm_value: 'station' });
  });
  it('omits empty fields', () => expect(toGeoJson(search(db, '12 george st')).features[0].properties).not.toHaveProperty('name'));
});

describe('dump records', () => {
  it('keeps a named place', () => expect(toDoc({ name: { name: 'Bondi' }, address: { city: 'Sydney', state: 'New South Wales', suburb: 'Bondi' }, centroid: [151.27, -33.89], country_code: 'au', osm_key: 'place', osm_value: 'suburb', importance: 0.4 })).toMatchObject({ name: 'Bondi', city: 'Sydney', locality: 'Bondi', lat: -33.89, lon: 151.27, kind: 'place:suburb' }));
  it('keeps an address without a name', () => expect(toDoc({ housenumber: '5', address: { street: 'A St', city: 'X' }, centroid: [1, 2], country_code: 'au' })).toMatchObject({ hn: '5', street: 'A St' }));
  it('drops nameless, numberless records', () => expect(toDoc({ address: { street: 'A St' }, centroid: [1, 2], country_code: 'au' })).toBeNull());
  it('drops records without coordinates and other countries', () => { expect(toDoc({ name: { name: 'X' } })).toBeNull(); expect(toDoc({ name: { name: 'X' }, centroid: [1, 2], country_code: 'nz' })).toBeNull(); });
  it('a street record uses its own name as the street', () => expect(toDoc({ name: { name: 'Nunyar Court' }, address_type: 'street', address: { city: 'Ocean Shores' }, centroid: [1, 2], country_code: 'au' })?.street).toBe('Nunyar Court'));
});

describe('distance', () => { it('Sydney to Melbourne is about 713 km', () => { const x = km(-33.8688, 151.2093, -37.8136, 144.9631); expect(x).toBeGreaterThan(700); expect(x).toBeLessThan(725); }); });

describe('nearest first', () => {
  const mk = (list: Doc[]) => { const d = openDb(':memory:'); const b = new Builder(d); for (const x of list) b.add(x); b.finish(); return d; };
  const home = { lat: -33.89, lon: 151.27 }; // Bondi
  it('orders good matches nearest first', () => {
    const d = mk([
      d_({ name: 'Coles Bondi', imp: 0.001, lat: -33.891, lon: 151.271 }),
      d_({ name: 'Coles Parramatta', imp: 0.5, lat: -33.815, lon: 151.0 }),
      d_({ name: 'Coles Newtown', imp: 0.3, lat: -33.897, lon: 151.18 }),
    ]);
    expect(search(d, 'coles', home).map((h) => h.name)).toEqual(['Coles Bondi', 'Coles Newtown', 'Coles Parramatta']);
  });
  it('without a position the importance order stays', () => {
    const d = mk([d_({ name: 'Coles Bondi', imp: 0.001 }), d_({ name: 'Coles Parramatta', imp: 0.5, lat: -33.8, lon: 151.0 })]);
    expect(search(d, 'coles').map((h) => h.name)).toEqual(['Coles Parramatta', 'Coles Bondi']);
    expect(search(d, 'coles')[0].distKm).toBeUndefined();
  });
  it('a near place that the importance order alone would have cut still shows up', () => {
    const far = Array.from({ length: 150 }, (_, i) => d_({ name: `Coles Far ${i}`, imp: 0.5 - i * 0.001, lat: -37.8 - i * 0.001, lon: 144.9 }));
    const d = mk([...far, d_({ name: 'Coles Near', imp: 0.00001, lat: -33.8905, lon: 151.2705 })]);
    // old behaviour: only the first 80 by importance were read, so the near one (least important) was never seen
    expect(search(d, 'coles', home, 5)[0].name).toBe('Coles Near');
    expect(search(d, 'coles', home, 5)).toHaveLength(5);
  });
  it('"coles" from Bondi: 300 more important Coles far away do not hide the near ones (nearby matches are added)', () => {
    const far = Array.from({ length: 300 }, (_, i) => d_({ name: 'Coles', city: `Far ${i}`, imp: 0.5 - i * 0.001, lat: -27.4 - i * 0.01, lon: 153.0 }));
    const d = mk([...far, d_({ name: 'Coles', city: 'Bondi Junction', imp: 0.00002, lat: -33.8915, lon: 151.2500 }), d_({ name: 'Coles', city: 'Newtown', imp: 0.00001, lat: -33.8975, lon: 151.1790 }), d_({ name: 'Coles', city: 'Parramatta', imp: 0.00001, lat: -33.8150, lon: 151.0011 })]);
    const r = search(d, 'coles', home, 5);
    expect(r.slice(0, 3).map((h) => h.city)).toEqual(['Bondi Junction', 'Newtown', 'Parramatta']);
    expect(r[0].distKm!).toBeLessThan(5);
  });
  it('the radius grows: nothing within 10 km, found within 100 km', () => {
    const far = Array.from({ length: 250 }, (_, i) => d_({ name: 'Aldi', imp: 0.5 - i * 0.001, lat: -27.4 - i * 0.01, lon: 153.0 }));
    const d = mk([...far, d_({ name: 'Aldi', city: 'Mascot', imp: 0.00001, lat: -33.93, lon: 151.19 })]);
    expect(search(d, 'aldi', home, 3)[0].city).toBe('Mascot');
  });
  it('an exact-name match far away is still returned', () => {
    const d = mk([
      d_({ name: 'Opera House', imp: 0.4, lat: -33.857, lon: 151.215 }),
      ...Array.from({ length: 3 }, (_, i) => d_({ name: `Opera House Cafe ${i}`, imp: 0.01, lat: -33.89 - i * 0.001, lon: 151.27 })),
    ]);
    const names = search(d, 'opera house', home, 6).map((h) => h.name);
    expect(names).toContain('Opera House');
  });
  it('weaker text matches never jump ahead of good ones just by being close', () => {
    const d = mk([d_({ name: 'Bondi Beach', imp: 0.6, lat: -33.8915, lon: 151.2767 }), d_({ name: 'Pharmacy', street: 'Bondi Beach Road', imp: 0.001, lat: -33.89, lon: 151.27 })]);
    expect(search(d, 'bondi beach', home)[0].name).toBe('Bondi Beach');
  });
  it('the answer carries the distance in metres', () => {
    const d = mk([d_({ name: 'Coles Bondi', imp: 0.001, lat: -33.891, lon: 151.271 })]);
    const p = toGeoJson(search(d, 'coles', home)).features[0].properties as any;
    expect(p.distance_m).toBeGreaterThan(100); expect(p.distance_m).toBeLessThan(200);
    expect(toGeoJson(search(d, 'coles')).features[0].properties).not.toHaveProperty('distance_m');
  });
});

describe('typing a whole name', () => {
  const mk = (list: Doc[]) => { const x = openDb(':memory:'); const b = new Builder(x); for (const y of list) b.add(y); b.finish(); return x; };
  it('exact-name places come before nearer partial matches, nearest exact first', () => {
    const x = mk([
      d_({ name: 'Sydney Tower', imp: 0.3, lat: -33.8704, lon: 151.2089 }),
      d_({ name: 'Sydney', imp: 0.9, lat: -33.8688, lon: 151.2093, kind: 'place:city' }),
      d_({ name: 'Sydney', city: 'Elsewhere', imp: 0.1, lat: -27.0, lon: 153.0, kind: 'place:suburb' }),
    ]);
    const r = search(x, 'sydney', { lat: -33.87, lon: 151.2 }).map((h) => `${h.name}@${h.lat}`);
    expect(r).toEqual(['Sydney@-33.8688', 'Sydney@-27', 'Sydney Tower@-33.8704']);
  });
});

describe('a town word in the query', () => {
  const mk = (list: Doc[]) => { const x = openDb(':memory:'); const b = new Builder(x); for (const y of list) b.add(y); b.finish(); return x; };
  const home = { lat: -27.47, lon: 153.02 }; // Brisbane
  const xrays = [
    d_({ name: 'Queensland XRay', street: 'Logan Road', locality: 'Greenslopes', city: 'Brisbane', state: 'Queensland', imp: 0.001, lat: -27.51, lon: 153.05 }),
    d_({ name: 'Queensland XRay', street: 'Clara Street', locality: 'Wynnum', city: 'Brisbane', state: 'Queensland', imp: 0.001, lat: -27.44, lon: 153.17 }),
    d_({ name: 'Queensland XRay', street: 'Eastern Avenue', locality: 'Bilinga', state: 'Queensland', imp: 0.001, lat: -28.17, lon: 153.51 }),
  ];
  const mackay = d_({ name: 'Mackay', state: 'Queensland', imp: 0.5, kind: 'place:city', lat: -21.14, lon: 149.19 });
  const mackayNsw = d_({ name: 'Mackay', state: 'New South Wales', imp: 0.9, kind: 'place:suburb', lat: -33.0, lon: 151.0 });
  it('"queensland xray mackay" with no branch in Mackay: the town first, then the branches nearest to it', () => {
    const r = search(mk([...xrays, mackay]), 'queensland xray mackay', home, 6);
    expect(r[0].name).toBe('Mackay'); expect(r[0].state).toBe('Queensland');
    expect(r.slice(1).map((h) => h.locality)).toEqual(['Wynnum', 'Greenslopes', 'Bilinga']); // nearest to Mackay first (all far, but ordered)
    expect(r[0].distKm!).toBeGreaterThan(700); // the distance is still from you, not from the town
  });
  it('picks the town whose state is also typed (Mackay in Queensland, not the more important one elsewhere)', () => {
    expect(search(mk([...xrays, mackay, mackayNsw]), 'queensland xray mackay', home, 6)[0].state).toBe('Queensland');
  });
  it('a branch that is in the town wins and no extra town row is added', () => {
    const branch = d_({ name: 'Queensland XRay', street: 'Victoria Street', locality: 'Mackay', city: 'Mackay', state: 'Queensland', imp: 0.0005, lat: -21.15, lon: 149.18 });
    const r = search(mk([...xrays, mackay, branch]), 'queensland xray mackay', home, 6);
    expect(r[0].street).toBe('Victoria Street'); expect(r.some((h) => h.name === 'Mackay')).toBe(false);
  });
  it('words that are not a town are still dropped as before (no town row)', () => {
    const r = search(mk(xrays), 'queensland xray zzzville', home, 6);
    expect(r.every((h) => h.name === 'Queensland XRay')).toBe(true);
  });
  it('a missing house number still falls back to the street without any town logic', () => {
    expect(search(db, '999 george street')[0].street).toBe('George Street');
  });
});

describe('a house number typed, the street is near you (49 bridge road from Mackay)', () => {
  const mk = (list: Doc[]) => { const x = openDb(':memory:'); const b = new Builder(x); for (const y of list) b.add(y); b.finish(); return x; };
  const mackayPos = { lat: -21.14, lon: 149.19 };
  const far = [
    d_({ hn: '49', street: 'Bridge Road', city: 'Hornsby', state: 'New South Wales', imp: 0.0003, lat: -33.70, lon: 151.10 }),
    d_({ hn: '49', street: 'Bridge Road', locality: 'Richmond', city: 'Melbourne', state: 'Victoria', imp: 0.0003, lat: -37.82, lon: 144.99 }),
    d_({ hn: '49', street: 'Henley Bridge Road', city: 'Melbourne', state: 'Victoria', imp: 0.0001, lat: -37.7, lon: 145.3 }),
    d_({ hn: '49', street: 'Bakers Road', locality: 'Russells Bridge', city: 'Geelong', state: 'Victoria', imp: 0.0001, lat: -38.1, lon: 144.4 }),
  ];
  const roadMackay = d_({ name: 'Bridge Road', street: 'Bridge Road', locality: 'South Mackay', city: 'Mackay', state: 'Queensland', postcode: '4740', imp: 0.00005, kind: 'highway:residential', lat: -21.162, lon: 149.183 });
  const roadMackay2 = d_({ name: 'Bridge Road', street: 'Bridge Road', locality: 'East Mackay', city: 'Mackay', state: 'Queensland', imp: 0.00005, kind: 'highway:residential', lat: -21.164, lon: 149.193 });
  const shop = d_({ name: 'Nicks Super IGA', street: 'Bridge Road', locality: 'West Mackay', city: 'Mackay', state: 'Queensland', imp: 0.001, lat: -21.15, lon: 149.17 });
  it('no 49 in Mackay: Bridge Road in South Mackay comes first, one row for the street, then the exact 49s in distance order', () => {
    const r = search(mk([...far, roadMackay, roadMackay2, shop]), '49 bridge road', mackayPos, 10);
    expect(r[0].name).toBe('Bridge Road'); expect(r[0].city).toBe('Mackay'); expect(r[0].locality).toBe('South Mackay');
    expect(r.filter((h) => h.city === 'Mackay' && h.name === 'Bridge Road')).toHaveLength(1); // the street, once
    expect(r.some((h) => h.name === 'Nicks Super IGA')).toBe(false); // a shop on the street is not the street
    const exact = r.filter((h) => h.hn === '49' && h.street === 'Bridge Road').map((h) => h.distKm!);
    expect(exact).toEqual([...exact].sort((a, b) => a - b));
  });
  it('the street row says which number was not found (number_not_found)', () => {
    const r = search(mk([...far, roadMackay]), '49 bridge road', mackayPos, 10);
    expect(r[0].missingNumber).toBe('49'); expect(r[1].missingNumber).toBeUndefined();
    expect((toGeoJson(r).features[0].properties as any).number_not_found).toBe('49');
    expect(toGeoJson(r).features[1].properties).not.toHaveProperty('number_not_found');
  });
  it('a real 49 Bridge Road in Mackay wins over the street', () => {
    const r = search(mk([...far, roadMackay, d_({ hn: '49', street: 'Bridge Road', locality: 'South Mackay', city: 'Mackay', state: 'Queensland', imp: 0.0001, lat: -21.161, lon: 149.185 })]), '49 bridge road', mackayPos, 10);
    expect(r[0].hn).toBe('49'); expect(r[0].city).toBe('Mackay');
  });
  it('from Sydney the exact 49 Bridge Road near Sydney wins (the street fallback only applies when no exact address is near)', () => {
    const r = search(mk([...far, roadMackay]), '49 bridge road', { lat: -33.8, lon: 151.1 }, 10);
    expect(r[0].hn).toBe('49'); expect(r[0].city).toBe('Hornsby');
  });
  it('weaker matches are in distance order too, never a farther one first', () => {
    const r = search(mk([...far, roadMackay]), '49 bridge road', mackayPos, 10);
    const weak = r.filter((h) => !(h.hn === '49' && h.street === 'Bridge Road') && !h.streetOnly).map((h) => h.distKm!);
    expect(weak).toEqual([...weak].sort((a, b) => a - b));
  });
});

describe('grid cells for near-me search', () => {
  it('3x3 cells, 0.1 degree and 1 degree', () => {
    const a = cellWords({ lat: -21.14, lon: 149.19 }, 'a'); expect(a).toHaveLength(9); expect(a).toContain('gcaa689x3291'.replace('gcaa', 'gca')); 
    const b = cellWords({ lat: -21.14, lon: 149.19 }, 'b'); expect(b).toHaveLength(9); expect(b).toContain('gcb68x329');
  });
  it('a new db carries the cell words and the version', () => {
    const x = openDb(':memory:'); const bb = new Builder(x); bb.add({ name: 'Coles', hn: '', street: '', locality: '', city: '', state: '', postcode: '', lat: -21.14, lon: 149.19, imp: 0.1, kind: 'shop:supermarket' }); bb.finish();
    expect((x.prepare('PRAGMA user_version').get() as any).user_version).toBe(DB_VERSION);
    expect(x.prepare("SELECT count(*) c FROM fts WHERE fts MATCH 'gca688x3291 AND gcb68x329'").get()).toMatchObject({ c: 1 });
  });
  it('an old db (no cells) still searches near you by lat/lon', () => {
    const x = openDb(':memory:'); const bb = new Builder(x);
    const far = Array.from({ length: 250 }, (_, i) => d_({ name: 'Aldi', imp: 0.5 - i * 0.001, lat: -27.4 - i * 0.01, lon: 153.0 }));
    for (const f of far) bb.add(f); bb.add(d_({ name: 'Aldi', city: 'Mascot', imp: 0.00001, lat: -33.93, lon: 151.19 })); bb.finish();
    x.exec('PRAGMA user_version = 0');
    expect(search(x, 'aldi', { lat: -33.89, lon: 151.27 }, 3)[0].city).toBe('Mascot');
  });
});

describe('shops and brands near you (searched from Mackay)', () => {
  const mk = (list: Doc[]) => { const x = openDb(':memory:'); const b = new Builder(x); for (const y of list) b.add(y); b.finish(); return x; };
  const m = { lat: -21.14, lon: 149.19 };
  const shop = (o: Partial<Doc>) => d_({ kind: 'shop:doityourself', imp: 0.01, ...o });
  it('"bunnings": a Bunnings Warehouse 5 km away beats the plain "Bunnings" 800 km away', () => {
    const r = search(mk([shop({ name: 'Bunnings', lat: -27.6, lon: 153.0 }), shop({ name: 'Bunnings', lat: -28.2, lon: 152.0 }), shop({ name: 'Bunnings Warehouse', locality: 'Paget', lat: -21.17, lon: 149.16 })]), 'bunnings', m, 3);
    expect(r[0].name).toBe('Bunnings Warehouse');
  });
  it('but a plain "Coles" within 50 km keeps the exact-name rule', () => {
    const r = search(mk([shop({ name: 'Coles', lat: -21.15, lon: 149.2 }), shop({ name: 'Coles Express', lat: -21.14, lon: 149.19 })]), 'coles', m, 3);
    expect(r[0].name).toBe('Coles');
  });
  it('a city named exactly stays first wherever it is ("sydney" from Mackay)', () => {
    const r = search(mk([d_({ name: 'Sydney', kind: 'place:city', imp: 0.9, lat: -33.87, lon: 151.21 }), d_({ name: 'Sydney Street Cafe', kind: 'amenity:cafe', imp: 0.001, lat: -21.14, lon: 149.19 })]), 'sydney', m, 3);
    expect(r[0].name).toBe('Sydney');
  });
  it("McDonald's is found as mcdonalds, mcdonald's and maccas (the index splits at the apostrophe)", () => {
    const x = mk([shop({ name: "McDonald's", kind: 'amenity:fast_food', lat: -21.16, lon: 149.18 }), d_({ name: 'McDonalds Road', street: 'McDonalds Road', kind: 'highway:residential', imp: 0.001, lat: -21.0, lon: 149.2 })]);
    for (const q of ['mcdonalds', "mcdonald's", 'maccas']) expect(search(x, q, m, 3)[0].name).toBe("McDonald's");
  });
  it('woolies means Woolworths', () => expect(search(mk([shop({ name: 'Woolworths', lat: -21.15, lon: 149.19 })]), 'woolies', m)[0].name).toBe('Woolworths'));
  it('apostrophes in the query are ignored', () => expect(tokens("Domino's  Pizza")).toEqual(['dominos', 'pizza']));
});

describe('generic words are a kind of place (category tier)', () => {
  const mk = (list: Doc[]) => { const x = openDb(':memory:'); const b = new Builder(x); for (const y of list) b.add(y); b.finish(); return x; };
  const m = { lat: -21.14, lon: 149.19 };
  const data = [
    d_({ name: 'Hospital Bridge Fishing Pier', kind: 'man_made:pier', imp: 0.2, lat: -21.15, lon: 149.19 }),
    d_({ name: 'Mackay Base Hospital', kind: 'amenity:hospital', imp: 0.01, lat: -21.17, lon: 149.17 }),
    d_({ name: 'Mater Hospital', kind: 'amenity:hospital', imp: 0.02, lat: -21.20, lon: 149.20 }),
    d_({ name: 'Royal Prince Alfred Hospital', kind: 'amenity:hospital', imp: 0.5, lat: -33.89, lon: 151.18 }),
    d_({ name: 'Shell Coles Express', kind: 'amenity:fuel', imp: 0.001, lat: -21.13, lon: 149.19 }),
    d_({ name: 'BP Servo Sydney', kind: 'amenity:fuel', imp: 0.001, lat: -33.9, lon: 151.2 }),
    d_({ name: 'Servo Street Cafe', kind: 'amenity:cafe', imp: 0.3, lat: -21.14, lon: 149.19 }),
    d_({ name: 'ANZ', kind: 'amenity:atm', imp: 0.001, lat: -21.14, lon: 149.185 }),
  ];
  it('"hospital": real hospitals first, nearest first, then the name-only match', () => {
    const r = search(mk(data), 'hospital', m, 6).map((h) => h.name);
    expect(r.slice(0, 3)).toEqual(['Mackay Base Hospital', 'Mater Hospital', 'Royal Prince Alfred Hospital']);
    expect(r).toContain('Hospital Bridge Fishing Pier'); expect(r.indexOf('Hospital Bridge Fishing Pier')).toBeGreaterThan(2);
  });
  it('"servo" and "petrol station" mean fuel, the cafe called Servo Street comes after', () => {
    expect(search(mk(data), 'servo', m, 3)[0].name).toBe('Shell Coles Express');
    expect(search(mk(data), 'petrol station', m, 3)[0].name).toBe('Shell Coles Express');
  });
  it('"atm" finds the ATM', () => expect(search(mk(data), 'atm', m, 3)[0].name).toBe('ANZ'));
  it('without a position a generic word is just a text search', () => { const r = search(mk(data), 'hospital', null, 6); expect(r.length).toBeGreaterThan(0); expect(r[0].distKm).toBeUndefined(); });
  it('a longer query is not a category ("hospital bridge")', () => expect(search(mk(data), 'hospital bridge', m, 3)[0].name).toBe('Hospital Bridge Fishing Pier'));
});

describe('more categories', () => {
  it('"airport" finds the aerodrome, not a street or a security office with Airport in the name', () => {
    const x = openDb(':memory:'); const b = new Builder(x);
    b.add(d_({ name: 'Airport Security', kind: 'office:security', imp: 0.01, lat: -12.40, lon: 130.88 }));
    b.add(d_({ name: 'Darwin International Airport', kind: 'aeroway:aerodrome', imp: 0.01, lat: -12.41, lon: 130.87 }));
    b.finish();
    expect(search(x, 'airport', { lat: -12.46, lon: 130.84 }, 3)[0].name).toBe('Darwin International Airport');
  });
});

describe('no address like that near you', () => {
  const mk = (list: Doc[]) => { const x = openDb(':memory:'); const b = new Builder(x); for (const y of list) b.add(y); b.finish(); return x; };
  const addr = (o: Partial<Doc>) => d_({ hn: '49', street: 'Bridge Road', imp: 0.0001, ...o });
  const darwin = { lat: -12.46, lon: 130.84 };
  it('only far matches: the first result carries the note, the others do not', () => {
    const r = search(mk([addr({ city: 'Hornsby', lat: -33.7, lon: 151.1 }), addr({ city: 'Richmond', lat: -37.8, lon: 144.99 })]), '49 bridge road', darwin, 5);
    expect(r[0].note).toBe('No address like that near you'); expect(r[1].note).toBeUndefined();
    expect((toGeoJson(r).features[0].properties as any).note).toBe('No address like that near you');
  });
  it('a match within 200 km: no note', () => {
    const r = search(mk([addr({ city: 'Batchelor', lat: -13.05, lon: 131.03 }), addr({ city: 'Hornsby', lat: -33.7, lon: 151.1 })]), '49 bridge road', darwin, 5);
    expect(r[0].city).toBe('Batchelor'); expect(r.every((h) => !h.note)).toBe(true);
  });
  it('a query without a house number never gets the note', () => expect(search(mk([d_({ name: 'Bunnings', lat: -33.7, lon: 151.1 })]), 'bunnings', darwin, 3).every((h) => !h.note)).toBe(true));
  it('without a position, no note', () => expect(search(mk([addr({ city: 'Hornsby', lat: -33.7, lon: 151.1 })]), '49 bridge road', null, 3)[0].note).toBeUndefined());
});

describe('house numbers and units', () => {
  const mk = (list: Doc[]) => { const x = openDb(':memory:'); const b = new Builder(x); for (const y of list) b.add(y); b.finish(); return x; };
  const a = (o: Partial<Doc>) => d_({ imp: 0.0001, kind: 'place:house', ...o });
  it('a house number is not a prefix: 77 does not find 770 or 771', () => {
    const r = search(mk([a({ hn: '770', street: 'Sandy Bay Road' }), a({ hn: '771', street: 'Sandy Bay Road' }), a({ name: 'Sandy Bay Road', street: 'Sandy Bay Road', kind: 'highway:primary', imp: 0.001 })]), '77 sandy bay road', { lat: -42.9, lon: 147.3 }, 5);
    expect(r[0].hn).toBe('');
  });
  it('unit prefixes: "unit 5 21 mitchell street" and "5/21 mitchell street" mean 21 Mitchell Street', () => {
    const x = mk([a({ hn: '21', street: 'Mitchell Street', city: 'Darwin' })]);
    for (const q of ['unit 5 21 mitchell street', 'flat 2 21 mitchell st', '5/21 mitchell street', '21 mitchell street']) expect(search(x, q, { lat: -12.46, lon: 130.84 }, 3)[0].hn).toBe('21');
  });
  it('withoutUnit leaves normal queries alone', () => { expect(withoutUnit(['12', 'george', 'street'])).toEqual(['12', 'george', 'street']); expect(withoutUnit(['1', '2', '3', 'road'])).toEqual(['1', '2', '3', 'road']); });
});

describe('a street that exists is never swapped for a near spelling', () => {
  const mk = (list: Doc[]) => { const x = openDb(':memory:'); const b = new Builder(x); for (const y of list) b.add(y); b.finish(); return x; };
  const data = [
    d_({ name: 'Sandy Bay Road', street: 'Sandy Bay Road', locality: 'Sandy Bay', city: 'Hobart', state: 'Tasmania', kind: 'highway:primary', imp: 0.001, lat: -42.90, lon: 147.33 }),
    d_({ hn: '77', street: 'Bay Road', locality: 'Sandringham', city: 'Melbourne', state: 'Victoria', imp: 0.0001, lat: -37.95, lon: 145.0 }),
  ];
  it('from Hobart: Sandy Bay Road near you first', () => expect(search(mk(data), '77 sandy bay road', { lat: -42.88, lon: 147.33 }, 3)[0].street).toBe('Sandy Bay Road'));
  it('from Perth: the real Sandy Bay Road (far) still beats the near-spelling Bay Road Sandringham', () => expect(search(mk(data), '77 sandy bay road', { lat: -31.95, lon: 115.86 }, 3)[0].street).toBe('Sandy Bay Road'));
  it('a typo with no such street anywhere still gets the near spelling', () => expect(search(mk(data), '77 sandi bay road', { lat: -42.88, lon: 147.33 }, 3).length).toBeGreaterThan(0));
  it('typing still works: "sandy bay ro" and "circular qu"', () => {
    expect(search(mk(data), 'sandy bay ro', { lat: -42.88, lon: 147.33 }, 3)[0].street).toBe('Sandy Bay Road');
    expect(search(mk([d_({ name: 'Circular Quay', imp: 0.5 })]), 'circular qu', null, 3)[0].name).toBe('Circular Quay');
  });
});

describe('numbered search near you skips the country-wide scan', () => {
  const x = openDb(':memory:'); const b = new Builder(x);
  b.add(d_({ hn: '5', street: 'King Street', locality: 'Perth', city: 'Perth', state: 'Western Australia', imp: 0.0001, lat: -31.95, lon: 115.86 }));
  b.add(d_({ hn: '5', street: 'King Street', locality: 'Newtown', city: 'Sydney', state: 'New South Wales', imp: 0.01, lat: -33.89, lon: 151.18 }));
  b.finish();
  it('the near one comes first, even though the far one is more important', () => {
    const r = search(x, '5 king street', { lat: -31.96, lon: 115.85 }, 5);
    expect(r[0].city).toBe('Perth');
  });
  it('with no exact address near you, the far one is still found', () => {
    const r = search(x, '5 king street', { lat: -21.14, lon: 149.19 }, 5);
    expect(r.length).toBeGreaterThan(0);
  });
});

describe('everyday searches from Mackay', () => {
  const MK = { lat: -21.14, lon: 149.19 };
  const mk = () => {
    const x = openDb(':memory:'); const b = new Builder(x);
    b.add(d_({ name: 'Bunnings Warehouse', street: 'Maggiolo Drive', city: 'Mackay', lat: -21.168, lon: 149.156, imp: 0.01, kind: 'shop:doityourself' }));
    b.add(d_({ name: 'Bunnings', street: 'Bradman Street', city: 'Brisbane', lat: -27.6, lon: 153.0, imp: 0.2, kind: 'shop:doityourself' }));
    b.add(d_({ name: "Hungry Jack's", street: 'Peel Street', city: 'Mackay', lat: -21.14, lon: 149.18, imp: 0.001, kind: 'amenity:fast_food' }));
    for (let i = 0; i < 4; i++) b.add(d_({ name: 'Hungry Jacks', street: `Far Road ${i}`, city: 'Gladstone', lat: -23.8 - i * 0.01, lon: 151.2, imp: 0.2, kind: 'amenity:fast_food' }));
    b.add(d_({ name: 'BP Bedford Road', street: 'Bedford Road', locality: 'Andergrove', city: 'Mackay', lat: -21.1, lon: 149.18, imp: 0.001, kind: 'amenity:fuel' }));
    b.add(d_({ name: 'Ampol', street: 'Nebo Road', city: 'Mackay', lat: -21.15, lon: 149.17, imp: 0.001, kind: 'amenity:fuel' }));
    b.add(d_({ name: 'Old BP Servo Site', city: 'Naval Base', lat: -32.2, lon: 115.8, imp: 0.3, kind: 'place:locality' }));
    b.add(d_({ name: 'Andergrove', city: 'Mackay', lat: -21.1, lon: 149.17, imp: 0.01, kind: 'place:suburb' }));
    b.add(d_({ name: 'Slade Point', city: 'Mackay', lat: -21.08, lon: 149.22, imp: 0.01, kind: 'place:suburb' }));
    b.add(d_({ name: 'Woolworths', street: 'McKellar Court', locality: 'Mount Pleasant', city: 'Mackay', lat: -21.1, lon: 149.17, imp: 0.01, kind: 'shop:supermarket' }));
    b.add(d_({ name: 'Mackay Airport', street: 'Christensen Circuit', city: 'Mackay', lat: -21.17, lon: 149.18, imp: 0.01, kind: 'aeroway:aerodrome' }));
    b.add(d_({ name: 'Colac Airport', street: 'McKays Road', city: 'Irrewarra', lat: -38.3, lon: 143.6, imp: 0.2, kind: 'aeroway:aerodrome' }));
    b.add(d_({ name: 'Mackay', city: 'Mackay', lat: -21.14, lon: 149.19, imp: 0.5, kind: 'place:city' }));
    b.add(d_({ name: "McDonald's", street: 'Juliet Street', city: 'Mackay', lat: -21.15, lon: 149.19, imp: 0.001, kind: 'amenity:fast_food' }));
    b.add(d_({ name: 'McDonalds North-South Road', street: 'North-South Road', city: 'Far', lat: -35, lon: 140, imp: 0.2, kind: 'highway:residential' }));
    b.finish();
    return x;
  };
  const words = [['mckay', 8], ['andergrove', 40], ['bunnings', 40], ['woolworths', 30], ['mackay', 90], ['pleasant', 20], ['slade', 15]] as [string, number][];
  const db = mk(); attachVocab(db, makeVocab(words));
  it('edit distance counts a swap as one', () => { expect(editDistance('andergove', 'andergrove', 2)).toBe(1); expect(editDistance('abcd', 'badc', 2)).toBe(2); });
  it('nearestWord fixes a typo and leaves real words alone', () => {
    const v = makeVocab(words);
    expect(nearestWord(v, 'bunings')).toBe('bunnings'); expect(nearestWord(v, 'woolworth')).toBe('woolworths'); expect(nearestWord(v, 'bunnings')).toBeNull(); expect(nearestWord(v, 'xyz')).toBeNull();
  });
  it('"mckay airport" from Mackay is Mackay Airport, not the airport on McKays Road far away', () => expect(search(db, 'mckay airport', MK, 3)[0].name).toBe('Mackay Airport'));
  it('"maccas north mackay": the words that match nothing are dropped, McDonalds near the town comes up', () => {
    const r = search(db, 'maccas north mackay', MK, 3); expect(r.some((h) => h.name === "McDonald's" && h.city === 'Mackay')).toBe(true);
  });
  it('a typo that finds nothing is corrected: "bunings"', () => expect(search(db, 'bunings', MK, 3)[0].name).toBe('Bunnings Warehouse'));
  it('"andergove" finds the suburb', () => expect(search(db, 'andergove', MK, 3)[0].name).toBe('Andergrove'));
  it('"slade pt" means Slade Point', () => expect(search(db, 'slade pt', MK, 3)[0].name).toBe('Slade Point'));
  it('"mt pleasant" is Mount Pleasant: the shop in that suburb', () => expect(search(db, 'woolworth mt pleasant', MK, 3)[0].name).toBe('Woolworths'));
  it("\"hungry jacks\" finds the Hungry Jack's near you, not only the exact-spelled ones far away", () => {
    const r = search(db, 'hungry jacks', MK, 3); expect(r[0].city).toBe('Mackay');
  });
  it('a brand and a kind: "bp servo" is the BP petrol station near you', () => {
    const cat = openDb(':memory:');
    cat.exec('CREATE TABLE cat (id INTEGER PRIMARY KEY, name TEXT, hn TEXT, street TEXT, locality TEXT, city TEXT, state TEXT, postcode TEXT, lat REAL, lon REAL, imp REAL, kind TEXT)');
    const rows = db.prepare("SELECT * FROM places WHERE kind = 'amenity:fuel'").all() as any[];
    for (const r of rows) cat.prepare('INSERT INTO cat VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(r.id, r.name, r.hn, r.street, r.locality, r.city, r.state, r.postcode, r.lat, r.lon, r.imp, r.kind);
    attachCategories(db, cat);
    expect(search(db, 'bp servo', MK, 3)[0].name).toBe('BP Bedford Road');
  });
});
