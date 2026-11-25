// Overture Maps Places merged into geocode.db: what is kept, what kind it gets, and that a business is found by its name or its kind, nearest first.
import { describe, expect, it } from 'vitest';
import { NameIndex, SimilarIndex, OVERTURE_BASE_IMPORTANCE, expandStreet, importanceFor, kindFor, parseAddress, toDoc, type OvRow } from '../src/overture.ts';
import { Builder, openDb, search, type Doc } from '../src/core.ts';
import { CATEGORIES, categoryKey } from '../src/categories.ts';
import { GNAF_IMPORTANCE } from '../src/gnaf.ts';

const row = (o: Partial<OvRow> = {}): OvRow => ({ id: 'x', name: 'Mackay Psychiatry Group', cat: 'psychiatry', top: 'health_care', basic: 'psychiatry', conf: 0.51, st: null, lat: -21.1404, lon: 149.1812, addr: 'Courts Corner, 142 Nebo Rd', loc: 'Mackay', pc: '4740', reg: 'QLD', ...o });

describe('which Overture rows are kept', () => {
  it('"Mackay Psychiatry Group" (the owner\'s search) is kept, with its street, number, suburb and state', () => {
    expect(toDoc(row())).toMatchObject({ name: 'Mackay Psychiatry Group', hn: '142', street: 'Nebo Road', locality: 'Mackay', state: 'Queensland', postcode: '4740', kind: 'healthcare:psychotherapist', lat: -21.1404, lon: 149.1812 });
  });
  it('drops low-confidence, closed, nameless, pointless and suburb/park rows', () => {
    expect(toDoc(row({ conf: 0.27 }))).toBeNull(); expect(toDoc(row({ conf: null }))).toBeNull();
    expect(toDoc(row({ st: 'permanently_closed' }))).toBeNull(); expect(toDoc(row({ st: 'temporarily_closed' }))).toBeNull(); expect(toDoc(row({ st: 'open' }))).not.toBeNull();
    expect(toDoc(row({ name: '  ' }))).toBeNull(); expect(toDoc(row({ name: null }))).toBeNull(); expect(toDoc(row({ lat: undefined }))).toBeNull();
    expect(toDoc(row({ top: 'geographic_entities', cat: 'beach' }))).toBeNull(); // OpenStreetMap names towns and parks; a business must never outrank a town
  });
  it('the confidence line can be moved', () => { expect(toDoc(row({ conf: 0.3 }), 0.25)).not.toBeNull(); expect(toDoc(row({ conf: 0.45 }), 0.5)).toBeNull(); });
  it('a place with no street number still comes in, by name and suburb', () => { expect(toDoc(row({ addr: null }))).toMatchObject({ hn: '', street: '', locality: 'Mackay' }); });
  it('sits below OpenStreetMap places and above G-NAF addresses, a surer place a little higher', () => {
    expect(OVERTURE_BASE_IMPORTANCE).toBeGreaterThan(GNAF_IMPORTANCE); expect(importanceFor(0.4)).toBeLessThan(importanceFor(0.9)); expect(importanceFor(1)).toBeLessThan(0.0001); expect(importanceFor(5)).toBe(importanceFor(1));
  });
});

describe('the address in the Overture text', () => {
  it('finds the number and street in the usual shapes', () => {
    expect(parseAddress('142 Nebo Rd')).toEqual({ hn: '142', street: 'Nebo Road' });
    expect(parseAddress('Courts Corner, 142 Nebo Rd')).toEqual({ hn: '142', street: 'Nebo Road' });
    expect(parseAddress('Shop 6/67 Boundary Rd')).toEqual({ hn: '67', street: 'Boundary Road' });
    expect(parseAddress('Ste 15/73 Phillip St')).toEqual({ hn: '73', street: 'Phillip Street' });
    expect(parseAddress('34a Gordon St')).toEqual({ hn: '34A', street: 'Gordon Street' });
    expect(parseAddress('1/137 Shakespeare St')).toEqual({ hn: '137', street: 'Shakespeare Street' });
    expect(parseAddress('Rural View Dental Northern Beaches Central(coles Complex, shop 3a/10 Eimeo Rd')).toEqual({ hn: '10', street: 'Eimeo Road' });
  });
  it('gives nothing when there is no number and street', () => { for (const a of [null, undefined, '', 'Mackay', 'Courts Corner', '12']) expect(parseAddress(a)).toEqual({ hn: '', street: '' }); });
  it('writes the street the way the other sources do (last word only; "St Kilda" keeps its Saint)', () => {
    expect(expandStreet('Nebo Rd')).toBe('Nebo Road'); expect(expandStreet('St Kilda Rd')).toBe('St Kilda Road'); expect(expandStreet('Bridge Street')).toBe('Bridge Street'); expect(expandStreet('St')).toBe('St');
  });
});

describe('the kind a category gets (the words people type find it)', () => {
  const k = (c: string, top?: string) => kindFor(c, top);
  it('maps the shapes the category words look for', () => {
    expect(k('dental_clinic', 'health_care')).toBe('amenity:dentist'); expect(k('general_dentistry')).toBe('amenity:dentist'); expect(k('cosmetic_dentistry')).toBe('amenity:dentist');
    expect(k('dental_supply_store')).not.toBe('amenity:dentist'); expect(k('b2b_dental_lab')).not.toBe('amenity:dentist');
    expect(k('doctors_office', 'health_care')).toBe('amenity:doctors'); expect(k('urgent_care_clinic', 'health_care')).toBe('amenity:doctors'); expect(k('pediatric_clinic', 'health_care')).toBe('amenity:clinic');
    expect(k('cannabis_clinic', 'health_care')).not.toBe('amenity:clinic');
    expect(k('psychiatry')).toBe('healthcare:psychotherapist'); expect(k('psychology')).toBe('healthcare:psychotherapist'); expect(k('psychic_advising')).not.toBe('healthcare:psychotherapist');
    expect(k('gas_station')).toBe('amenity:fuel'); expect(k('pharmacy')).toBe('amenity:pharmacy'); expect(k('hospital')).toBe('amenity:hospital'); expect(k('atm')).toBe('amenity:atm');
    expect(k('coffee_shop')).toBe('amenity:cafe'); expect(k('thai_restaurant')).toBe('amenity:restaurant'); expect(k('supermarket')).toBe('shop:supermarket'); expect(k('post_office')).toBe('amenity:post_office');
  });
  it('anything else keeps its own name: shop: for shopping, amenity: for the rest; never a kind that outranks towns', () => {
    expect(k('clothing_store', 'shopping')).toBe('shop:clothing_store'); expect(k('electrician', 'services_and_business')).toBe('amenity:electrician'); expect(k(null)).toBe('amenity:place');
    for (const c of ['beach', 'park', 'x', 'city']) expect(k(c, 'shopping')).not.toMatch(/^(place|boundary|natural|aeroway|railway|highway):/);
  });
  it('every kind the dentist/doctor/psychiatrist words look for can be produced from Overture', () => {
    const produced = new Set(['dental_clinic', 'doctors_office', 'psychiatry', 'pediatric_clinic'].map((c) => kindFor(c, 'health_care')));
    for (const w of ['dentist', 'doctor', 'psychiatrist', 'psychologist']) expect(CATEGORIES[w].some((x) => produced.has(x)), w).toBe(true);
  });
});

describe('the same place from two sources is added once', () => {
  it('same name within about 250 m is a duplicate; other name, or 2 km away, is not', () => {
    const n = new NameIndex(); n.add("Woolworths", -21.14, 149.19);
    expect(n.has('WOOLWORTHS', -21.1412, 149.1915)).toBe(true); expect(n.has('Woolworths', -21.16, 149.19)).toBe(false); expect(n.has('Coles', -21.14, 149.19)).toBe(false); expect(n.has('', -21.14, 149.19)).toBe(false);
  });
  it('sees across a cell edge', () => { const n = new NameIndex(); n.add('Bunnings', -21.14, 149.19); expect(n.has('Bunnings', -21.1424, 149.1924)).toBe(true); });
});

describe('searching with the new rows', () => {
  const home = { lat: -21.1405, lon: 149.182 };
  const d = (o: Partial<Doc>): Doc => ({ name: '', hn: '', street: '', locality: '', city: '', state: '', postcode: '', lat: -21.14, lon: 149.18, imp: 0.00007, kind: 'amenity:x', ...o });
  const docs: Doc[] = [
    d({ name: 'Mackay', kind: 'place:city', imp: 0.4, lat: -21.14, lon: 149.19 }),
    d({ ...toDoc(row())! }),
    d({ ...toDoc(row({ name: 'Mackay Psychiatry Group', lat: -37.8, lon: 144.9, loc: 'Melbourne', reg: 'VIC', addr: '1 Collins St' }))! }),
    d({ ...toDoc(row({ name: 'Arch Dental', cat: 'dental_clinic', conf: 1, addr: '1/137 Shakespeare St', lat: -21.1396, lon: 149.1859 }))! }),
    d({ ...toDoc(row({ name: 'Plaza Dental', cat: 'dental_clinic', conf: 1, addr: 'Ste 15/73 Phillip St', lat: -21.1412, lon: 149.1857 }))! }),
    d({ ...toDoc(row({ name: 'Sydney Dental', cat: 'dental_clinic', conf: 1, addr: '5 George St', lat: -33.87, lon: 151.2, loc: 'Sydney', reg: 'NSW' }))! }),
    d({ ...toDoc(row({ name: 'Dentist Joes', cat: 'dental_clinic', conf: 1, addr: '9 Far St', lat: -33.0, lon: 151.0, loc: 'Newcastle', reg: 'NSW' }))! }),
  ];
  const db = openDb(':memory:'); { const b = new Builder(db); for (const x of docs) b.add(x); b.finish(); }
  it('"Mackay Psychiatry Group" is found, and the one near you comes before the same name far away', () => {
    const r = search(db, 'Mackay Psychiatry Group', home);
    expect(r.length).toBeGreaterThanOrEqual(2); expect(r[0]).toMatchObject({ name: 'Mackay Psychiatry Group', street: 'Nebo Road', locality: 'Mackay' }); expect(r[1].locality).toBe('Melbourne');
  });
  it('found while typing the name unfinished, or with the suburb', () => {
    expect(search(db, 'mackay psychiatry gro', home)[0].name).toBe('Mackay Psychiatry Group');
    expect(search(db, 'psychiatry group nebo road', home)[0].name).toBe('Mackay Psychiatry Group');
  });
  it('"dentist" lists the nearest dentists first (Arch, Plaza), far ones after, and an exact name that merely contains the word does not jump the queue', () => {
    const r = search(db, 'dentist', home, 6);
    expect(r.slice(0, 2).map((h) => h.name).sort()).toEqual(['Arch Dental', 'Plaza Dental']); expect(r.map((h) => h.name).indexOf('Sydney Dental')).toBeGreaterThan(1);
  });
  it('the exact name near you is first for a business name', () => {
    const r = search(db, 'arch dental', home); expect(r[0].name).toBe('Arch Dental'); expect(r[0].hn).toBe('137');
  });
  it('"psychiatrist" and "psychologist" are category words now', () => { expect(search(db, 'psychiatrist', home, 3)[0].name).toBe('Mackay Psychiatry Group'); });
});

describe('Overture "hospital" is only a hospital when it is called one', () => {
  it('aged care, surgeries and shopping precincts filed as hospital are not found by "hospital"', () => {
    expect(kindFor('hospital', 'health_care', 'Mackay Base Hospital')).toBe('amenity:hospital'); expect(kindFor('hospital', 'health_care', 'Mater Private Hospital Mackay')).toBe('amenity:hospital');
    expect(kindFor('hospital', 'health_care', 'Mackay City and Waterfront')).not.toBe('amenity:hospital'); expect(kindFor('hospital', 'health_care', 'Blue Care')).not.toBe('amenity:hospital');
    expect(kindFor('hospital', 'health_care', 'Pacific Plastic Surgery')).toBe('amenity:clinic'); expect(kindFor('hospital', 'health_care', 'Mackay Day Surgery')).toBe('amenity:clinic');
  });
  it('the whole row gets it', () => { expect(toDoc(row({ name: 'Level one Healthpoint Pharmacy Bldg', cat: 'hospital', conf: 0.56 }))!.kind).not.toBe('amenity:hospital'); expect(toDoc(row({ name: 'Mackay Base Hospital', cat: 'hospital', conf: 0.99 }))!.kind).toBe('amenity:hospital'); });
});

describe('the same business under two names (found by spot-checking Cairns and Port Hedland)', () => {
  const dup = (a: [string, string], b: [string, string]) => { const x = new SimilarIndex(); x.add(a[0], a[1], -16.9, 145.77); return x.has(b[0], b[1], -16.9004, 145.7703); };
  it('merges spellings and longer names of one place', () => {
    expect(dup(['Cairns GP Superclinic', 'amenity:clinic'], ['Cairns GP Super Clinic', 'amenity:doctors'])).toBe(true);
    expect(dup(['Ramsay Pharmacy', 'shop:chemist'], ['Ramsay Pharmacy Cairns Medical Centre', 'amenity:pharmacy'])).toBe(true);
    expect(dup(['TerryWhite Chemmart McLeod St', 'amenity:pharmacy'], ['Calanna TerryWhite Chemmart', 'amenity:pharmacy'])).toBe(true);
  });
  it('keeps two different dentists, two different kinds, and places far apart', () => {
    expect(dup(['National Dental Care', 'amenity:dentist'], ['Advanced Dental Care', 'amenity:dentist'])).toBe(false);
    expect(dup(['Smith Dental', 'amenity:dentist'], ['Jones Dental', 'amenity:dentist'])).toBe(false);
    expect(dup(['Arch Dental', 'amenity:dentist'], ['Arch Dental', 'amenity:pharmacy'])).toBe(false);
    const x = new SimilarIndex(); x.add('Ramsay Pharmacy', 'amenity:pharmacy', -16.9, 145.77); expect(x.has('Ramsay Pharmacy', 'amenity:pharmacy', -16.95, 145.77)).toBe(false);
  });
  it('a name of only generic words matches nothing', () => { expect(dup(['Dental Care', 'amenity:dentist'], ['The Dental Clinic', 'amenity:dentist'])).toBe(false); });
});

describe('a typed category word that is a little off still means the category', () => {
  it('finishes or fixes one word', () => {
    expect(categoryKey('dentist')).toBe('dentist'); expect(categoryKey('dentis')).toBe('dentist'); expect(categoryKey('pharmacey')).toBe('pharmacy'); expect(categoryKey('pharma')).toBe('pharmacy');
    expect(categoryKey('dentst')).toBe('dentist'); expect(categoryKey('hospit')).toBe('hospital'); expect(categoryKey('petrl')).toBeNull();
  });
  it('never guesses a short or ordinary word', () => {
    for (const w of ['den', 'park', 'super', 'banks', 'cafes', 'mackay', 'bridge', 'smith', 'woolworths']) expect(categoryKey(w), w).toBeNull();
  });
  it('"dentis" and "pharmacey" near Mackay list the nearest ones', () => {
    const d = (o: Partial<Doc>): Doc => ({ name: '', hn: '', street: '', locality: '', city: '', state: '', postcode: '', lat: -21.14, lon: 149.18, imp: 0.00007, kind: 'amenity:x', ...o });
    const db = openDb(':memory:'); const b = new Builder(db);
    b.add(d({ name: 'Arch Dental', kind: 'amenity:dentist', lat: -21.1396, lon: 149.1859 })); b.add(d({ name: 'Far Dental', kind: 'amenity:dentist', lat: -33.87, lon: 151.2 })); b.add(d({ name: 'Good Price Pharmacy', kind: 'amenity:pharmacy', lat: -21.14, lon: 149.19 })); b.finish();
    const near = { lat: -21.14, lon: 149.19 };
    expect(search(db, 'dentis', near, 3)[0].name).toBe('Arch Dental'); expect(search(db, 'pharmacey', near, 3)[0].name).toBe('Good Price Pharmacy');
  });
});
