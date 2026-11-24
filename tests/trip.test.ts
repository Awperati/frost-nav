import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TRIP_MAX_AGE_MS, makeTrip, parseTrip, resumeText, serializeTrip } from '../src/core/trip';

const NOW = 1_800_000_000_000;
const mater = { lat: -21.1398765432, lon: 149.1666123456, label: 'Mater Misericordiae Hospital' };

describe('the saved trip', () => {
  it('round-trips the mode, the place and the time, with coordinates rounded to 6 places', () => {
    const t = makeTrip('walk', mater, NOW); expect(t.dest.lat).toBe(-21.139877); expect(t.dest.lon).toBe(149.166612);
    expect(parseTrip(serializeTrip(t), NOW + 1000)).toEqual(t);
  });
  it('stays small enough for the encrypted store (under 1 KB even with a long label)', () => {
    expect(serializeTrip(makeTrip('drive', { ...mater, label: 'x'.repeat(500) }, NOW)).length).toBeLessThan(1000);
  });
  it('a place with no name still resumes, in plain words', () => {
    const t = makeTrip('drive', { lat: 1, lon: 2 }, NOW); expect(t.dest.label).toBeUndefined(); expect(resumeText(t)).toBe('Resume your trip to your destination?');
    expect(resumeText(makeTrip('drive', mater, NOW))).toBe('Resume your trip to Mater Misericordiae Hospital?');
  });
  it('is not offered when it is older than 6 hours, but is at 5 h 59 min', () => {
    const raw = serializeTrip(makeTrip('drive', mater, NOW));
    expect(parseTrip(raw, NOW + TRIP_MAX_AGE_MS - 60_000)).not.toBeNull(); expect(parseTrip(raw, NOW + TRIP_MAX_AGE_MS + 1)).toBeNull();
  });
  it('is not offered when its time is in the future (a wrong clock)', () => expect(parseTrip(serializeTrip(makeTrip('drive', mater, NOW + 3_600_000)), NOW)).toBeNull());
  it('broken, empty or foreign values mean no offer, never a crash', () => {
    for (const raw of [null, undefined, '', '{not json', '[]', 'null', '{}', '{"v":2}', JSON.stringify({ v: 1, mode: 'fly', dest: { lat: 1, lon: 2 }, savedAt: NOW }),
      JSON.stringify({ v: 1, mode: 'drive', dest: { lat: 'x', lon: 2 }, savedAt: NOW }), JSON.stringify({ v: 1, mode: 'drive', dest: { lat: 91, lon: 2 }, savedAt: NOW }),
      JSON.stringify({ v: 1, mode: 'drive', dest: { lat: 1, lon: 181 }, savedAt: NOW }), JSON.stringify({ v: 1, mode: 'drive', dest: { lat: 1, lon: 2, label: 5 }, savedAt: NOW }),
      JSON.stringify({ v: 1, mode: 'drive', dest: { lat: 1, lon: 2 } })]) expect(parseTrip(raw as string, NOW), String(raw)).toBeNull();
  });
});

const store = new Map<string, string>();
const secure = vi.hoisted(() => ({ getItemAsync: vi.fn(), setItemAsync: vi.fn(), deleteItemAsync: vi.fn() }));
vi.mock('expo-secure-store', () => secure);
import { clearTrip, loadTrip, saveTrip } from '../src/tripStore';

describe('the trip store (encrypted store on the phone)', () => {
  beforeEach(() => {
    store.clear();
    secure.getItemAsync.mockReset().mockImplementation(async (k: string) => store.get(k) ?? null);
    secure.setItemAsync.mockReset().mockImplementation(async (k: string, v: string) => { store.set(k, v); });
    secure.deleteItemAsync.mockReset().mockImplementation(async (k: string) => { store.delete(k); });
  });
  it('a trip saved before a kill is there when the app starts again', async () => {
    await saveTrip(makeTrip('drive', mater, NOW)); const t = await loadTrip(NOW + 600_000);
    expect(t?.mode).toBe('drive'); expect(t?.dest.label).toBe('Mater Misericordiae Hospital');
  });
  it('a trip that ended is gone', async () => { await saveTrip(makeTrip('drive', mater, NOW)); await clearTrip(); expect(await loadTrip(NOW)).toBeNull(); });
  it('the newest trip replaces the old one', async () => {
    await saveTrip(makeTrip('drive', mater, NOW)); await saveTrip(makeTrip('run', { lat: 3, lon: 4, label: 'Loop' }, NOW + 1)); expect((await loadTrip(NOW + 2))?.mode).toBe('run');
  });
  it('a locked key store means no offer and no crash, when reading, writing or clearing', async () => {
    secure.getItemAsync.mockRejectedValueOnce(new Error('keystore')); expect(await loadTrip(NOW)).toBeNull();
    secure.setItemAsync.mockRejectedValueOnce(new Error('keystore')); await expect(saveTrip(makeTrip('drive', mater, NOW))).resolves.toBeUndefined();
    secure.deleteItemAsync.mockRejectedValueOnce(new Error('keystore')); await expect(clearTrip()).resolves.toBeUndefined();
  });
});

describe('the app wires it up', () => {
  const app = readFileSync(join(process.cwd(), 'App.tsx'), 'utf8');
  it('looks for a saved trip when it starts, and keeps an offer that is already there', () => expect(app).toContain('loadTrip().then((t) => setResume((cur) => cur ?? t))'));
  it('saves the trip whenever a route is set (a new trip, a reroute, a loop)', () => expect(app).toMatch(/if \(route\) \{[^}]*saveTrip\(makeTrip\(mode, dest \?\? route\.target/));
  it('forgets it when the trip ends by End, by arrival or when you say no thanks', () => { expect(app.match(/clearTrip\(\)/g)?.length).toBeGreaterThanOrEqual(3); });
  it('offers the resume only when no trip or destination is on the screen, and resumes from where you are now', () => {
    expect(app).toContain('!!resume && !navigating && !dest'); expect(app).toContain('setMode(resume.mode); setPickup(null); setDest(resume.dest);');
  });
});
