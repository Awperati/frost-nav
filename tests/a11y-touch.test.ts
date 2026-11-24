import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TOUCH_MIN_DP, turnDistanceBand, turnLabel } from '../src/core/a11y';

const src = (f: string) => readFileSync(join(process.cwd(), f), 'utf8').replace(/\r\n/g, '\n');
/** The opening tags of a component, with their attributes (no nested braces handling needed: attributes stay on one line). */
const openTags = (code: string, tag: string) => code.split('\n').flatMap((l) => (l.match(new RegExp(`<${tag}\\b[^\\n]*`, 'g')) ?? []));
const styleLine = (code: string, name: string) => code.split('\n').find((l) => new RegExp(`^\\s*${name}:\\s*\\{`).test(l)) ?? '';

describe('touch targets are at least 48 dp', () => {
  it('the minimum is 48', () => expect(TOUCH_MIN_DP).toBe(48));
  const app = src('App.tsx'), login = src('src/LoginScreen.tsx');
  for (const name of ['search', 'result', 'chip', 'menuItem']) it(`App: ${name} has minHeight ${TOUCH_MIN_DP}`, () => expect(styleLine(app, name), name).toContain('minHeight: TOUCH_MIN_DP'));
  for (const name of ['input', 'button']) it(`login: ${name} has minHeight ${TOUCH_MIN_DP}`, () => expect(styleLine(login, name), name).toContain('minHeight: TOUCH_MIN_DP'));
  it('every button in the app uses one of those styles (chip, result, menu item), so none is smaller', () => {
    for (const t of openTags(app, 'Pressable')) if (/onPress/.test(t)) expect(t, t.slice(0, 100)).toMatch(/style=\{(\[s\.chip|s\.chip\}|s\.result|s\.menuItem)/);
  });
  it('the login button and fields use the 48 dp styles', () => {
    for (const t of openTags(login, 'Pressable')) expect(t).toMatch(/s\.button/); for (const t of openTags(login, 'TextInput')) expect(t).toMatch(/style=\{s\.input\}/);
  });
});

describe('the next turn is announced when it changes', () => {
  const app = src('App.tsx');
  it('the turn text and the message line are polite live regions', () => {
    const lines = app.split('\n').filter((l) => l.includes('<Text style={s.instr}') && l.includes('prog?.next ? bannerText(prog.next, prog.distToNextM, route.maneuvers[route.maneuvers.indexOf(prog.next) - 1]) : route.maneuvers[0].text'));
    expect(lines).toHaveLength(1); expect(lines[0].match(/style=\{s\.instr\} accessibilityLiveRegion="polite"/g)).toHaveLength(2);
  });
  it('the distance line is a live region with a label that changes only between bands', () => {
    expect(app).toContain('style={s.sub} accessibilityLiveRegion="polite" accessibilityLabel={prog ? turnLabel(prog.distToNextM, prog.remainingM, arrivalAhead(prog.next, prog.distToNextM)) : undefined}');
  });
  it('the distance is said in bands, so it is not read out every second', () => {
    expect(turnDistanceBand(1200)).toBe('1 kilometre'); expect(turnDistanceBand(1260)).toBe('1.5 kilometres'); expect(turnDistanceBand(2600)).toBe('2.5 kilometres'); expect(turnDistanceBand(740)).toBe('500 metres');
    expect(turnDistanceBand(420)).toBe('300 metres'); expect(turnDistanceBand(250)).toBe('200 metres'); expect(turnDistanceBand(150)).toBe('100 metres'); expect(turnDistanceBand(70)).toBe('50 metres'); expect(turnDistanceBand(20)).toBe('now');
  });
  it('driving down a block changes the words a handful of times, not every metre', () => {
    const seen = new Set<string>(); let changes = 0, last = '';
    for (let m = 1500; m >= 0; m -= 14) { const l = turnLabel(m, 5000 + m); if (l !== last) { changes++; last = l; } seen.add(l); }
    expect(changes).toBeLessThanOrEqual(12); expect(changes).toBeGreaterThanOrEqual(5);
  });
  it('the label says the turn and how far is left, in words', () => {
    expect(turnLabel(420, 5200)).toBe('300 metres to the next turn, 5 kilometres left'); expect(turnLabel(10, 800)).toBe('The turn is now, 1 kilometre left');
    expect(turnLabel(900, 23000)).toBe('500 metres to the next turn, 23 kilometres left');
  });
});
