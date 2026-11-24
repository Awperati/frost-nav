import { describe, it, expect } from 'vitest';
import { MAX_BYTES, MAX_RECENT, addRecent, emptyPlaces, makeSaved, parsePlaces, serializePlaces, setSlot } from '../src/core/places';

const P = (i: number, label = `Place ${i}`) => ({ lat: -33.8 - i * 0.01, lon: 151.2 + i * 0.01, label });

describe('addRecent', () => {
  it('puts the newest first', () => { let s = emptyPlaces(); s = addRecent(s, P(1)); s = addRecent(s, P(2)); expect(s.recent.map((r) => r.label)).toEqual(['Place 2', 'Place 1']); });
  it('keeps only the last 10', () => { let s = emptyPlaces(); for (let i = 0; i < 15; i++) s = addRecent(s, P(i)); expect(s.recent).toHaveLength(MAX_RECENT); expect(s.recent[0].label).toBe('Place 14'); expect(s.recent[9].label).toBe('Place 5'); });
  it('the same place again moves to the front, no duplicate', () => { let s = emptyPlaces(); s = addRecent(s, P(1)); s = addRecent(s, P(2)); s = addRecent(s, { ...P(1), lat: P(1).lat + 0.0001 }); expect(s.recent.map((r) => r.label)).toEqual(['Place 1', 'Place 2']); });
  it('the same name counts as the same place', () => { let s = addRecent(emptyPlaces(), P(1, 'Home Depot')); s = addRecent(s, { ...P(9), label: 'home depot' }); expect(s.recent).toHaveLength(1); });
  it('a place without a name is labelled with its coordinates', () => expect(makeSaved({ lat: -33.8688, lon: 151.2093 }).label).toBe('-33.8688, 151.2093'));
  it('long names are cut', () => expect(makeSaved({ lat: 1, lon: 2, label: 'x'.repeat(200) }).label).toHaveLength(60));
});
describe('home and work', () => {
  it('sets and replaces', () => { let s = setSlot(emptyPlaces(), 'home', P(1)); s = setSlot(s, 'home', P(2)); s = setSlot(s, 'work', P(3)); expect(s.home?.label).toBe('Place 2'); expect(s.work?.label).toBe('Place 3'); });
  it('does not touch the recent list', () => expect(setSlot(addRecent(emptyPlaces(), P(1)), 'home', P(2)).recent).toHaveLength(1));
});
describe('storage', () => {
  it('round-trips', () => { let s = setSlot(emptyPlaces(), 'work', P(3)); s = addRecent(s, P(1)); expect(parsePlaces(serializePlaces(s))).toEqual(s); });
  it('bad or missing data gives an empty list', () => { for (const raw of [null, undefined, '', 'not json', '{"home":5,"recent":"x"}']) expect(parsePlaces(raw)).toEqual(emptyPlaces()); });
  it('drops entries with bad coordinates', () => expect(parsePlaces(JSON.stringify({ home: { lat: 999, lon: 1, label: 'x' }, work: null, recent: [{ lat: 'a', lon: 1, label: 'y' }, { lat: 1, lon: 2, label: 'ok' }] })).recent.map((r) => r.label)).toEqual(['ok']));
  it('stays under the size limit by dropping the oldest recent places', () => {
    let s = setSlot(setSlot(emptyPlaces(), 'home', P(1, 'h'.repeat(60))), 'work', P(2, 'w'.repeat(60)));
    for (let i = 0; i < 10; i++) s = addRecent(s, P(10 + i, `${i}`.repeat(60)));
    const out = serializePlaces(s);
    expect(out.length).toBeLessThanOrEqual(MAX_BYTES);
    expect(parsePlaces(out).recent[0].label).toBe('9'.repeat(60)); // newest kept
  });
});
