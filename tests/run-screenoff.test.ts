// Found on the emulator (screen off during a run): React Native timers stop while the screen is off, so a voice line that waits on setTimeout
// is not spoken until the screen comes on (here: 22 s late), and a checkpoint on setInterval is not written. Both must be driven by GPS fixes or by a native event.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CHECKPOINT_MS, due } from '../src/core/run';

const src = (f: string) => readFileSync(join(process.cwd(), f), 'utf8').replace(/\r\n/g, '\n');
const chime = src('src/chime.ts'), app = src('App.tsx');

describe('the voice line after the chime, with the screen off', () => {
  it('is spoken when the chime sound ends (a native event, which does arrive with the screen off); the timer is only the back-up', () => {
    expect(chime).toContain("addListener('playbackStatusUpdate'"); expect(chime).toContain('didJustFinish'); expect(chime).toContain('const speak = () => { if (spoken) return; spoken = true;');
    expect(chime).toMatch(/setTimeout\(speak, /); expect(chime.indexOf('didJustFinish')).toBeLessThan(chime.indexOf('setTimeout(speak'));
  });
  it('the lines are still spoken once, in order, the first one cutting in; and if the sound cannot play they are spoken at once', () => {
    expect(chime).toContain('lines.forEach((l, i) => say(l, i === 0))'); expect(chime.match(/chime\(\);/g)).toHaveLength(1); expect(chime).toMatch(/if \(!played\) speak\(\)/); expect(chime).toContain('sub?.remove()');
  });
});

describe('checkpoint and notification with the screen off', () => {
  it('written from the GPS fixes (which keep coming), every 15 s and at each chime, not from a timer', () => {
    expect(CHECKPOINT_MS).toBe(15000); expect(due(0, 14_999)).toBe(false); expect(due(0, 15_000)).toBe(true); expect(due(100_000, 100_001)).toBe(false); expect(due(0, 15_000, 5000)).toBe(true);
    const fix = app.slice(app.indexOf('runFix.current = (rt, ev) => {'), app.indexOf('const startRun = () => {'));
    expect(fix).toContain('due(lastCheckpoint.current, now)'); expect(fix).toContain('saveActiveRun(rt.snapshot(now))'); expect(fix).toContain('due(lastNote.current, now)'); expect(fix).toContain("tripService.show('Frost Nav run'");
    expect(fix).toContain('if (ev.length || due(lastCheckpoint.current, now))');
  });
  it('the one-second timer is only the clock on the screen', () => {
    const eff = app.slice(app.indexOf('A run keeps the same foreground service'), app.indexOf('// Offline mid-trip'));
    expect(eff).toContain('setRunSt(rt.stats(Date.now()))'); expect(eff).not.toContain('saveActiveRun'); expect(eff).not.toMatch(/\+\+n % 15/);
  });
});
