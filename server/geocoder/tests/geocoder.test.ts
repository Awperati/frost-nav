import { describe, it, expect, beforeAll } from 'vitest';
import { Builder, buildMatch, km, openDb, search, toGeoJson, tokens, type Doc } from '../src/core.ts';
import { toDoc } from '../src/build.ts';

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
