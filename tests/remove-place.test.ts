import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { UNDO_MS, addRecent, emptyPlaces, makeSaved, refLabel, removePlace, serializePlaces, parsePlaces, setSlot } from '../src/core/places';

const app = readFileSync('App.tsx', 'utf8').replace(/\r\n/g, '\n');
const base = ['Mater Hospital', 'Caneland Central', 'Bridge Road'].reduce((s, l, i) => addRecent(s, { lat: -21.1 - i * 0.01, lon: 149.1 + i * 0.01, label: l }), setSlot(setSlot(emptyPlaces(), 'home', makeSaved({ lat: -21.2, lon: 149.2, label: '1 Home Street' })), 'work', makeSaved({ lat: -21.15, lon: 149.16, label: 'Depot' })));

describe('removing one saved place', () => {
  it('Home and Work become unset, and nothing else changes', () => {
    const a = removePlace(base, 'home'); expect(a.home).toBeNull(); expect(a.work).toEqual(base.work); expect(a.recent).toEqual(base.recent);
    const b = removePlace(base, 'work'); expect(b.work).toBeNull(); expect(b.home).toEqual(base.home);
    expect(removePlace(a, 'home')).toBe(a); // already unset: nothing to do
  });
  it('one recent entry goes, the others keep their order', () => {
    expect(base.recent.map((r) => r.label)).toEqual(['Bridge Road', 'Caneland Central', 'Mater Hospital']);
    const a = removePlace(base, { recent: 1 }); expect(a.recent.map((r) => r.label)).toEqual(['Bridge Road', 'Mater Hospital']); expect(a.home).toEqual(base.home);
    expect(removePlace(base, { recent: 9 })).toBe(base); expect(removePlace(base, { recent: -1 })).toBe(base);
  });
  it('the label shown on Remove and Undo', () => { expect(refLabel(base, 'home')).toBe('1 Home Street'); expect(refLabel(base, { recent: 0 })).toBe('Bridge Road'); expect(refLabel(emptyPlaces(), 'work')).toBeNull(); expect(refLabel(base, { recent: 7 })).toBeNull(); });
  it('undo puts the whole earlier state back, and a removed state survives a save and reload', () => {
    const gone = removePlace(base, { recent: 0 }); expect(parsePlaces(serializePlaces(gone)).recent).toHaveLength(2); expect(parsePlaces(serializePlaces(base))).toEqual(base);
    expect(UNDO_MS).toBeGreaterThanOrEqual(5000); expect(UNDO_MS).toBeLessThanOrEqual(10000);
  });
  it('is wired: long-press on Home/Work (set) and on a recent entry opens Remove; Undo returns the earlier state and goes after a few seconds; Clear still works', () => {
    expect(app).toContain('onLongPress={() => (places[slot] ? setPick(slot) : startSaving(slot))}'); expect(app).toContain('onLongPress={() => setPick({ recent: i })}');
    expect(app).toContain('updatePlaces((s) => removePlace(s, ref))'); expect(app).toContain('setUndo({ prev: places, label })'); expect(app).toContain('updatePlaces(() => undo.prev)');
    expect(app).toContain('setTimeout(() => setUndo(null), UNDO_MS)'); expect(app).toContain('accessibilityLabel={`Undo, put back ${undo.label}`}'); expect(app).toContain('Clear saved places');
    expect(app).toContain('hold for change or remove'); expect(app).toContain('tap to go there, hold to remove');
  });
  it('a short tap still goes there (the long-press only adds the choice)', () => { expect(app).toContain('onPress={() => slotTap(slot)}'); expect(app).toContain('onPress={() => { setPick(null); chooseDest(toPlace(r)); }}'); });
});
