import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const { addConfigChanges, EXTRA } = createRequire(import.meta.url)('../plugins/configChanges.js') as { addConfigChanges: (s?: string) => string; EXTRA: string[] };
const EXPO_DEFAULT = 'keyboard|keyboardHidden|orientation|screenSize|screenLayout|uiMode|smallestScreenSize|assetsPaths';

describe('the app handles font size and display changes itself, so a trip is not dropped', () => {
  it('adds fontScale, density, locale, layout direction, colour mode and bold text to what Expo lists', () => {
    const out = addConfigChanges(EXPO_DEFAULT).split('|');
    for (const x of ['fontScale', 'density', 'locale', 'layoutDirection', 'colorMode', 'fontWeightAdjustment']) expect(out, x).toContain(x);
    for (const x of EXPO_DEFAULT.split('|')) expect(out, x).toContain(x); // nothing Expo set is lost
  });
  it('runs twice without repeats, and copes with an empty or missing value', () => {
    const once = addConfigChanges(EXPO_DEFAULT); expect(addConfigChanges(once)).toBe(once);
    expect(addConfigChanges(undefined).split('|')).toEqual(EXTRA); expect(addConfigChanges('')).toBe(EXTRA.join('|'));
  });
  it('the config plugin applies it to MainActivity', () => {
    const p = readFileSync(join(process.cwd(), 'plugins', 'withNavIntents.js'), 'utf8');
    expect(p).toContain("require('./configChanges')"); expect(p).toContain("main.$['android:configChanges'] = addConfigChanges(main.$['android:configChanges'])");
  });
});
