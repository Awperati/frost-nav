import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { CORRECTION_TAG, DIRECTIONS, MAX_CORRECTIONS, MAX_MOVE_M, addressKey, applyCorrection, canMove, distanceM, emptyCorrections, keyOf, moveLabel, nudge, parseCorrections, resetCorrection, serializeCorrections, setCorrection } from '../src/core/corrections';
import { makeTrip, parseTrip, serializeTrip } from '../src/core/trip';
import { mapPhoton } from '../src/core/geocode';
import { buildRouteRequest } from '../src/core/valhalla';
import { destinationMarker } from '../src/core/marker';

const hit = { geometry: { coordinates: [149.19018121, -21.16382192] }, properties: { housenumber: '49', street: 'Bridge Road', locality: 'South Mackay' } };
const addr = mapPhoton({ features: [hit] })[0].place; // 49 Bridge Road at its G-NAF point
const house = { lat: -21.16382192, lon: 149.19018121 + 0.00023 }; // the real house: about 24 m east, towards 47
const T = 1_700_000_000_000;

describe('the key', () => {
  it('is the address text, normalised, with the original point to about 10 m', () => {
    expect(keyOf(addr)).toBe('49 bridge road|-21.1638|149.1902');
    expect(addressKey('  49  BRIDGE-road ', -21.16382192, 149.19018121)).toBe(keyOf(addr));
  });
  it('is the same after the pin was moved (it uses the original point)', () => {
    const moved = setCorrection(emptyCorrections(), addr, house.lat, house.lon, T);
    expect(keyOf(applyCorrection(addr, moved))).toBe(keyOf(addr));
  });
  it('differs for another address with the same words elsewhere', () => expect(addressKey('49 Bridge Road', -33.79, 151.11)).not.toBe(keyOf(addr)));
  it('only numbered addresses (with a street) can be corrected', () => {
    expect(keyOf({ lat: 1, lon: 2, label: 'Mater Hospital' })).toBeNull();
    expect(canMove({ lat: 1, lon: 2, label: 'Mater Hospital' }, 1.0001, 2)).toBe(false);
  });
});

describe('saving, using and undoing a correction', () => {
  const s1 = setCorrection(emptyCorrections(), addr, house.lat, house.lon, T);
  it('stores the moved point and where it was', () => expect(s1.items).toEqual([{ key: keyOf(addr), lat: house.lat, lon: house.lon, origLat: addr.lat, origLon: addr.lon, label: '49 Bridge Road', savedAt: T }]));
  it('a later search result for the same address comes back at the corrected point, tagged, original kept', () => {
    const again = applyCorrection(mapPhoton({ features: [hit] })[0].place, s1);
    expect(again).toMatchObject({ lat: house.lat, lon: house.lon, corrected: true, orig: { lat: addr.lat, lon: addr.lon }, street: 'Bridge Road' });
  });
  it('another address is not touched', () => {
    const other = mapPhoton({ features: [{ geometry: { coordinates: [149.19, -21.2] }, properties: { housenumber: '12', street: 'Bridge Road' } }] })[0].place;
    expect(applyCorrection(other, s1)).toBe(other);
  });
  it('moving it again replaces the correction (one per address)', () => {
    const s2 = setCorrection(s1, applyCorrection(addr, s1), house.lat, house.lon + 0.0001, T + 1);
    expect(s2.items).toHaveLength(1); expect(s2.items[0].lon).toBeCloseTo(house.lon + 0.0001, 8); expect(s2.items[0].origLon).toBe(addr.lon);
  });
  it('reset puts the address back where the data had it, and forgets the correction', () => {
    const s0 = resetCorrection(s1, addr); expect(s0.items).toEqual([]);
    const back = applyCorrection(applyCorrection(addr, s1), s0);
    expect(back.lat).toBe(addr.lat); expect(back.lon).toBe(addr.lon); expect(back.corrected).toBeUndefined();
    expect(resetCorrection(emptyCorrections(), addr)).toEqual(emptyCorrections());
  });
  it('refuses a move far from the address (another suburb) or a broken point', () => {
    expect(canMove(addr, addr.lat, addr.lon + 0.01)).toBe(false); expect(setCorrection(emptyCorrections(), addr, NaN, 1, T).items).toEqual([]);
    expect(distanceM(addr.lat, addr.lon, house.lat, house.lon)).toBeLessThan(MAX_MOVE_M); expect(canMove(addr, house.lat, house.lon)).toBe(true);
    const edge = nudge(addr.lat, addr.lon, MAX_MOVE_M + 20, 0); expect(canMove(addr, edge.lat, edge.lon)).toBe(false);
  });
  it('keeps at most the newest few', () => {
    let s = emptyCorrections();
    for (let i = 0; i < MAX_CORRECTIONS + 5; i++) s = setCorrection(s, { ...addr, label: `${i + 1} Bridge Road` }, addr.lat + 0.0001, addr.lon, T + i);
    expect(s.items).toHaveLength(MAX_CORRECTIONS); expect(s.items[0].label).toBe(`${MAX_CORRECTIONS + 5} Bridge Road`);
  });
});

describe('storage', () => {
  const s1 = setCorrection(emptyCorrections(), addr, house.lat, house.lon, T);
  it('round-trips', () => expect(parseCorrections(serializeCorrections(s1))).toEqual(s1));
  it('junk gives an empty list, bad rows are dropped', () => {
    for (const raw of [null, undefined, '', 'x', '{}', '{"v":2,"items":[]}', '{"v":1,"items":5}']) expect(parseCorrections(raw as never)).toEqual(emptyCorrections());
    const mixed = JSON.stringify({ v: 1, items: [s1.items[0], { key: 'k', lat: 'a' }, null, { ...s1.items[0], lat: 999 }] });
    expect(parseCorrections(mixed).items).toHaveLength(1);
  });
});

describe('routing to a corrected address', () => {
  const fixed = applyCorrection(addr, setCorrection(emptyCorrections(), addr, house.lat, house.lon, T));
  it('the route is asked for the corrected point, with the same options as before', () => {
    expect((buildRouteRequest([{ lat: -21.14, lon: 149.18 }, fixed], 'drive').locations as any[])[1]).toEqual({ lat: house.lat, lon: house.lon, type: 'break' });
    expect((buildRouteRequest([{ lat: -21.14, lon: 149.18 }, fixed], 'walk').locations as any[])[1].search_filter).toEqual({ min_road_class: 'residential' });
  });
  it('the pin keeps its house number and sits at the route end, which now is in front of the corrected point', () => {
    const end: [number, number] = [house.lon, house.lat + 0.0003];
    expect(destinationMarker([[149.18, -21.14], end], fixed)).toEqual({ lat: end[1], lon: end[0], text: '49' });
  });
});

describe('a trip resumed after the app was killed', () => {
  const s1 = setCorrection(emptyCorrections(), addr, house.lat, house.lon, T);
  const fixed = applyCorrection(addr, s1);
  it('keeps where the address data had the point, so the pin can still be corrected', () => {
    const back = parseTrip(serializeTrip(makeTrip('drive', fixed, 1000)), 2000)!.dest;
    expect(back).toMatchObject({ corrected: true, street: 'Bridge Road' }); expect(back.lat).toBeCloseTo(house.lat, 6); expect(back.orig!.lon).toBeCloseTo(addr.lon, 6); // saved to about 10 cm
    expect(keyOf(back)).toBe(keyOf(addr));
  });
  it('a nudge after the resume replaces the correction instead of adding a second one', () => {
    const back = parseTrip(serializeTrip(makeTrip('drive', fixed, 1000)), 2000)!.dest;
    const n = nudge(back.lat, back.lon, 10, 0), s2 = setCorrection(s1, back, n.lat, n.lon, T + 5);
    expect(s2.items).toHaveLength(1); expect(s2.items[0].origLat).toBeCloseTo(addr.lat, 6); expect(s2.items[0].lon).toBeCloseTo(n.lon, 8);
  });
  it('a plain trip has no extra fields, and a broken orig is refused', () => {
    expect(makeTrip('drive', addr, 1).dest).toEqual({ lat: Math.round(addr.lat * 1e6) / 1e6, lon: Math.round(addr.lon * 1e6) / 1e6, label: '49 Bridge Road', street: 'Bridge Road' });
    const t = makeTrip('drive', fixed, 1); expect(parseTrip(JSON.stringify({ ...t, dest: { ...t.dest, orig: { lat: 'x', lon: 1 } } }), 2)).toBeNull();
  });
});

describe('the arrow buttons', () => {
  it('move the point by metres in a compass direction', () => {
    const n = nudge(-21.1638, 149.19, 0, 20); expect(distanceM(-21.1638, 149.19, n.lat, n.lon)).toBeCloseTo(20, 0); expect(n.lat).toBeGreaterThan(-21.1638);
    const e = nudge(-21.1638, 149.19, 20, 0); expect(distanceM(-21.1638, 149.19, e.lat, e.lon)).toBeCloseTo(20, 0); expect(e.lon).toBeGreaterThan(149.19);
    expect(DIRECTIONS.map((d) => d.id)).toEqual(['north', 'south', 'east', 'west']);
  });
  it('are said in words', () => expect(moveLabel('East', 20)).toBe('Move pin 20 metres east'));
});

describe('the screen', () => {
  const app = readFileSync('App.tsx', 'utf8').replace(/\r\n/g, '\n');
  it('offers "Wrong spot? Move pin" during a trip to a numbered address, with a screen-reader label and reset', () => {
    expect(app).toContain('accessibilityLabel="Wrong spot? Move pin"'); expect(app).toContain('navigating && !!dest?.street'); expect(app).toContain('Reset pin'); expect(app).toContain('moveLabel(d.label, moveStep)');
  });
  it('offers to save where you stand after arriving', () => { expect(app).toContain('Wrong spot? Save here'); expect(app).toContain('canMove(arrivedCard.place, pos.lat, pos.lon)'); });
  it('uses corrections for search results and chosen places, and tags them', () => {
    expect(app).toContain('setResults(withCorrections(r))'); expect(app).toContain('setDest(applyCorrection(p, corrRef.current))'); expect(app).toContain('{CORRECTION_TAG}'); expect(CORRECTION_TAG).toBe('Your correction');
  });
  it('can be wiped from the menu', () => expect(app).toContain('Clear my pin corrections'));
  it('stays on the phone: the store only uses the encrypted store, no network', () => {
    const st = readFileSync('src/correctionsStore.ts', 'utf8'); expect(st).toContain('expo-secure-store'); expect(st).not.toMatch(/fetch\(|XMLHttpRequest|http/);
  });
});
