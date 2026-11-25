import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { goalWords, sliderLabel } from '../src/core/run';

const src = (f: string) => readFileSync(join(process.cwd(), f), 'utf8').replace(/\r\n/g, '\n');
const tags = (code: string, tag: string) => code.split('\n').flatMap((l) => l.match(new RegExp(`<${tag}\\b[^\\n]*`, 'g')) ?? []);
const app = src('App.tsx'), ui = src('src/RunUi.tsx');

describe('run screens: touch and words', () => {
  it('every button is at least 48 dp, the slider too, and uses the chip style', () => {
    expect(ui).toMatch(/chip: \{[^\n]*minHeight: TOUCH_MIN_DP/); expect(ui).toMatch(/sliderHit: \{ height: TOUCH_MIN_DP/); expect(ui).toMatch(/input: \{[^\n]*minHeight: TOUCH_MIN_DP/);
    for (const t of tags(ui, 'Pressable')) if (/onPress/.test(t)) expect(t, t.slice(0, 90)).toMatch(/style=\{(\[s\.chip|s\.chip\})/);
  });
  it('App: Start run, My runs and Finish use the chip style too', () => {
    for (const label of ['Start run, no destination', 'Your past runs', 'Finish run']) { const line = tags(app, 'Pressable').find((t) => t.includes(label) || (label === 'Finish run' && t.includes("'Finish run'"))); expect(line, label).toBeTruthy(); expect(line, label).toMatch(/style=\{\[s\.chip|style=\{s\.chip\}/); }
  });
  it('the slider can be stepped by TalkBack, and says what it sets', () => {
    expect(ui).toContain("accessibilityRole=\"adjustable\""); expect(ui).toContain("{ name: 'increment' }"); expect(ui).toContain("{ name: 'decrement' }");
    expect(sliderLabel(5000)).toBe('Run distance, 5 km in all'); expect(goalWords(5000)).toBe('5 km run. Chime at 2.5 km, then turn round.'); expect(goalWords(2000)).toBe('2 km run. Chime at 1 km, then turn round.');
  });
  it('calories are always "about" and the weight stays on the phone', () => {
    expect(ui).toContain('Calories are always "about"'); expect(ui).toContain('Kept on this phone only');
    for (const f of ['src/runStore.ts', 'src/RunUi.tsx', 'src/core/run.ts', 'src/core/runHistory.ts', 'src/chime.ts']) expect(src(f), f).not.toMatch(/fetch\(|XMLHttpRequest|WebSocket|http:\/\/|https:\/\//);
  });
});

describe('run wiring in App', () => {
  it('a run keeps the GPS going with the screen off (same plan and service as a trip)', () => {
    expect(app).toContain('gpsPlan(!!route || running, appActive)'); expect(app).toContain("tripService.show('Frost Nav run'"); expect(app).toMatch(/if \(!running\) \{ if \(!route\) tripService\.stop\(\); return; \}/);
    expect(app).toContain("if (!route) { if (!runRef.current) tripService.stop();"); // a trip ending does not cut a run's service
  });
  it('every GPS fix goes to the run tracker (which drops poor fixes and jumps), and the chime and voice come from its events', () => {
    expect(app).toMatch(/rt\.feed\(\{ lat: l\.coords\.latitude, lon: l\.coords\.longitude, t: Date\.now\(\), accuracy: l\.coords\.accuracy/);
    expect(app).toContain('chimeAndSay(eventLines(ev))');
  });
  it('the run is drawn on the map and stays there until Done', () => {
    expect(app).toContain('<GeoJSONSource id="runtrack" data={runData}>'); expect(app).toContain('const closeRunCard = () => { setRunCard(null); setRunLine([]); };');
  });
  it('a run under 50 m is not saved; others go to the phone store', () => { expect(app).toContain('saved = rec.distM >= 50'); expect(app).toContain('if (saved) listRun(rec);'); });
  it('sideways the finish card, history and weight editor get the whole column and the credit line stays', () => {
    expect(app).toContain('const runSheet = !!runCard || !!offer || runPanel !== \'none\''); expect(app).toContain('(!!resume && !dest) || runSheet) && { display: \'none\' }'); expect(app).toContain('{land && <Text style={[s.credit,');
  });
  it('the weight is asked in the Menu, once', () => { expect(app).toContain('My weight for calories'); expect(app).toContain("setRunPanel('weight')"); });
});

describe('the chime', () => {
  it('is a real 16-bit mono WAV, about a second long, not clipped', () => {
    const p = join(process.cwd(), 'assets', 'chime.wav'); expect(existsSync(p)).toBe(true); const b = readFileSync(p);
    expect(b.toString('ascii', 0, 4)).toBe('RIFF'); expect(b.toString('ascii', 8, 12)).toBe('WAVE'); expect(b.readUInt16LE(22)).toBe(1); expect(b.readUInt16LE(34)).toBe(16);
    const rate = b.readUInt32LE(24), n = b.readUInt32LE(40) / 2; expect(n / rate).toBeGreaterThan(0.8); expect(n / rate).toBeLessThan(1.5); expect(b.length).toBe(44 + n * 2);
    let peak = 0; for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(b.readInt16LE(44 + i * 2))); expect(peak).toBeGreaterThan(8000); expect(peak).toBeLessThan(32000);
  });
  it('the sound is best effort: a missing player never stops the voice line', () => { const c = src('src/chime.ts'); expect(c).toContain('catch'); expect(c).toContain('say(l, i === 0)'); });
});
