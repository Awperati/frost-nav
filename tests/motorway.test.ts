import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FAST_MS, bannerText, nextPrompt, speakable } from '../src/core/guidance';
import { mapRoute, type Maneuver } from '../src/core/valhalla';

// Real Valhalla 3.5.1 answers (Australian data, en-AU): Brisbane to the Gold Coast, Sydney to the M5, and U-turns near Mackay.
const real = JSON.parse(readFileSync('tests/fixtures/valhalla-motorway-maneuvers.json', 'utf8')) as Record<string, any[]>;
const man = (m: any, i = 0): Maneuver => mapRoute({ trip: { status: 0, summary: { length: 1, time: 1 }, legs: [{ shape: '??', maneuvers: [{ ...m, begin_shape_index: i, end_shape_index: i + 1 }] }] } }).maneuvers[0];
const find = (list: string, re: RegExp) => man(real[list].find((m) => re.test(m.instruction)));
const V = 100 / 3.6; // 100 km/h

describe('motorway: ramps, forks and exit numbers', () => {
  const exit66 = find('bne-gc', /exit 66/), fork = find('syd-m5', /Keep left to take M5/), exit5 = find('syd-m5', /exit 5 onto/), ramp = find('syd-m5', /Turn right to take the ramp/);
  it('the app keeps Valhalla\'s short call for the last moment', () => { expect(exit66.short).toBe('Keep left to take exit 66.'); expect(exit5.short).toBe('Take exit 5.'); });
  it('banner: Valhalla\'s full words, exit number and signposts included', () => {
    expect(bannerText(exit66, 900)).toBe('Keep left to take exit 66 onto 10 toward Southport/Sea World.');
    expect(bannerText(exit5, 300)).toBe('Take exit 5 onto Campbelltown Road toward Campbelltown.');
    expect(bannerText(fork, 700)).toBe('Keep left to take M5 toward Liverpool/Canberra.');
    expect(bannerText(ramp, 700)).toBe('Turn right to take the ramp toward Eastern Suburbs/Wollongong/Canberra/Airport.');
  });
  it('voice at 100 km/h: the full call far and near (with the exit number, no "slash"), the short call at the last moment', () => {
    const said = new Set<string>();
    expect(nextPrompt(exit66, 800, V, said, null, 99)).toEqual({ at: 'far', text: 'In 800 metres, keep left to take exit 66 onto 10 toward Southport, Sea World.' });
    expect(nextPrompt(exit66, 240, V, said, null, 99)).toEqual({ at: 'near', text: 'Keep left to take exit 66 onto 10 toward Southport, Sea World.' });
    expect(nextPrompt(exit66, 35, V, said, null, 99)).toEqual({ at: 'now', text: 'Keep left to take exit 66.' });
    expect(nextPrompt(fork, 35, V, new Set(), null, 99)!.text).toBe('Keep left to take M5.');
    expect(FAST_MS).toBe(22);
  });
  it('in town (under 80 km/h) the last call is still the full one', () => expect(nextPrompt(exit5, 20, 50 / 3.6, new Set(), null, 99)).toEqual({ at: 'now', text: 'Take exit 5 onto Campbelltown Road toward Campbelltown.' }));
  it('no voice line has a slash, in any real motorway call, at any distance', () => {
    for (const list of ['bne-gc', 'syd-m5', 'sarina', 'uturns']) for (const raw of real[list]) { const m = man(raw); for (const d of [800, 240, 30]) { const p = nextPrompt(m, d, V, new Set(), null, 99); if (p) expect(p.text, m.text).not.toMatch(/\//); } }
    expect(speakable('Exit the roundabout onto A1/Bruce Highway.')).toBe('Exit the roundabout onto A1, Bruce Highway.'); expect(speakable('Turn left.')).toBe('Turn left.'); expect(speakable('5/6 Smith St')).toBe('5, 6 Smith St');
  });
});

describe('a U-turn Valhalla really asks for', () => {
  const plain = man(real.uturns[0]), street = man(real.uturns[1]);
  it('banner and voice say it plainly, with the street when there is one', () => {
    expect(bannerText(plain, 400)).toBe('Make a right U-turn.'); expect(bannerText(street, 400)).toBe('Make a right U-turn to stay on Temples Lane.');
    const said = new Set<string>(), s2 = new Set<string>(), w = 8; // a car at 29 km/h in a side street
    expect(nextPrompt(plain, 400, w, said, null, 99)).toEqual({ at: 'far', text: 'In 400 metres, make a right U-turn.' });
    expect(nextPrompt(plain, 120, w, said, null, 99)).toEqual({ at: 'near', text: 'Make a right U-turn.' });
    expect(nextPrompt(street, 20, w, s2, null, 99)).toEqual({ at: 'now', text: 'Make a right U-turn to stay on Temples Lane.' });
  });
});
