// Found by the regional spot-check on the places index: "ballarat" gave the railway station above the city, "Blooms The Chemist" showed twice,
// and "psychiatrist" listed psychologists above psychiatry places. Also: numbered searches never looked near you first (a lost backslash).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Builder, openDb, search, type Doc } from '../src/core.ts';
import { SPECIALIST_KM, categoryRank, oncePerPlace } from '../src/categories.ts';

const d = (o: Partial<Doc>): Doc => ({ name: '', hn: '', street: '', locality: '', city: '', state: '', postcode: '', lat: -37.56, lon: 143.85, imp: 0.0001, kind: 'amenity:x', ...o });
const mk = (docs: Doc[]) => { const db = openDb(':memory:'); const b = new Builder(db); for (const x of docs) b.add(x); b.finish(); return db; };

describe('a town typed by name', () => {
  const near = { lat: -37.56, lon: 143.85 };
  const db = mk([
    d({ name: 'Ballarat', kind: 'railway:station', street: 'Lydiard Street', lat: -37.5589, lon: 143.8591, imp: 0.3 }),
    d({ name: 'Ballarat', kind: 'place:city', lat: -37.5623, lon: 143.8605, imp: 0.5 }),
    d({ name: 'Ballarat', kind: 'amenity:school', lat: -37.9, lon: 144.4 }),
  ]);
  it('comes above its own railway station, which comes next', () => { expect(search(db, 'ballarat', near).slice(0, 2).map((h) => h.kind)).toEqual(['place:city', 'railway:station']); });
  it('a station of that name far from the town is not pushed under it by this', () => {
    const far = mk([d({ name: 'Linton', kind: 'railway:station', lat: -37.56, lon: 143.86 }), d({ name: 'Linton', kind: 'place:town', lat: -37.9, lon: 143.56 })]);
    expect(search(far, 'linton', near)[0].kind).toBe('railway:station');
  });
});

describe('one place filed twice', () => {
  const near = { lat: -42.88, lon: 147.33 };
  const twice = [d({ name: 'Blooms The Chemist', kind: 'shop:chemist', lat: -42.8799, lon: 147.3267 }), d({ name: 'Blooms The Chemist', kind: 'amenity:pharmacy', lat: -42.8799, lon: 147.3267, city: 'Hobart' }), d({ name: 'Blooms The Chemist', kind: 'amenity:pharmacy', lat: -42.86, lon: 147.30, city: 'Moonah' })];
  it('is listed once by "pharmacy" and "chemist"; the other branch stays', () => {
    const db = mk(twice);
    for (const q of ['pharmacy', 'chemist']) expect(search(db, q, near, 5).filter((h) => h.name === 'Blooms The Chemist'), q).toHaveLength(2);
  });
  it('places without a name are never merged', () => { expect(oncePerPlace([{ name: '', lat: 1, lon: 1 }, { name: '', lat: 1, lon: 1 }])).toHaveLength(2); });
});

describe('"psychiatrist" puts places that say psychiatry first, without leaving the category', () => {
  const near = { lat: -21.14, lon: 149.19 };
  const p = (name: string, lat: number, lon: number, kind = 'healthcare:psychotherapist') => d({ name, kind, lat, lon });
  const db = mk([
    p('Insight Psychology Mackay', -21.1405, 149.1895), p('Vivid Mental Health', -21.142, 149.186), p('Perception Psychology', -21.143, 149.184), p('Habitude', -21.144, 149.188), p('Advanced Therapy Mackay', -21.145, 149.183),
    p('Mind Care A', -21.146, 149.182), p('Mind Care B', -21.147, 149.181), p('Mind Care C', -21.148, 149.18), p('Mind Care D', -21.149, 149.179), p('Mind Care E', -21.15, 149.178), p('Mind Care F', -21.151, 149.177),
    p('Mackay Psychiatry Group', -21.12, 149.17), p('Walkerston Psychiatrist Rooms', -21.16, 149.07), p('Sydney Psychiatry', -33.87, 151.2),
  ]);
  it('nearest psychiatry places first, then the psychologists, nearest first', () => {
    const r = search(db, 'psychiatrist', near, 5).map((h) => h.name);
    expect(r.slice(0, 2)).toEqual(['Mackay Psychiatry Group', 'Walkerston Psychiatrist Rooms']); expect(r[2]).toBe('Insight Psychology Mackay');
  });
  it('with the town typed too', () => { expect(search(db, 'psychiatrist Mackay', near, 3)[0].name).toBe('Mackay Psychiatry Group'); });
  it('"psychologist" keeps plain nearest-first', () => { expect(search(db, 'psychologist', near, 1)[0].name).toBe('Insight Psychology Mackay'); });
  it('one beyond the limit does not jump the queue', () => {
    expect(categoryRank(['psychiatrist'], { name: 'Sydney Psychiatry', kind: 'healthcare:psychotherapist', distKm: SPECIALIST_KM + 1 })).toBe(1);
    expect(categoryRank(['psychiatrist'], { name: 'X', kind: 'healthcare:psychiatrist', distKm: 3 })).toBe(0);
    expect(categoryRank(['dentist'], { name: 'Psychiatry', kind: 'healthcare:psychotherapist', distKm: 1 })).toBe(1);
  });
});

describe('a typed house number', () => {
  it('is recognised as a number, so the search looks near you first', () => {
    expect(readFileSync(new URL('../src/core.ts', import.meta.url), 'utf8')).toContain(String.raw`const numbered = toks.some((t) => /^\d+[a-z]?$/.test(t));`);
  });
  it('near and far answers stay the same', () => {
    const db = mk([d({ hn: '49', street: 'Bridge Road', locality: 'South Mackay', lat: -21.16, lon: 149.19, kind: 'place:house' }), d({ hn: '49', street: 'Bridge Road', locality: 'Hornsby', lat: -33.7, lon: 151.1, kind: 'place:house' })]);
    expect(search(db, '49 bridge road', { lat: -21.14, lon: 149.19 })[0].locality).toBe('South Mackay');
    expect(search(db, '49 bridge road', { lat: -33.8, lon: 151.1 })[0].locality).toBe('Hornsby');
  });
});

describe('found by the sweep of 33 small towns', () => {
  const near = { lat: -30.51, lon: 151.67 };
  const e = (o: Partial<Doc>): Doc => d({ lat: -30.5101, lon: 151.6701, ...o });
  it('"mechanic" and "vet" list the nearest ones, not a far place named exactly that', () => {
    const db = mk([e({ name: 'Mechanic', kind: 'amenity:automotive_repair', lat: -16.9, lon: 145.7 }), e({ name: 'Highland Motors', kind: 'amenity:automotive_repair' }), e({ name: 'Armidale Veterinary Hospital', kind: 'amenity:veterinarian' }), e({ name: 'Vetiver Street', street: 'Vetiver Street', kind: 'highway:residential', lat: -20, lon: 148 })]);
    expect(search(db, 'mechanic', near)[0].name).toBe('Highland Motors'); expect(search(db, 'vet', near)[0].name).toBe('Armidale Veterinary Hospital');
  });
  it('a house number that exists nowhere gives the street near you first, saying the number was not found', () => {
    const db = mk([e({ name: 'Beardy Barber Shop', street: 'Marsh Street', hn: '90', kind: 'amenity:barber', lat: -30.51, lon: 151.67 }), e({ name: 'Best & Less', street: 'Beardy Street', hn: '115', kind: 'shop:clothing_store' }), e({ name: 'Beardy Street', street: 'Beardy Street', kind: 'highway:residential', lat: -30.512, lon: 151.668 })]);
    const r = search(db, '10 Beardy Street', near);
    expect(r[0]).toMatchObject({ name: 'Beardy Street', missingNumber: '10' });
  });
  it('the same typed from far away gives the street too, not shops on it; a number that does exist somewhere still wins', () => {
    const docs = [e({ name: 'Burger Bar', street: 'Beardy Street', hn: '110', kind: 'amenity:restaurant', imp: 0.5 }), e({ name: 'Beardy Street', street: 'Beardy Street', kind: 'highway:residential', lat: -30.512, lon: 151.668 })];
    const sydney = { lat: -33.87, lon: 151.21 };
    expect(search(mk(docs), '10 Beardy Street', sydney)[0]).toMatchObject({ name: 'Beardy Street', missingNumber: '10' });
    expect(search(mk([...docs, e({ hn: '10', street: 'Beardy Street', kind: 'place:house' })]), '10 Beardy Street', sydney)[0]).toMatchObject({ hn: '10', street: 'Beardy Street' });
  });
});

describe('a remote place with more of the kind in the country than one query reads', () => {
  it('still lists the nearest first (Weipa "vet": the one 4 km away was cut for ones 2000 km south)', () => {
    const weipa = { lat: -12.63, lon: 141.88 };
    const south = Array.from({ length: 2100 }, (_, i) => d({ name: `South Vet ${i}`, kind: 'amenity:veterinary', lat: -34 + (i % 100) / 1000, lon: 146 + i / 10000 }));
    const db = mk([...south, d({ name: 'Weipa Vets', kind: 'amenity:veterinary', lat: -12.66, lon: 141.87 })]);
    expect(search(db, 'vet', weipa, 5)[0].name).toBe('Weipa Vets');
  });
});

describe('a category word with a full list does not also search every name (cold "dentist" took 660 ms on the Pi, the category list alone 180 ms)', () => {
  const near = { lat: -21.14, lon: 149.19 };
  const docs = Array.from({ length: 8 }, (_, i) => d({ name: `Smile ${i}`, kind: 'amenity:dentist', lat: -21.14 - i / 1000, lon: 149.19 }));
  const spy = (db: ReturnType<typeof mk>) => { const sql: string[] = [], real = db.prepare.bind(db); db.prepare = ((s: string) => { sql.push(s); return real(s); }) as typeof db.prepare; return () => sql.filter((s) => s.includes('fts MATCH')).length; };
  it('"dentist" and "dentist mackay": same list, no text search', () => {
    const db = mk(docs.map((x) => ({ ...x, city: 'Mackay' }))), searched = spy(db);
    for (const q of ['dentist', 'dentist mackay']) expect(search(db, q, near).map((h) => h.name), q).toEqual(['Smile 0', 'Smile 1', 'Smile 2', 'Smile 3', 'Smile 4', 'Smile 5']);
    expect(searched()).toBe(0);
  });
  it('a short list is still filled up from the names', () => {
    const db = mk([...docs.slice(0, 2), d({ name: 'Dentist Creek', kind: 'waterway:stream', lat: -21.3, lon: 149.2 })]), searched = spy(db);
    expect(search(db, 'dentist', near).map((h) => h.name)).toContain('Dentist Creek');
    expect(searched()).toBeGreaterThan(0);
  });
});
