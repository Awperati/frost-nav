/// <reference types="node" />
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const app = JSON.parse(readFileSync('app.json', 'utf8')).expo;
/** PNG header: width, height, colour type (6 = with transparency). */
function png(path: string) {
  const b = readFileSync(path);
  expect(b.subarray(1, 4).toString()).toBe('PNG');
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), colorType: b[25] };
}
describe('app icon files', () => {
  it('launcher icon is 1024 square', () => { const p = png(app.icon); expect(p.w).toBe(1024); expect(p.h).toBe(1024); });
  it('adaptive icon has foreground, monochrome and the navy background', () => {
    const a = app.android.adaptiveIcon;
    expect(a.backgroundColor).toBe('#0a1a28');
    const bg = png(a.backgroundImage); expect([bg.w, bg.h]).toEqual([1024, 1024]); // navy with the thin ice-blue rim
    for (const f of [a.foregroundImage, a.monochromeImage]) { const p = png(f); expect([p.w, p.h]).toEqual([1024, 1024]); expect(p.colorType).toBe(6); }
  });
  it('splash uses the same logo on the same navy', () => {
    const sp = app.plugins.find((x: unknown) => Array.isArray(x) && x[0] === 'expo-splash-screen')[1];
    expect(sp.backgroundColor).toBe('#0a1a28');
    expect(png(sp.image).colorType).toBe(6);
  });
  it('login screen logo exists', () => { const p = png('assets/logo.png'); expect([p.w, p.h]).toEqual([512, 512]); });
});
