// Three gaps found by reading the app: a link opened at start could wipe Home and Work; "Paste place" ignored an address;
// a routing refusal always read "No route found". Plus: a search answer that is not the address typed must never be taken by itself.
import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ base: '' }));
vi.mock('../src/auth', () => ({ authHeader: () => ({}) }));
vi.mock('../src/config', () => ({ config: { get valhalla() { return `${state.base}/route`; }, get search() { return `${state.base}/search`; }, trace: '', isochrone: '', addresses: '' } }));
import { fetchRoute, searchPlaces } from '../src/api';
import { describeFailure } from '../src/core/failure';
import { autoPick, mapPhoton } from '../src/core/geocode';
import { pasted } from '../src/core/intents';
import { loadFirst } from '../src/core/loadFirst';
import { addRecent, emptyPlaces, parsePlaces, serializePlaces, type PlacesState } from '../src/core/places';

const app = readFileSync(join(process.cwd(), 'App.tsx'), 'utf8').replace(/\r\n/g, '\n');
const feature = (props: object) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [151.67, -30.51] }, properties: props });

// answers exactly as our Valhalla does (codes and texts read from the Pi on 27 Nov)
const REFUSALS: Record<string, [number, string]> = { '1': [154, 'Path distance exceeds the max distance limit: 250000 meters'], '2': [171, 'No suitable edges near location'], '3': [442, 'No path could be found for input'] };
let server: Server;
beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      if (req.url!.startsWith('/search')) { res.writeHead(200); return void res.end(JSON.stringify({ features: [feature({ name: 'Beardy Street', street: 'Beardy Street', number_not_found: '10' })] })); }
      const [code, error] = REFUSALS[String(JSON.parse(body).locations[1].lat)];
      res.writeHead(400, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error_code: code, error, status_code: 400 }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  state.base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => { server.closeAllConnections(); server.close(); });

describe('saved places while the phone is still reading them', () => {
  it('a place added at start waits for the stored ones: Home and Work are not written over', async () => {
    let stored = serializePlaces({ home: { lat: -21, lon: 149, label: 'Home St' }, work: { lat: -21.1, lon: 149.1, label: 'Work St' }, recent: [] });
    let screen: PlacesState = emptyPlaces();
    const slowLoad = () => new Promise<PlacesState>((r) => setTimeout(() => r(parsePlaces(stored)), 20));
    const after = loadFirst(slowLoad, (s) => { screen = s; });
    await new Promise<void>((done) => after(() => { screen = addRecent(screen, { lat: -30.51, lon: 151.67, label: 'Shared pin' }); stored = serializePlaces(screen); done(); }));
    expect(parsePlaces(stored)).toMatchObject({ home: { label: 'Home St' }, work: { label: 'Work St' }, recent: [{ label: 'Shared pin' }] });
  });
  it('a read that fails does not block changes for ever', async () => {
    const after = loadFirst(() => Promise.reject(new Error('locked')), () => {});
    await expect(new Promise((done) => after(() => done('changed')))).resolves.toBe('changed');
  });
  it('the app changes saved places only through it', () => {
    expect(app).toContain('const updatePlaces = (f: (p: PlacesState) => PlacesState) => afterPlaces(() => setPlaces(');
  });
});

describe('Paste place', () => {
  it('takes a point or a link with a point as the destination', () => {
    expect(pasted('-21.14, 149.19')).toMatchObject({ dest: { lat: -21.14, lon: 149.19 } });
    expect(pasted('geo:0,0?q=-21.14,149.19(Cafe)')).toMatchObject({ dest: { label: 'Cafe' } });
  });
  it('puts an address (also one over several lines) into the search box', () => {
    expect(pasted(' 49 Bridge Road\nSouth Mackay QLD 4740 ')).toEqual({ search: '49 Bridge Road South Mackay QLD 4740' });
  });
  it('gives nothing for an empty clipboard, a link with no place in it, or a page of text', () => {
    for (const t of ['', '  ', 'ab', 'https://example.com/a/b', 'see https://example.com', 'x '.repeat(200)]) expect(pasted(t), t).toBeNull();
  });
  it('the button uses it', () => { expect(app).toContain('const r = pasted(await Clipboard.getStringAsync());'); });
});

describe('an answer that is not the address asked for', () => {
  it('is marked when the number was not found or no such address is near, and is not taken by itself', async () => {
    const r = await searchPlaces('10 Beardy Street', null);
    expect(r[0]).toMatchObject({ title: 'Beardy Street', subtitle: 'No number 10 found here', inexact: 'No number 10 found here' });
    expect(autoPick(r)).toBeNull();
    expect(autoPick(mapPhoton({ features: [feature({ name: '10 Beardy Street', note: 'No address like that near you' })] }))).toBeNull();
  });
  it('an exact answer is taken, an empty list gives nothing', () => {
    expect(autoPick(mapPhoton({ features: [feature({ housenumber: '12', street: 'Beardy Street' })] }))?.title).toBe('12 Beardy Street');
    expect(autoPick([])).toBeNull();
  });
  it('a shared address that is not found shows the list instead of starting a route', () => { expect(app).toContain('const best = autoPick(r);'); });
});

describe('the router says no', () => {
  const ask = async (code: '1' | '2' | '3', mode: 'drive' | 'walk') => describeFailure(await fetchRoute([{ lat: -21, lon: 149 }, { lat: Number(code), lon: 151 }], mode).then(() => { throw new Error('routed'); }, (e) => e)).message;
  it('too far on foot says so and what to do', async () => { expect(await ask('1', 'walk')).toBe('Too far to walk or run (over 250 km). Pick Drive.'); expect(await ask('1', 'drive')).toBe('Too far to plan a route there.'); });
  it('no road near the pin', async () => { expect(await ask('2', 'drive')).toBe('No road near that place.'); });
  it('anything else stays "No route found"', async () => { expect(await ask('3', 'drive')).toBe('No route found between those places.'); });
});
