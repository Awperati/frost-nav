import { describe, it, expect } from 'vitest';
import { parseGeo, parseGoogleNavigation, parseShared, parseIncoming } from '../src/core/intents';
import { parseFlashLink } from '../src/core/flash';
import { loopWaypoints, distanceM, correctScale } from '../src/core/loop';
import { buildRouteRequest, decodePolyline6, mapRoute } from '../src/core/valhalla';
import { nextPrompt, promptDistances, roundDist } from '../src/core/guidance';

describe('intents', () => {
  it('geo with coordinates', () => expect(parseGeo('geo:-33.8688,151.2093')).toEqual({ dest: { lat: -33.8688, lon: 151.2093 }, mode: 'drive' }));
  it('geo q with label', () => expect(parseGeo('geo:0,0?q=-33.87,151.21(Opera House)')?.dest).toEqual({ lat: -33.87, lon: 151.21, label: 'Opera House' }));
  it('geo q with place name', () => expect(parseGeo('geo:0,0?q=Bondi%20Beach')).toEqual({ query: 'Bondi Beach', mode: 'drive' }));
  it('geo 0,0 alone is nothing', () => expect(parseGeo('geo:0,0')).toBeNull());
  it('geo rejects out of range', () => expect(parseGeo('geo:95,10')).toBeNull());
  it('non geo', () => expect(parseGeo('https://x')).toBeNull());
  it('google.navigation coords walking', () => expect(parseGoogleNavigation('google.navigation:q=-37.81,144.96&mode=w')).toEqual({ dest: { lat: -37.81, lon: 144.96 }, mode: 'walk' }));
  it('google.navigation address', () => expect(parseGoogleNavigation('google.navigation:q=1+Smith+St')).toEqual({ query: '1 Smith St', mode: 'drive' }));
  it('google.navigation without q', () => expect(parseGoogleNavigation('google.navigation:mode=d')).toBeNull());
  it('shared maps url with @', () => expect(parseShared('Meet at https://maps.example/@-33.9,151.2,15z')?.dest).toEqual({ lat: -33.9, lon: 151.2 }));
  it('shared bare coords', () => expect(parseShared('-33.9, 151.2')?.dest).toEqual({ lat: -33.9, lon: 151.2 }));
  it('shared address', () => expect(parseShared('12 George St Sydney')).toEqual({ query: '12 George St Sydney', mode: 'drive' }));
  it('shared empty', () => expect(parseShared('   ')).toBeNull());
  it('incoming picks the right parser', () => expect(parseIncoming('google.navigation:q=1,2')?.dest).toEqual({ lat: 1, lon: 2 }));
});

describe('flash deep link', () => {
  it('parses', () => expect(parseFlashLink('frostnav://route?pickup=-33.8,151.2&dropoff=-33.9,151.1&mode=walk')).toEqual({ pickup: { lat: -33.8, lon: 151.2 }, dropoff: { lat: -33.9, lon: 151.1 }, mode: 'walk' }));
  it('defaults to drive', () => expect(parseFlashLink('frostnav://route?pickup=1,2&dropoff=3,4')?.mode).toBe('drive'));
  it('needs both points', () => expect(parseFlashLink('frostnav://route?pickup=1,2')).toBeNull());
  it('rejects other links', () => expect(parseFlashLink('https://x')).toBeNull());
});

describe('loop', () => {
  const start = { lat: -33.8688, lon: 151.2093 };
  it('starts and ends at start', () => { const w = loopWaypoints(start, 5000); expect(w[0]).toEqual(start); expect(w.at(-1)).toEqual(start); expect(w).toHaveLength(6); });
  it('circle perimeter is near target', () => {
    const w = loopWaypoints(start, 10000, 90, 8, 1);
    let sum = 0; for (let i = 1; i < w.length; i++) sum += distanceM(w[i - 1], w[i]);
    expect(sum).toBeGreaterThan(9000); expect(sum).toBeLessThan(10500);
  });
  it('rejects zero distance', () => expect(() => loopWaypoints(start, 0)).toThrow());
  it('scale correction shrinks when route too long', () => expect(correctScale(0.7, 5000, 6250)).toBeCloseTo(0.56));
  it('scale correction clamps', () => expect(correctScale(0.7, 5000, 1)).toBe(1.5));
});

describe('valhalla', () => {
  const a = { lat: 1, lon: 2 }, b = { lat: 3, lon: 4 }, c = { lat: 5, lon: 6 };
  it('driving uses auto', () => expect(buildRouteRequest([a, b], 'drive').costing).toBe('auto'));
  it('walk and run use pedestrian, run has options', () => {
    expect(buildRouteRequest([a, b], 'walk').costing).toBe('pedestrian');
    expect(buildRouteRequest([a, b], 'run').costing_options).toBeTruthy();
  });
  it('middle points are through', () => expect((buildRouteRequest([a, b, c], 'drive').locations as any[]).map(l => l.type)).toEqual(['break', 'through', 'break']));
  it('needs two points', () => expect(() => buildRouteRequest([a], 'drive')).toThrow());
  it('decodes polyline', () => {
    const p = decodePolyline6('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
    expect(p).toHaveLength(3); expect(p[0][1]).toBeCloseTo(3.85, 1);
  });
  it('maps a response', () => {
    const r = mapRoute({ trip: { status: 0, summary: { length: 1.234, time: 99.6 }, legs: [{ shape: '_p~iF~ps|U_ulLnnqC', maneuvers: [{ instruction: 'Turn left onto A St.', type: 15, length: 1.234, time: 99.6, begin_shape_index: 0, end_shape_index: 1 }] }] } });
    expect(r.distanceM).toBe(1234); expect(r.timeS).toBe(100); expect(r.maneuvers[0].text).toMatch(/Turn left/); expect(r.shape).toHaveLength(2);
  });
  it('error response throws', () => expect(() => mapRoute({ error: 'No path could be found', trip: { status: 442, legs: [] } })).toThrow('No route found'));
});

describe('guidance', () => {
  const m = { text: 'Turn left onto A St.', verbal: 'Turn left onto A Street.', type: 15, lengthM: 100, timeS: 10, shapeStart: 4, shapeEnd: 6 };
  it('drivers warn earlier', () => expect(promptDistances(25).far).toBeGreaterThan(promptDistances(1.5).far));
  it('says each prompt once', () => {
    const said = new Set<string>();
    expect(nextPrompt(m, 700, 25, said)?.at).toBe('far');
    expect(nextPrompt(m, 690, 25, said)).toBeNull();
    expect(nextPrompt(m, 200, 25, said)?.at).toBe('near');
    expect(nextPrompt(m, 20, 25, said)?.at).toBe('now');
  });
  it('quiet when far away', () => expect(nextPrompt(m, 5000, 25, new Set())).toBeNull());
  it('says short distances to the nearest ten', () => { expect(roundDist(78)).toBe('80 metres'); expect(roundDist(4)).toBe('10 metres'); expect(roundDist(196)).toBe('200 metres'); });
  it('rounds distances', () => { expect(roundDist(480)).toBe('500 metres'); expect(roundDist(1500)).toBe('1.5 kilometres'); expect(roundDist(2000)).toBe('2 kilometres'); });
});
