// Found on the emulator, sideways: in Run mode the bottom panel (modes, loops, paste, presets, slider, Start run) was taller than the screen and sat over the top panel,
// with Start run off the bottom. Sideways the run setup now takes the top column and the loops and Paste place step aside.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const app = readFileSync(join(process.cwd(), 'App.tsx'), 'utf8').replace(/\r\n/g, '\n');

describe('Run setup sideways', () => {
  it('the setup (distance, presets, slider, Start run, My runs) is one block used in both places', () => {
    expect(app).toContain('const runSetupBody = ('); expect(app.match(/accessibilityLabel="Start run, no destination"/g)).toHaveLength(1); expect(app.match(/<RunGoal /g)).toHaveLength(1);
  });
  it('upright it is in the bottom panel as before', () => { expect(app).toContain("{mode === 'run' && !land && runSetupBody}"); });
  it('sideways it is the top panel, so it cannot be taller than the bottom panel allows, and never while a card, the keyboard, results or a saved-place row is up', () => {
    expect(app).toContain('const landRun = land && mode === \'run\';'); expect(app).toContain(': landRun && !navigating && !arrivedCard && !kbd && !results.length && !(resume && !dest) && !pick && !undo ? runSetupBody : null;');
  });
  it('sideways in Run mode the bottom panel keeps only the modes row and Menu (loops and Paste place step aside; they are in the other modes)', () => {
    expect(app).toContain('{!landRun && LOOPS.map((d) => ('); expect(app).toContain('{!landRun && <Pressable accessibilityRole="button" accessibilityLabel="Paste place from the clipboard"'); expect(app).toContain('accessibilityLabel="Menu" accessibilityState={{ expanded: menuOpen }} style={s.chip}><Text style={s.chipText}>Menu</Text></Pressable>\n            </View>');
  });
  it('an error message (no GPS, offline) still shows above the setup sideways', () => { expect(app).toContain('{!!msg && landRun && <Text style={s.sub}>{msg}</Text>}'); });
});

describe('Run setup sideways is compact', () => {
  const ui = readFileSync(join(process.cwd(), 'src/RunUi.tsx'), 'utf8').replace(/\r\n/g, '\n');
  it('the setup is given compact when sideways: distance on the presets row, no explaining line, so Start run is on screen (emulator shot showed it cut off)', () => {
    expect(app).toContain('<RunGoal goalM={runGoal} onGoal={setRunGoal} compact={landRun} />'); expect(ui).toContain('{!compact && <Text style={s.sub}>{goalWords(goalM)}</Text>}'); expect(ui).toContain('{!compact && <Text style={s.bigGoal}');
  });
});
