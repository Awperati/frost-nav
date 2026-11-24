import { describe, expect, it } from 'vitest';
import { mapPhoton } from '../src/core/geocode';
import { buildRouteRequest } from '../src/core/valhalla';
import { makeTrip, parseTrip, serializeTrip } from '../src/core/trip';

// 49 Bridge Road, South Mackay: G-NAF has only a property centroid for it, set back from the road. The route end must be matched to Bridge Road itself.
const hit = { geometry: { coordinates: [149.19018121, -21.16382192] }, properties: { housenumber: '49', street: 'Bridge Road', locality: 'South Mackay', postcode: '4740', state: 'Queensland' } };
const me = { lat: -21.1417, lon: 149.1861 };

describe('a numbered address keeps its street', () => {
  it('the search result carries the street', () => expect(mapPhoton({ features: [hit] })[0].place).toEqual({ lat: -21.16382192, lon: 149.19018121, label: '49 Bridge Road', street: 'Bridge Road' }));
  it('a named place or a suburb has no street to match', () => {
    const p = mapPhoton({ features: [{ geometry: { coordinates: [149.2, -21.1] }, properties: { name: 'Mater Hospital', street: 'Bridge Road' } }, { geometry: { coordinates: [149.2, -21.1] }, properties: { city: 'Mackay' } }] });
    expect(p[0].place.street).toBeUndefined(); expect(p[1].place.street).toBeUndefined();
  });
  it('on foot, the end of a numbered address is kept to real streets (not the footpath beside the property); by car nothing is added', () => {
    const dest = mapPhoton({ features: [hit] })[0].place;
    const walk = buildRouteRequest([me, dest], 'walk').locations as any[], run = buildRouteRequest([me, dest], 'run').locations as any[];
    expect(walk[1]).toMatchObject({ lat: -21.16382192, lon: 149.19018121, type: 'break', search_filter: { min_road_class: 'residential' } }); expect(run[1].search_filter).toEqual({ min_road_class: 'residential' });
    expect(walk[0].search_filter).toBeUndefined();
    expect((buildRouteRequest([me, dest], 'drive').locations as any[])[1]).toEqual({ lat: -21.16382192, lon: 149.19018121, type: 'break' });
    const three = buildRouteRequest([me, { ...me, street: 'X' }, dest], 'walk').locations as any[]; expect(three[1].search_filter).toBeUndefined(); expect(three[2].search_filter).toBeTruthy();
  });
  it('a named place on foot is sent as before', () => expect((buildRouteRequest([me, { lat: -21.1, lon: 149.2, label: 'Mater Hospital' }], 'walk').locations as any[])[1]).toEqual({ lat: -21.1, lon: 149.2, type: 'break' }));
  it('a destination without a street is sent as before', () => expect((buildRouteRequest([me, { lat: -21.2, lon: 149.2 }], 'drive').locations as any[])[1]).toEqual({ lat: -21.2, lon: 149.2, type: 'break' }));
  it('a saved trip keeps the street, so a resumed trip ends on the same street', () => {
    const t = makeTrip('drive', mapPhoton({ features: [hit] })[0].place, 1000);
    expect(parseTrip(serializeTrip(t), 2000)?.dest.street).toBe('Bridge Road');
    expect(parseTrip(JSON.stringify({ ...t, dest: { ...t.dest, street: 5 } }), 2000)).toBeNull();
  });
});
