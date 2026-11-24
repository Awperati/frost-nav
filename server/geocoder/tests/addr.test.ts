import { describe, expect, it } from 'vitest';
import { openDb } from '../src/core.ts';
import { MAX_BOX_DEG, addressesIn, buildAddrIndex, parseBox } from '../src/addr.ts';

const src = openDb(':memory:');
src.exec('CREATE TABLE places (hn TEXT, street TEXT, lat REAL, lon REAL)');
src.exec("INSERT INTO places VALUES ('49','Bridge Road',-21.16382192,149.19018121),('47','Bridge Road',-21.16385216,149.19041515),('51','Bridge Road',-21.16379435,149.18998444),('','Bridge Road',-21.1638,149.1902),('7','',-21.1638,149.1902),('12','George Street',-33.86,151.2),('123456789','Long Number Road',-21.1638,149.1902)");
const out = openDb(':memory:');
describe('the house-number index', () => {
  it('holds numbered addresses with a street only, and not absurdly long numbers', () => expect(buildAddrIndex(src, out)).toBe(4));
  it('answers a box with the numbers in it at their exact points', () => {
    const r = addressesIn(out, { south: -21.1645, west: 149.1895, north: -21.1632, east: 149.1910 });
    expect(r.map((p) => p.hn).sort()).toEqual(['47', '49', '51']); expect(r.find((p) => p.hn === '49')).toEqual({ hn: '49', lat: -21.163822, lon: 149.190181 });
  });
  it('a box elsewhere gets nothing from here', () => expect(addressesIn(out, { south: -33.87, west: 151.19, north: -33.85, east: 151.21 }).map((p) => p.hn)).toEqual(['12']));
  it('never returns more than the cap', () => expect(addressesIn(out, { south: -90, west: -180, north: 90, east: 180 }, 99999).length).toBeLessThanOrEqual(800));
});
describe('the box the phone sends', () => {
  const q = (s: string) => new URLSearchParams(s);
  it('accepts a screen-sized box', () => expect(parseBox(q('s=-21.1645&w=149.1895&n=-21.1632&e=149.191'))).toEqual({ south: -21.1645, west: 149.1895, north: -21.1632, east: 149.191 }));
  it('refuses a missing, broken, upside-down or huge box (no scanning the country)', () => {
    for (const s of ['', 's=1&w=2&n=3', 's=a&w=2&n=3&e=4', 's=2&w=2&n=1&e=4', 's=-21&w=149&n=-20&e=150', `s=0&w=0&n=${MAX_BOX_DEG + 0.001}&e=0.001`, 's=95&w=0&n=96&e=0.001']) expect(parseBox(q(s)), s).toBeNull();
  });
});
