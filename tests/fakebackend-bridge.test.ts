import { describe, expect, it } from 'vitest';
import { makeHandler, TEST_TOKEN } from '../tools/fake-backend/handler';
import { mapRoute } from '../src/core/valhalla';
import { mapPhoton } from '../src/core/geocode';

const h = makeHandler('tools/fake-backend/recorded', null, null);
const call = (path: string, body?: unknown, q = '') => h({ method: body ? 'POST' : 'GET', path, query: new URLSearchParams(q), headers: { authorization: `Bearer ${TEST_TOKEN}` }, body });

describe('the test backend knows 49 Bridge Road', () => {
  it('finds the address with its street', () => {
    const p = mapPhoton(call('/search', undefined, 'q=49 Bridge Road').json)[0].place;
    expect(p).toMatchObject({ label: '49 Bridge Road', street: 'Bridge Road' });
  });
  it('routes along the street from the west and ends on it, about 34 m north of the address point', () => {
    const r = mapRoute(call('/route', { costing: 'auto', locations: [{ lat: -21.14, lon: 149.17 }, { lat: -21.16382192, lon: 149.19018121 }] }).json);
    const end = r.shape[r.shape.length - 1];
    expect(end[1] - -21.16382192).toBeCloseTo(0.000306, 6); expect(r.shape[0][0]).toBeLessThan(end[0]); expect(r.maneuvers.map((m) => m.type)).toEqual([1, 4]);
  });
  it('a route elsewhere is still a recorded one', () => expect(call('/route', { costing: 'auto', locations: [{ lat: -21.12, lon: 149.17 }, { lat: -21.13, lon: 149.166 }] }).status).toBe(200));
});
