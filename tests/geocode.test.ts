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
    expect(u).toContain('q=Bondi+Beach'); expect(u).toContain('lat=-33.87000'); expect(u).toContain('lon=151.21000'); expect(u).toContain('limit=6');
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
