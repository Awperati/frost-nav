import { describe, it, expect } from 'vitest';
import { addrKey, houseNumber, streetName, titleCase } from '../src/gnaf.ts';
import { Builder, openDb, search, type Doc } from '../src/core.ts';

describe('G-NAF fields', () => {
  it('title case', () => { expect(titleCase('ST KILDA')).toBe('St Kilda'); expect(titleCase("O'CONNELL")).toBe("O'Connell"); expect(titleCase('SMITH-JONES')).toBe('Smith-Jones'); });
  it('street names with type and suffix', () => { expect(streetName('BRIDGE', 'ROAD', '')).toBe('Bridge Road'); expect(streetName('PARKES', 'PLACE', 'W')).toBe('Parkes Place West'); expect(streetName('THE', '', '')).toBe('The'); });
  it('house numbers, suffixes and ranges', () => {
    const z = { fp: '', f: '', fs: '', lp: '', l: '', ls: '' };
    expect(houseNumber({ ...z, f: '49' })).toBe('49'); expect(houseNumber({ ...z, f: '49', fs: 'A' })).toBe('49A'); expect(houseNumber({ ...z, f: '49', l: '51' })).toBe('49-51');
  });
  it('the same address in both sources has the same key', () => expect(addrKey('49', 'Bridge Road', 'South Mackay')).toBe(addrKey('49', 'BRIDGE ROAD', 'south mackay')));
});

describe('address ranges and the same street number in two suburbs', () => {
  const d = (o: Partial<Doc>): Doc => ({ name: '', hn: '', street: '', locality: '', city: '', state: '', postcode: '', lat: -21.15, lon: 149.18, imp: 0.00005, kind: 'place:house', ...o });
  const mk = (l: Doc[]) => { const x = openDb(':memory:'); const b = new Builder(x); for (const y of l) b.add(y); b.finish(); return x; };
  it('"49 bridge road" finds 49-51 Bridge Road as an exact address', () => {
    const r = search(mk([d({ hn: '49-51', street: 'Bridge Road', locality: 'South Mackay', state: 'Queensland' })]), '49 bridge road', { lat: -21.14, lon: 149.19 });
    expect(r[0].hn).toBe('49-51'); expect(r[0].quality).toBeGreaterThanOrEqual(2);
  });
  it('the same number and street in two suburbs are both returned', () => {
    const r = search(mk([d({ hn: '12', street: 'George Street', locality: 'South Mackay' }), d({ hn: '12', street: 'George Street', locality: 'Sarina', lat: -21.4, lon: 149.2 })]), '12 george street', { lat: -21.14, lon: 149.19 }, 5);
    expect(r.map((h) => h.locality)).toEqual(['South Mackay', 'Sarina']);
  });
});
