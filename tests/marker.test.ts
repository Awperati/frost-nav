import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { destinationMarker, houseNumberOf } from '../src/core/marker';
import { mapPhoton } from '../src/core/geocode';

const hit = { geometry: { coordinates: [149.19018121, -21.16382192] }, properties: { housenumber: '49', street: 'Bridge Road', locality: 'South Mackay' } };
const dest = mapPhoton({ features: [hit] })[0].place;
// the route ends on Bridge Road in front of the property: ~34 m north of the G-NAF point (measured from the map tile)
const shape: [number, number][] = [[149.1850, -21.1700], [149.19013, -21.16349]];

describe('the destination pin', () => {
  it('sits at the end of the route, not at the property point behind the house', () => {
    const m = destinationMarker(shape, dest)!;
    expect(m).toEqual({ lat: -21.16349, lon: 149.19013, text: '49' });
    expect(m.lat).not.toBe(dest.lat);
  });
  it('the house number comes from the address label', () => {
    for (const [label, n] of [['49 Bridge Road', '49'], ['49A Bridge Road', '49A'], ['49-51 Bridge Road', '49-51'], ['12 George Street', '12'], ['  7 X St', '7']] as const) expect(houseNumberOf({ lat: 0, lon: 0, label, street: 'x' }), label).toBe(n);
  });
  it('a named place, a suburb or a pasted point has a pin but no number', () => {
    expect(destinationMarker(shape, { lat: -21.1, lon: 149.2, label: 'Mater Hospital' })!.text).toBe('');
    expect(destinationMarker(shape, { lat: -21.1, lon: 149.2, label: '7 Fake Road' })!.text).toBe(''); // no street = not a numbered address result
    expect(destinationMarker(shape, { lat: -21.1, lon: 149.2 })!.text).toBe('');
  });
  it('no pin for a loop, an empty route or a broken end', () => {
    expect(destinationMarker(shape, null)).toBeNull(); expect(destinationMarker([], dest)).toBeNull(); expect(destinationMarker(null, dest)).toBeNull(); expect(destinationMarker([[NaN, 1]], dest)).toBeNull();
  });
  it('App draws it from the route and the destination, as a map marker', () => {
    const app = readFileSync('App.tsx', 'utf8').replace(/\r\n/g, '\n');
    expect(app).toContain('destinationMarker(route?.shape, dest)'); expect(app).toContain('<Marker id="dest"'); expect(app).toContain('anchor="bottom"');
  });
});
