import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { c } from '../src/theme';
import { contrastRatio, loopLabel, modeLabel, northLabel, resultLabel, speedSignLabel, voiceLabel } from '../src/core/a11y';

const src = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');

describe('contrastRatio', () => {
  it('black on white is 21, same colour is 1', () => { expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 1); expect(contrastRatio('#123456', '#123456')).toBeCloseTo(1, 5); });
  it('does not care which colour comes first', () => expect(contrastRatio(c.ice, c.navy)).toBeCloseTo(contrastRatio(c.navy, c.ice), 8));
});

describe('every text colour is readable on the background it is drawn on (WCAG AA, 4.5)', () => {
  const AA = 4.5;
  const pairs: [string, string, string][] = [
    ['turn banner, main text', c.ice, c.navyTop], ['turn banner, distance line', c.muted, c.navyTop],
    ['chip text', c.iceLine, c.navyTop], ['selected chip text', c.navy, c.iceDeep], ['End button', c.navy, c.iceDeep],
    ['result distance', c.iceDeep, c.navyTop], ['result subtitle', c.muted, c.navyTop], ['menu text', c.ice, c.navyTop],
    ['search text', c.ice, c.navy], ['search placeholder', c.placeholder, c.navy],
    ['speed sign number', '#ffffff', c.navy], ['speed sign unit', c.iceLine, c.navy], ['over the limit', c.error, c.navy],
    ['map credit (its own dark background)', c.muted, c.navy], ['login error', c.error, c.navy], ['login body', c.muted, c.navy], ['login button', c.navy, c.iceDeep],
  ];
  for (const [what, fg, bg] of pairs) it(`${what}: ${fg} on ${bg}`, () => expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(AA));
  it('the route line stands out from the map in daylight: line against its dark casing is at least 3', () => expect(contrastRatio('#6cc2f2', c.navy)).toBeGreaterThanOrEqual(3));
});

describe('spoken labels', () => {
  it('modes and loops', () => { expect(modeLabel('drive')).toBe('Drive mode'); expect(loopLabel(5000)).toBe('5 kilometre loop'); expect(loopLabel(800)).toBe('800 metre loop'); });
  it('toggles say what a tap does', () => {
    expect(northLabel(true)).toContain('tap to turn the map with you'); expect(northLabel(false)).toContain('tap for north up');
    expect(voiceLabel(true)).toBe('Voice off, tap to turn on'); expect(voiceLabel(false)).toBe('Voice on, tap to mute');
  });
  it('a search result is one line: name, place, distance', () => {
    expect(resultLabel('Mater Hospital', 'Mackay QLD', '2.1 km')).toBe('Mater Hospital, Mackay QLD, 2.1 km away');
    expect(resultLabel('Home')).toBe('Home'); expect(resultLabel('A', undefined, '300 m')).toBe('A, 300 m away');
  });
  it('the speed sign says the limit and your speed, and says so when over; no limit means no claim', () => {
    expect(speedSignLabel(60, 55, false)).toBe('Speed limit 60. You are doing 55 kilometres an hour.');
    expect(speedSignLabel(60, 72, true)).toBe('Speed limit 60. You are doing 72 kilometres an hour, over the limit.');
    expect(speedSignLabel(null, 40, false)).toBe('Speed limit unknown. You are doing 40 kilometres an hour.');
  });
});

describe('screens: every button, field and the map has a name for the screen reader', () => {
  const tags = (code: string, tag: string) => { const out: string[] = []; const re = new RegExp(`<${tag}\\b`, 'g'); let m: RegExpExecArray | null; while ((m = re.exec(code))) { let depth = 0, i = m.index; for (; i < code.length; i++) { if (code[i] === '{') depth++; else if (code[i] === '}') depth--; else if (code[i] === '>' && depth === 0) break; } out.push(code.slice(m.index, i + 1)); } return out; };
  for (const f of ['App.tsx', 'src/LoginScreen.tsx']) {
    const code = src(f);
    it(`${f}: every Pressable has a role`, () => { const p = tags(code, 'Pressable'); expect(p.length).toBeGreaterThan(0); for (const t of p) expect(t, t.slice(0, 90)).toMatch(/accessibilityRole=/); });
    it(`${f}: every Pressable whose text is not its name has a label`, () => {
      for (const t of tags(code, 'Pressable')) if (/onPress/.test(t) && !/style=\{s\.menuItem\}|style=\{s\.result\}/.test(t)) expect(t, t.slice(0, 90)).toMatch(/accessibilityLabel=/);
    });
    it(`${f}: every text field has a label`, () => { for (const t of tags(code, 'TextInput')) expect(t, t.slice(0, 90)).toMatch(/accessibilityLabel=/); });
  }
  it('the speed sign is one spoken item and its text stops growing at 120 %, so it does not clip', () => {
    const code = src('App.tsx'); expect(code).toMatch(/accessible accessibilityLabel=\{speedSignLabel/); expect(code.match(/maxFontSizeMultiplier=\{1\.2\}/g)?.length).toBe(2);
  });
  it('text follows the phone font size up to 200 %', () => expect(src('App.tsx')).toContain('maxFontSizeMultiplier: 2 }'));
  it('the speed sign and the menu sit above the bottom panel by its measured height, not a fixed number', () => {
    const code = src('App.tsx'); expect(code).toContain('setBottomH'); expect(code).not.toMatch(/limit: \{[^}]*bottom: 250/); expect(code).not.toMatch(/menu: \{[^}]*bottom: 110/);
  });
});
