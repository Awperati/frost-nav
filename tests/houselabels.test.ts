import { describe, expect, it } from 'vitest';
import { CELL_DEG, LABEL_ZOOM, MAX_LABELS, cellsFor, metresPerPixel, pickLabels, showsNumbers, toPixels, viewBox } from '../src/core/houseLabels';

const c = { lat: -21.16382, lon: 149.19018 }; // 49 Bridge Road
describe('when numbers are shown', () => {
  it('only from zoom 17: below it nothing is asked and nothing is drawn', () => {
    expect(LABEL_ZOOM).toBe(17); expect(showsNumbers(16.9)).toBe(false); expect(showsNumbers(17)).toBe(true);
    expect(pickLabels([{ hn: '49', ...c }], c, 16, 0, 400, 800)).toEqual([]);
  });
});
describe('what to ask for', () => {
  it('a close-up screen is covered by a few fixed squares, the same ones when panning a little', () => {
    const a = cellsFor(viewBox(c, 17, 400, 800)), b = cellsFor(viewBox({ lat: c.lat + 0.0001, lon: c.lon }, 17, 400, 800));
    expect(a.length).toBeGreaterThan(0); expect(a.length).toBeLessThanOrEqual(9); expect(b.some((x) => a.some((y) => y.key === x.key))).toBe(true);
    for (const x of a) expect(x.box.north - x.box.south).toBeCloseTo(CELL_DEG, 9);
  });
  it('a far-out box asks for nothing', () => expect(cellsFor(viewBox(c, 12, 400, 800))).toEqual([]));
  it('the box holds the whole screen even when the map is turned', () => {
    const b = viewBox(c, 17, 400, 800), m = metresPerPixel(17, c.lat); expect((b.north - b.south) * 111320).toBeGreaterThan(800 * m);
  });
});
describe('placing a number on the screen', () => {
  it('east is right, north is up on a north-up map', () => {
    const e = toPixels({ lat: c.lat, lon: c.lon + 0.0002 }, c, 17, 0), n = toPixels({ lat: c.lat + 0.0002, lon: c.lon }, c, 17, 0);
    expect(e.x).toBeGreaterThan(0); expect(Math.abs(e.y)).toBeLessThan(1e-6); expect(n.y).toBeLessThan(0); expect(Math.abs(n.x)).toBeLessThan(1e-6);
  });
  it('driving east (map turned so east is up), a point east of you is above you', () => {
    const p = toPixels({ lat: c.lat, lon: c.lon + 0.0002 }, c, 17, 90); expect(p.y).toBeLessThan(0); expect(Math.abs(p.x)).toBeLessThan(1e-6);
  });
  it('at zoom 17 neighbouring lots 22 m apart are more than 14 px apart', () => expect(22 / metresPerPixel(17, c.lat)).toBeGreaterThan(14));
});
describe('which numbers are kept', () => {
  const row = ['45', '47', '49', '51', '53'].map((hn, i) => ({ hn, lat: c.lat, lon: c.lon + (2 - i) * 0.00022 }));
  it('lots 22 m apart at zoom 18 all keep their number', () => expect(pickLabels(row, c, 18, 0, 400, 800).map((p) => p.hn).sort()).toEqual(['45', '47', '49', '51', '53']));
  it('two numbers that would overlap: the one nearer the middle stays', () => {
    const k = pickLabels([{ hn: '49', ...c }, { hn: '7', lat: c.lat, lon: c.lon + 0.000005 }], c, 17, 0, 400, 800); expect(k.map((p) => p.hn)).toEqual(['49']);
  });
  it('numbers off the screen are dropped, a repeated point is drawn once', () => {
    const far = { hn: '99', lat: c.lat + 0.01, lon: c.lon }; expect(pickLabels([far], c, 17, 0, 400, 800)).toEqual([]);
    expect(pickLabels([{ hn: '49', ...c }, { hn: '49', ...c }], c, 17, 0, 400, 800)).toHaveLength(1);
  });
  it('never more than the cap, whatever the density', () => {
    const many = Array.from({ length: 2000 }, (_, i) => ({ hn: String(i), lat: c.lat + ((i % 50) - 25) * 0.00002, lon: c.lon + (Math.floor(i / 50) - 20) * 0.00006 }));
    expect(pickLabels(many, c, 18, 0, 400, 800).length).toBeLessThanOrEqual(MAX_LABELS);
  });
});
