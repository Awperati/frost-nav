import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CELL_DEG, CLOSE_ZOOM, LABEL_ZOOM, MAX_LABELS, addressesUrl, cameraZoom, cellsFor, inFreeArea, metresPerPixel, missingCells, parseAddresses, pickLabels, showsNumbers, toPixels, viewBox } from '../src/core/houseLabels';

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

describe('the request and the answer', () => {
  it('asks for one square by its four sides', () => expect(addressesUrl('https://x/addresses', { south: -21.1656, west: 149.1882, north: -21.1616, east: 149.1922 })).toBe('https://x/addresses?s=-21.165600&w=149.188200&n=-21.161600&e=149.192200'));
  it('keeps real numbers and drops junk, never throws', () => {
    expect(parseAddresses([{ hn: '49', lat: -21.16, lon: 149.19 }, { hn: '', lat: 1, lon: 1 }, { hn: '1234567890', lat: 1, lon: 1 }, { hn: '7', lat: 'x', lon: 1 }, null, { hn: '8', lat: 99, lon: 1 }])).toEqual([{ hn: '49', lat: -21.16, lon: 149.19 }]);
    for (const j of [null, undefined, {}, 'x', 5]) expect(parseAddresses(j)).toEqual([]);
  });
  it('a square already loaded, or one that failed less than a minute ago, is not asked for again', () => {
    const have = new Map([['a', 1]]), failed = new Map([['b', 1000]]);
    expect(missingCells(['a', 'b', 'c'], have, failed, 30_000)).toEqual(['c']); expect(missingCells(['a', 'b', 'c'], have, failed, 70_000)).toEqual(['b', 'c']);
  });
});
describe('zooming in close to the house', () => {
  it('driving (zoom 16.5) comes in to show numbers within 400 m of a numbered address, not before, and never zooms out', () => {
    expect(cameraZoom(16.5, 900)).toBe(16.5); expect(cameraZoom(16.5, null)).toBe(16.5); expect(cameraZoom(16.5, 400)).toBe(CLOSE_ZOOM); expect(showsNumbers(CLOSE_ZOOM)).toBe(true); expect(cameraZoom(18, 100)).toBe(18);
  });
});
describe('wiring', () => {
  const app = readFileSync('App.tsx', 'utf8').split('\r\n').join('\n'), comp = readFileSync('src/HouseNumbers.tsx', 'utf8');
  it('App draws the numbers under the arrow, with the camera zoom', () => { expect(app).toContain('<HouseNumbers center={shown} zoom={zoomNow}'); expect(app).toContain('zoom={zoomNow}'); expect(app.indexOf('<HouseNumbers')).toBeLessThan(app.indexOf('<PuckLayers')); });
  it('nothing happens below zoom 17: no fetch, no views', () => { expect(comp).toContain('const on = !!center && showsNumbers(zoom)'); expect(comp).toContain('if (!on) return;'); expect(comp).toContain('if (!on) return null;'); });
  it('failures are quiet and not retried for a minute; at most 4 requests at once', () => { expect(comp).toContain('failed.current.set(k, Date.now())'); expect(comp).toContain('loading.current.size >= 4'); });
  it('the labels are hidden from screen readers and cannot be touched', () => expect(comp).toContain('importantForAccessibility="no-hide-descendants" pointerEvents="none"'));
  it('goes through our own login (the auth header) to our own server', () => { const api = readFileSync('src/api.ts', 'utf8'); expect(api).toContain('addressesUrl(config.addresses, box), { headers: authHeader() }'); expect(readFileSync('src/config.ts', 'utf8')).toContain('addresses: `${base}/addresses`'); });
});

describe('numbers stay out from under the panels', () => {
  it('a label under the top panel, under the buttons, or off the screen is dropped; the open map keeps its numbers', () => {
    expect(inFreeArea({ x: 200, y: 100 }, 400, 800, 200, 300)).toBe(false);  // under the route text
    expect(inFreeArea({ x: 200, y: 700 }, 400, 800, 200, 300)).toBe(false);  // under the buttons
    expect(inFreeArea({ x: 200, y: 450 }, 400, 800, 200, 300)).toBe(true);
    expect(inFreeArea({ x: -30, y: 450 }, 400, 800, 200, 300)).toBe(false); expect(inFreeArea({ x: 420, y: 450 }, 400, 800, 200, 300)).toBe(false);
  });
  it('the screen asks the map where each label is, and the panels report their size', () => {
    const comp = readFileSync('src/HouseNumbers.tsx', 'utf8'), app = readFileSync('App.tsx', 'utf8').split('\r\n').join('\n');
    expect(comp).toContain('mapRef.current!.project([l.lon, l.lat])'); expect(comp).toContain('inFreeArea({ x: px[i][0], y: px[i][1] }, width, height, topPx, bottomPx, 10, leftPx)'); expect(comp).toContain('(clear ?? labels).map(');
    expect(app).toContain('<Map ref={mapRef}'); expect(app).toContain('setTopH(Math.round(e.nativeEvent.layout.y + e.nativeEvent.layout.height))'); expect(app).toContain('mapRef={mapRef} topPx={land ? 28 : topH} bottomPx={land ? 0 : bottomH} leftPx={mapLeft}');
  });
});
