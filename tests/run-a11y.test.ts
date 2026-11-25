import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DONE_SAY, RunTracker, TURN_SAY, eventLines, kmSpoken, paceSpoken, phaseLabel, timeSpoken } from '../src/core/run';
import { destination } from '../src/core/loop';

const src = (f: string) => readFileSync(join(process.cwd(), f), 'utf8').replace(/\r\n/g, '\n');
const ui = src('src/RunUi.tsx'), app = src('App.tsx'), chime = src('src/chime.ts');
const T0 = 9_000_000, at = (m: number, sec: number) => ({ ...destination({ lat: -21.14, lon: 149.18 }, 90, m), t: T0 + sec * 1000, accuracy: 5 });

describe('one fix that passes both the turn and the finish', () => {
  it('the events come out turn, then done, and the voice lines follow in that order', () => {
    const tr = new RunTracker(2000, 70, T0); for (let s = 0; s <= 100; s++) tr.feed(at(3 * s, s));
    const ev = tr.feed(at(2100, 900)); expect(ev).toEqual(['turn', 'done']); expect(eventLines(ev)).toEqual([TURN_SAY, DONE_SAY]);
  });
  it('a single event gives a single line', () => { expect(eventLines(['turn'])).toEqual([TURN_SAY]); expect(eventLines(['done'])).toEqual([DONE_SAY]); expect(eventLines([])).toEqual([]); });
  it('App plays the chime once and hands over every line; the second line waits for the first (does not cut it off)', () => {
    expect(app).toContain('chimeAndSay(eventLines(ev))'); expect(chime).toContain('lines.forEach((l, i) => say(l, i === 0))'); expect(chime.match(/chime\(\);/g)).toHaveLength(1);
  });
});

describe('TalkBack reads numbers as words', () => {
  it('time', () => { expect(timeSpoken(0)).toBe('0 seconds'); expect(timeSpoken(1)).toBe('1 second'); expect(timeSpoken(754)).toBe('12 minutes 34 seconds'); expect(timeSpoken(3723)).toBe('1 hour 2 minutes 3 seconds'); expect(timeSpoken(3600)).toBe('1 hour 0 minutes 0 seconds'); });
  it('pace says "per kilometre" and not "slash k m"; unknown is said plainly', () => { expect(paceSpoken(342)).toBe('5 minutes 42 seconds per kilometre'); expect(paceSpoken(301)).toBe('5 minutes 1 second per kilometre'); expect(paceSpoken(null)).toBe('not known yet'); expect(paceSpoken(9999)).toBe('not known yet'); });
  it('distance', () => { expect(kmSpoken(1259)).toBe('1.25 kilometres'); expect(kmSpoken(1000)).toBe('1 kilometre'); expect(kmSpoken(0)).toBe('0.00 kilometres'); });
  it('the stats are read in the order they are drawn: status, time, distance, pace now, average pace, then calories', () => {
    const order = ['label="Time"', 'label="Distance"', 'label="Pace now"', 'label="Average pace"']; const at2 = order.map((o) => ui.indexOf(o, ui.indexOf('export function RunLive')));
    expect(at2.every((i) => i > 0)).toBe(true); expect([...at2].sort((a, b) => a - b)).toEqual(at2); expect(ui.indexOf('phaseLabel(st)')).toBeLessThan(at2[0]); expect(ui.indexOf('fmtKcal(st.kcal)')).toBeGreaterThan(at2[3]);
  });
  it('every stat box is one accessible item with a label that has the number in words', () => {
    expect(ui).toContain('accessibilityLabel={`${label}, ${spoken ?? value}`}'); for (const w of ['spoken={timeSpoken(st.elapsedS)}', 'spoken={kmSpoken(st.distM)}', 'spoken={paceSpoken(st.paceNowSPerKm)}', 'spoken={paceSpoken(st.paceAvgSPerKm)}']) expect(ui).toContain(w);
  });
});

describe('the live status is not read out at every GPS fix', () => {
  it('its spoken label is the same all the way through a phase, so a live region stays quiet until the phase changes', () => {
    const seen = new Set<string>(); const tr = new RunTracker(2000, 70, T0); let changes = 0, last = '';
    for (let s = 0; s <= 700; s++) { tr.feed(at(3 * s, s)); const l = phaseLabel(tr.stats(T0 + s * 1000)); if (l !== last) { changes++; last = l; } seen.add(l); }
    expect(changes).toBe(3); expect([...seen]).toEqual(['Out to the turn', 'Heading back', 'Goal reached. Finish when you are ready.']);
    expect(ui).toContain('accessibilityLiveRegion="polite" accessibilityLabel={`${phaseLabel(st)}`}');
  });
  it('the goal number above the slider is hidden from TalkBack (the slider says it), so dragging does not read it twice', () => { expect(ui).toContain('<Text style={s.bigGoal} importantForAccessibility="no">'); });
});

describe('slider, presets and buttons', () => {
  it('the slider has a role, a label, a value, a hint and increment/decrement', () => {
    for (const w of ['accessibilityRole="adjustable"', 'accessibilityLabel={sliderLabel(goalM)}', 'accessibilityValue={{ min: GOAL_MIN_M / 1000', 'accessibilityHint="Swipe up or down', "{ name: 'increment' }", "{ name: 'decrement' }"]) expect(ui).toContain(w);
  });
  it('each preset says what it does and whether it is the chosen one', () => { expect(ui).toContain('accessibilityLabel={`Set the run to ${fmtGoal(m)}`} accessibilityState={{ selected: goalM === m }}'); });
  it('every Pressable in the run screens has a role and a label', () => { const tags = ui.split('\n').flatMap((l) => l.match(/<Pressable\b[^\n]*/g) ?? []); expect(tags.length).toBeGreaterThanOrEqual(7); for (const t of tags) { expect(t, t.slice(0, 80)).toContain('accessibilityRole="button"'); expect(t, t.slice(0, 80)).toContain('accessibilityLabel='); } });
  it('the buttons are 48 dp or taller, the slider hit area too, the thumb is smaller than its hit area, and the text field has a label and is 48 dp', () => {
    expect(ui).toMatch(/chip: \{[^\n]*minHeight: TOUCH_MIN_DP/); expect(ui).toMatch(/sliderHit: \{ height: TOUCH_MIN_DP/); expect(ui).toMatch(/thumb: \{[^\n]*width: 28, height: 28/); expect(ui).toMatch(/input: \{[^\n]*minHeight: TOUCH_MIN_DP/);
    expect(ui).toContain('accessibilityLabel="Your weight in kilograms"'); expect(ui).toContain('accessibilityLiveRegion="polite" style={[s.sub, { color: c.error }]}'); expect(ui).not.toMatch(/small: \{[^\n]*minHeight: (?!TOUCH_MIN_DP)/);
  });
  it('the route sketch is decoration: TalkBack skips it, the row label says everything', () => { expect(ui).toContain('importantForAccessibility="no-hide-descendants">{dots}'); expect(ui).not.toContain('accessibilityLabel="Sketch of the route"'); });
});
