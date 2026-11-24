import { describe, it, expect } from 'vitest';
import { buildSearchUrl, mapPhoton, worthSearching } from '../src/core/geocode';

const sample = { features: [
  { geometry: { coordinates: [151.2131948, -33.8591825] }, properties: { housenumber: '1', name: 'Bennelong Apartments', street: 'Macquarie Street', locality: 'Quay Quarter', city: 'Sydney', state: 'New South Wales' } },
  { geometry: { coordinates: [151.2, -33.8] }, properties: { street: 'George Street', housenumber: '12', city: 'Sydney', state: 'New South Wales' } },
  { geometry: { coordinates: [151.27, -33.89] }, properties: { name: 'Bondi Beach', city: 'Sydney', state: 'New South Wales' } },
  { geometry: {}, properties: { name: 'broken' } },
] };

describe('search url', () => {
  it('encodes the query and biases to the current position', () => {
    const u = buildSearchUrl('https://x/search', ' Bondi Beach ', { lat: -33.87, lon: 151.21 });
    expect(u).toContain('q=Bondi+Beach'); expect(u).toContain('lat=-33.87000'); expect(u).toContain('lon=151.21000'); expect(u).toContain('limit=10');
  });
  it('works without a position', () => expect(buildSearchUrl('https://x/search', 'a b')).not.toContain('lat='));
  it('only searches from 3 characters', () => { expect(worthSearching('ab')).toBe(false); expect(worthSearching(' abc ')).toBe(true); });
});
describe('photon mapping', () => {
  const r = mapPhoton(sample);
  it('skips results without coordinates', () => expect(r).toHaveLength(3));
  it('swaps lon,lat to lat,lon', () => expect(r[0].place).toMatchObject({ lat: -33.8591825, lon: 151.2131948 }));
  it('names a place with its street and suburb underneath', () => { expect(r[0].title).toBe('Bennelong Apartments'); expect(r[0].subtitle).toBe('1 Macquarie Street, Quay Quarter, Sydney, New South Wales'); });
  it('titles a plain address by number and street', () => expect(r[1].title).toBe('12 George Street'));
  it('does not repeat the title in the subtitle', () => expect(r[2].subtitle).toBe('Sydney, New South Wales'));
  it('handles junk', () => { expect(mapPhoton(null)).toEqual([]); expect(mapPhoton({})).toEqual([]); });
});

import { distanceM, formatDistance, rankByDistance, type SearchResult } from '../src/core/geocode';
const R = (title: string, lat: number, lon: number, ranked = false): SearchResult => ({ title, subtitle: '', place: { lat, lon, label: title }, ranked });
const me = { lat: -33.89, lon: 151.27 };
describe('distance', () => {
  it('Sydney CBD to Bondi is about 6 km in a straight line', () => { const d = distanceM({ lat: -33.8688, lon: 151.2093 }, me); expect(d).toBeGreaterThan(5800); expect(d).toBeLessThan(6400); });
  it('formats metres and kilometres', () => { expect(formatDistance(850)).toBe('850 m'); expect(formatDistance(854)).toBe('850 m'); expect(formatDistance(4)).toBe('10 m'); expect(formatDistance(2400)).toBe('2.4 km'); expect(formatDistance(23_400)).toBe('23 km'); });
});
describe('rankByDistance', () => {
  const list = [R('far', -37.8, 144.9), R('near', -33.891, 151.271), R('mid', -33.87, 151.2)];
  it('puts the nearest first and adds distances', () => { const r = rankByDistance(list, me); expect(r.map((x) => x.title)).toEqual(['near', 'mid', 'far']); expect(r.every((x) => typeof x.distM === 'number')).toBe(true); });
  it('with no GPS fix keeps the order and shows no distances', () => { const r = rankByDistance(list, null); expect(r.map((x) => x.title)).toEqual(['far', 'near', 'mid']); expect(r.every((x) => x.distM === undefined)).toBe(true); });
  it('equal distances keep their order', () => expect(rankByDistance([R('a', -33.9, 151.3), R('b', -33.9, 151.3)], me).map((x) => x.title)).toEqual(['a', 'b']));
  it('trusts the server order when it already ranked (exact names first)', () => { const r = rankByDistance([R('exact far', -37.8, 144.9, true), R('near', -33.891, 151.271, true)], me); expect(r.map((x) => x.title)).toEqual(['exact far', 'near']); expect(r[0].distM).toBeGreaterThan(500_000); });
  it('does not change the list it is given', () => { const copy = list.map((x) => x.title); rankByDistance(list, me); expect(list.map((x) => x.title)).toEqual(copy); });
});
describe('mapPhoton flags a server-ranked answer', () => {
  const f = (extra: object) => ({ features: [{ geometry: { coordinates: [151.2, -33.9] }, properties: { name: 'X', ...extra } }] });
  it('ranked when distance_m is present', () => { expect(mapPhoton(f({ distance_m: 120 }))[0].ranked).toBe(true); expect(mapPhoton(f({}))[0].ranked).toBe(false); });
});

describe('street found without the number', () => {
  it('says so in the subtitle', () => {
    const r = mapPhoton({ features: [{ geometry: { coordinates: [149.18, -21.16] }, properties: { name: 'Bridge Road', street: 'Bridge Road', locality: 'South Mackay', city: 'Mackay', state: 'Queensland', number_not_found: '49' } }] });
    expect(r[0].title).toBe('Bridge Road'); expect(r[0].subtitle.startsWith('No number 49 found here')).toBe(true);
  });
});

describe('note from the server', () => {
  it('shows the note above the address line', () => {
    const r = mapPhoton({ features: [{ geometry: { coordinates: [151.1, -33.7] }, properties: { housenumber: '49', street: 'Bridge Road', city: 'Hornsby', note: 'No address like that near you' } }] });
    expect(r[0].subtitle.startsWith('No address like that near you')).toBe(true);
  });
});
