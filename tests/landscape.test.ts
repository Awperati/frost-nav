import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LANDSCAPE_CREDIT_H, fitZoom, followPadding, isLandscape, landscapeColumn, landscapeLeft, speedSignSide, PIN_TAG_PX } from '../src/core/camera';
import { inFreeArea, metresPerPixel, toPixels } from '../src/core/houseLabels';
import { destination } from '../src/core/loop';

const app = readFileSync('App.tsx', 'utf8').replace(/\r\n/g, '\n');
describe('turned sideways', () => {
  it('the phone may turn (the portrait lock is gone) and portrait itself is exactly as before', () => {
    expect(JSON.parse(readFileSync('app.json', 'utf8')).expo.orientation).toBe('default');
    expect(followPadding(890, 411)).toEqual({ top: Math.round(890 * 0.45), bottom: 0, left: 0, right: 0 }); expect(followPadding(2000)).toEqual({ top: 900, bottom: 0, left: 0, right: 0 });
    expect(isLandscape(411, 890)).toBe(false); expect(isLandscape(890, 411)).toBe(true);
  });
  it('the panels are one column on the left, the map is the rest, and the puck sits in the middle of it', () => {
    expect(landscapeColumn(890)).toBe(409); expect(landscapeColumn(2000)).toBe(420); expect(landscapeLeft(890)).toBe(449);
    expect(followPadding(411, 890)).toEqual({ top: Math.round(411 * 0.3), bottom: 0, left: 449, right: 0 });
  });
  it('a house number or pin under the column is dropped, and the free map is to its right', () => {
    expect(inFreeArea({ x: 200, y: 200 }, 890, 411, 12, 0, 10, 449)).toBe(false); expect(inFreeArea({ x: 600, y: 200 }, 890, 411, 12, 0, 10, 449)).toBe(true); expect(inFreeArea({ x: 200, y: 200 }, 411, 890, 0, 0)).toBe(true);
  });
  it('the speed sign goes to the other side of the free map when the pin is under it, and never into the column', () => {
    const W = 890, H = 411, L = 449;
    expect(speedSignSide({ x: 600, y: 200 }, W, H, 0, 20, 90, 16, L)).toBe('right');
    expect(speedSignSide({ x: W - 50, y: H - 70 }, W, H, 0, 20, 90, 16, L)).toBe('left');
    expect(speedSignSide({ x: L + 40, y: H - 70 }, W, H, 0, 20, 90, 16, L)).toBe('right'); // (the left spot is at x = column + pad, it would be hit here but the right one is free)
  });
  it('the camera keeps the pin and its tag inside the free map to the right of the column', () => {
    const you = { lat: -21.1635, lon: 149.19 }, W = 890, H = 411, Z = 17.2, pd = followPadding(H, W), puckX = pd.left + (W - pd.left) / 2, puckY = pd.top + (H - pd.top) / 2;
    for (const [m, dir] of [[100, 90], [150, 0], [180, 45], [120, 180]] as const) {
      const pin = destination(you, dir, m), z = fitZoom(Z, you, pin, 0, W, H, 28, 0), o = toPixels(pin, you, z, 0), X = puckX + o.x, Y = puckY + o.y;
      expect(X - PIN_TAG_PX / 2, `${m} m dir ${dir}`).toBeGreaterThanOrEqual(pd.left); expect(X + PIN_TAG_PX / 2).toBeLessThanOrEqual(W); expect(Y - PIN_TAG_PX).toBeGreaterThanOrEqual(28); expect(Y).toBeLessThanOrEqual(H);
    }
    void metresPerPixel;
  });
  it('is wired: the column, the camera padding, the numbers, the sign and the fit all know the layout', () => {
    for (const s of ['const land = isLandscape(width, height)', 'padding={followPadding(height, width)}', 'leftPx={mapLeft}', 'speedSignSide(pinPx, width, height, land ? 0 : bottomH, 20, 90, 16, mapLeft)', 'land ? { top: 28, width: colW', 'land ? { bottom: 12 + LANDSCAPE_CREDIT_H - 6, width: colW']) expect(app).toContain(s);
    expect(app).toContain("{ right: space.pad, maxHeight: Math.max(140, height - bottomH - 48 - 12) }"); // portrait top panel: as before
    expect(app).not.toMatch(/top: \{ position: 'absolute', top: 48, left: space\.pad, right/);
  });
});

describe('sideways with the keyboard', () => {
  it('the keyboard is not the full-screen box, and the buttons step aside while it is up; the idle hint is left out sideways', () => {
    expect(app).toContain('returnKeyType="search" disableFullscreenUI />');
    expect(app).toContain("Keyboard.addListener('keyboardDidShow', (e) => setKbdH(Math.max(1, Math.round(e.endCoordinates.height))))"); expect(app).toContain("Keyboard.addListener('keyboardDidHide', () => setKbdH(0))");
    expect(app).toContain("<View style={[s.bottom, land && (kbd || results.length > 0 || !!arrivedCard || !!pick || !!undo || (!!resume && !dest) || runSheet) && { display: 'none' }, land ?");
    expect(app).toContain('(results.length && !msg) || (land && !msg) || (searchRow && !msg) ? null :');
    expect(app).toContain("land && (kbd || results.length > 0 || !!arrivedCard || !!pick || !!undo || (!!resume && !dest) || runSheet) && { display: 'none' }"); expect(app).toContain('maxHeight: Math.max(120, height - 30 - LANDSCAPE_CREDIT_H - (kbd ? kbdH + 32 : results.length > 0 || arrivedCard || pick || undo || (resume && !dest) || runSheet ? 0 : bottomH - 18))'); // results get the whole column
  });
});

describe('sideways menu', () => {
  it('the menu sits at the bottom right (the buttons are in the left column, so their height does not push it off the top)', () => expect(app).toContain("<View style={[s.menu, { bottom: land ? 12 + LANDSCAPE_CREDIT_H : bottomH + 16 }]} accessibilityViewIsModal>"));
});

describe('sideways arrival card', () => it('has the column to itself: no search box or recent list above it, no buttons below', () => { expect(app).toContain('{!navigating && !(land && arrivedCard) && ('); expect(app).toContain('results.length > 0 || !!arrivedCard || !!pick || !!undo || (!!resume && !dest)'); }));

describe('the data credit is on screen whenever the map is', () => {
  it('portrait: in the bottom panel, which is always there', () => { expect(app).toContain('{!land && <Text style={s.credit} maxFontSizeMultiplier={1.3}>{OSM_CREDIT} · {GNAF_CREDIT} · {OVERTURE_CREDIT}</Text>}'); expect(app).toContain("<View style={[s.bottom, land && (kbd || results.length > 0 || !!arrivedCard || !!pick || !!undo || (!!resume && !dest) || runSheet) && { display: 'none' }"); });
  it('sideways: on its own line outside the bottom panel (which steps aside for the keyboard, results and the arrival card), so it is never hidden with it', () => {
    const i = app.indexOf("{land && <Text style={[s.credit, { position: 'absolute', left: space.pad, bottom: 16, maxWidth: width - space.pad * 2 - 130 }]} numberOfLines={1}");
    expect(i).toBeGreaterThan(app.indexOf("<View style={[s.bottom, land && (kbd")); expect(i).toBeGreaterThan(app.lastIndexOf('</ScrollView>'));
    expect(app).toContain('land ? { bottom: 12 + LANDSCAPE_CREDIT_H - 6, width: colW'); expect(app).toContain('height - 30 - LANDSCAPE_CREDIT_H - (kbd ?');
    expect(LANDSCAPE_CREDIT_H).toBeGreaterThanOrEqual(24);
  });
  it('the panels never reach down over it: top panel ends above the credit and the buttons sit above it', () => { const h = 411, creditTop = h - 16 - 22; expect(28 + (h - 30 - LANDSCAPE_CREDIT_H)).toBeLessThanOrEqual(creditTop + 8); expect(h - (12 + LANDSCAPE_CREDIT_H - 6)).toBeLessThan(creditTop); });
});
