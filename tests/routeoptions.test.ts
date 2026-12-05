import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROUTE_OPTION_ROWS, anyRouteOption, autoCostingOptions, emptyRouteOptions, parseRouteOptions, routeOptionsChip, routeOptionsRefusal, routeOptionsRefusalText, serializeRouteOptions, type RouteOptions } from '../src/core/routeOptions';
import { buildRouteRequest, mapRoute } from '../src/core/valhalla';
import { PlainError } from '../src/core/failure';
import { FIRST_LOAD_TIMEOUT_MS, loadFirst } from '../src/core/loadFirst';

const A = { lat: -21.14, lon: 149.19 }, B = { lat: -21.15, lon: 149.2 };
const drive = (o?: RouteOptions) => buildRouteRequest([A, B], 'drive', 'en-AU', o);
const opts = (avoidTolls: boolean, avoidMotorways: boolean, avoidUnpaved: boolean): RouteOptions => ({ avoidTolls, avoidMotorways, avoidUnpaved });

const CASES: { name: string; o: RouteOptions; expected: unknown }[] = [
  { name: 'none', o: opts(false, false, false), expected: undefined },
  { name: 'tolls', o: opts(true, false, false), expected: { auto: { use_tolls: 0 } } },
  { name: 'motorways', o: opts(false, true, false), expected: { auto: { use_highways: 0 } } },
  { name: 'unpaved', o: opts(false, false, true), expected: { auto: { exclude_unpaved: true } } },
  { name: 'tolls and motorways', o: opts(true, true, false), expected: { auto: { use_tolls: 0, use_highways: 0 } } },
  { name: 'tolls and unpaved', o: opts(true, false, true), expected: { auto: { use_tolls: 0, exclude_unpaved: true } } },
  { name: 'motorways and unpaved', o: opts(false, true, true), expected: { auto: { use_highways: 0, exclude_unpaved: true } } },
  { name: 'all three', o: opts(true, true, true), expected: { auto: { use_tolls: 0, use_highways: 0, exclude_unpaved: true } } },
];

describe('the Valhalla request with route options', () => {
  it('with every option off it is byte-for-byte the request we sent before the feature', () => {
    const golden = '{"locations":[{"lat":-21.14,"lon":149.19,"type":"break"},{"lat":-21.15,"lon":149.2,"type":"break"}],"costing":"auto","directions_options":{"units":"kilometers","language":"en-AU"}}';
    expect(JSON.stringify(drive())).toBe(golden);
    expect(JSON.stringify(drive(emptyRouteOptions()))).toBe(golden);
    expect((drive() as any).costing_options).toBeUndefined();
  });
  for (const c of CASES) {
    it(`${c.name}: exactly the expected auto costing_options`, () => expect((drive(c.o) as any).costing_options).toEqual(c.expected));
  }
  it('walk and run never get the options, even with all of them on', () => {
    const all = opts(true, true, true);
    const walk = buildRouteRequest([A, B], 'walk', 'en-AU', all) as any;
    expect(walk.costing_options).toBeUndefined();
    expect(JSON.stringify(buildRouteRequest([A, B], 'walk', 'en-AU', all))).toBe(JSON.stringify(buildRouteRequest([A, B], 'walk')));
    const run = buildRouteRequest([A, B], 'run', 'en-AU', all) as any;
    expect(run.costing_options).toEqual({ pedestrian: { walking_speed: 9, use_hills: 0.3, walkway_factor: 0.9 } });
    expect(JSON.stringify(buildRouteRequest([A, B], 'run', 'en-AU', all))).toBe(JSON.stringify(buildRouteRequest([A, B], 'run')));
  });
  it('the costing helper is empty for all-off and lists only what is on', () => {
    expect(autoCostingOptions(emptyRouteOptions())).toBeNull();
    expect(autoCostingOptions(opts(false, true, true))).toEqual({ use_highways: 0, exclude_unpaved: true });
  });
});

describe('reading and writing the stored choice', () => {
  it('round-trips', () => {
    for (const c of CASES) expect(parseRouteOptions(serializeRouteOptions(c.o))).toEqual(c.o);
  });
  it('missing or garbled JSON means every option off, never a crash', () => {
    for (const raw of [null, undefined, '', 'not json', '{not json', '[]', 'null', '"x"', '5', 'true']) expect(parseRouteOptions(raw as string)).toEqual(emptyRouteOptions());
  });
  it('a partial or wrongly typed value keeps the parts that are a plain true and defaults the rest', () => {
    expect(parseRouteOptions('{}')).toEqual(emptyRouteOptions());
    expect(parseRouteOptions('{"avoidTolls":true}')).toEqual(opts(true, false, false));
    expect(parseRouteOptions('{"avoidMotorways":true,"avoidUnpaved":false}')).toEqual(opts(false, true, false));
    expect(parseRouteOptions('{"avoidTolls":"true","avoidMotorways":1,"avoidUnpaved":"yes"}')).toEqual(emptyRouteOptions());
    expect(parseRouteOptions('{"avoidTolls":true,"extra":"ignored"}')).toEqual(opts(true, false, false));
  });
  it('serializes all three booleans so an old partial value is corrected', () => {
    expect(serializeRouteOptions(opts(true, false, true))).toBe('{"avoidTolls":true,"avoidMotorways":false,"avoidUnpaved":true}');
  });
  it('the chip lists the options that are on, in a fixed order, or nothing', () => {
    const texts: [RouteOptions, string | null][] = [
      [opts(false, false, false), null],
      [opts(true, false, false), 'Avoiding tolls'],
      [opts(false, true, false), 'Avoiding motorways'],
      [opts(false, false, true), 'Avoiding unpaved'],
      [opts(true, true, false), 'Avoiding tolls, Avoiding motorways'],
      [opts(true, false, true), 'Avoiding tolls, Avoiding unpaved'],
      [opts(false, true, true), 'Avoiding motorways, Avoiding unpaved'],
      [opts(true, true, true), 'Avoiding tolls, Avoiding motorways, Avoiding unpaved'],
    ];
    for (const [o, text] of texts) expect(routeOptionsChip(o)).toBe(text);
    expect(anyRouteOption(opts(false, false, false))).toBe(false);
    expect(anyRouteOption(opts(false, false, true))).toBe(true);
  });
  it('the no-route text offers to turn the options off only when one is on', () => {
    expect(routeOptionsRefusalText(emptyRouteOptions())).toBe('No route found between those places.');
    expect(routeOptionsRefusalText(opts(true, false, false))).toBe('No route found with those route options. Turn them off and try again.');
    expect(routeOptionsRefusalText(opts(false, false, true))).toBe('No route found with those route options. Turn them off and try again.');
  });
  it('the three switches have a label and a one-line help each', () => {
    expect(ROUTE_OPTION_ROWS.map((r) => r.key)).toEqual(['avoidTolls', 'avoidMotorways', 'avoidUnpaved']);
    for (const r of ROUTE_OPTION_ROWS) { expect(r.label.length).toBeGreaterThan(0); expect(r.help.length).toBeGreaterThan(0); expect(r.help).not.toContain('\n'); }
  });
});

const store = new Map<string, string>();
const secure = vi.hoisted(() => ({ getItemAsync: vi.fn(), setItemAsync: vi.fn(), deleteItemAsync: vi.fn() }));
vi.mock('expo-secure-store', () => secure);
vi.mock('../src/auth', () => ({ authHeader: () => ({}) }));
vi.mock('../src/config', () => ({ config: { valhalla: 'http://x/route', search: '', trace: '', isochrone: '', addresses: '', base: '' } }));
import { loadRouteOptions, saveRouteOptions, wipeRouteOptions } from '../src/routeOptionsStore';
import { fetchRoute } from '../src/api';

describe('the route options store (encrypted store on the phone)', () => {
  beforeEach(() => {
    store.clear();
    secure.getItemAsync.mockReset().mockImplementation(async (k: string) => store.get(k) ?? null);
    secure.setItemAsync.mockReset().mockImplementation(async (k: string, v: string) => { store.set(k, v); });
    secure.deleteItemAsync.mockReset().mockImplementation(async (k: string) => { store.delete(k); });
  });
  afterEach(() => { vi.unstubAllGlobals(); });
  it('remembers the choice under frostnav.routeoptions', async () => {
    await saveRouteOptions(opts(true, false, true));
    expect(secure.setItemAsync).toHaveBeenCalledWith('frostnav.routeoptions', serializeRouteOptions(opts(true, false, true)));
    expect(await loadRouteOptions()).toEqual(opts(true, false, true));
  });
  it('garbled stored text gives all off', async () => {
    store.set('frostnav.routeoptions', '{not json');
    expect(await loadRouteOptions()).toEqual(emptyRouteOptions());
  });
  it('a locked key store means all off and no crash, when reading, writing or wiping', async () => {
    secure.getItemAsync.mockRejectedValueOnce(new Error('keystore')); expect(await loadRouteOptions()).toEqual(emptyRouteOptions());
    secure.setItemAsync.mockRejectedValueOnce(new Error('keystore')); await expect(saveRouteOptions(opts(true, true, true))).resolves.toBeUndefined();
    secure.deleteItemAsync.mockRejectedValueOnce(new Error('keystore')); await expect(wipeRouteOptions()).resolves.toBeUndefined();
  });
});

describe('a re-route uses the saved options', () => {
  beforeEach(() => {
    store.clear();
    secure.getItemAsync.mockReset().mockImplementation(async (k: string) => store.get(k) ?? null);
    secure.setItemAsync.mockReset().mockImplementation(async (k: string, v: string) => { store.set(k, v); });
  });
  afterEach(() => { vi.unstubAllGlobals(); });
  it('the saved choice, read back, builds the request with the auto costing options', async () => {
    await saveRouteOptions(opts(true, false, true));
    const saved = await loadRouteOptions();
    expect((buildRouteRequest([A, B], 'drive', 'en-AU', saved) as any).costing_options).toEqual({ auto: { use_tolls: 0, exclude_unpaved: true } });
  });
  it('fetchRoute (what the reroute calls) sends them in the POST body', async () => {
    const bodies: any[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ trip: { status: 0, summary: { length: 1, time: 60 }, legs: [{ shape: '??', maneuvers: [] }] } }), { status: 200 });
    }));
    await fetchRoute([A, B], 'drive', opts(true, false, true));
    expect(bodies).toHaveLength(1);
    expect(bodies[0].costing).toBe('auto');
    expect(bodies[0].costing_options).toEqual({ auto: { use_tolls: 0, exclude_unpaved: true } });
  });
});

describe('the app wires it up', () => {
  const app = readFileSync(join(process.cwd(), 'App.tsx'), 'utf8');
  it('re-plans the route when the stored options change', () => expect(app).toContain('[dest, mode, pos === null, routeOptions, optionsReady]'));
  it('a reroute during a drive keeps the saved options', () => expect(app).toContain('const usedOptions = routeOptionsRef.current'));
  it('offers to turn the options off when the engine finds no route', () => {
    expect(app).toContain('failRoute');
    expect(app).toContain('Turn route options off');
    expect(app).toContain('routeOptionsRefusal(e, usedMode, usedOptions)');
  });
});

describe('which refusal offers to turn the route options off', () => {
  const plain = (message: string, code?: number) => new PlainError(message, code);
  it('a drive request that carried an option, refused for no route, offers to turn them off', () => {
    expect(routeOptionsRefusal(plain('No route found between those places.'), 'drive', opts(true, false, false))).toBe('No route found with those route options. Turn them off and try again.');
    expect(routeOptionsRefusal(plain('No route found between those places.', 442), 'drive', opts(false, false, true))).toBe('No route found with those route options. Turn them off and try again.');
  });
  it('walk and run keep their normal message and Retry, even with every option saved on', () => {
    expect(routeOptionsRefusal(plain('No route found between those places.'), 'walk', opts(true, true, true))).toBeNull();
    expect(routeOptionsRefusal(plain('No route found between those places.'), 'run', opts(true, true, true))).toBeNull();
  });
  it('the engine\'s own too-far (154) and no-road (171) answers are not blamed on the options', () => {
    expect(routeOptionsRefusal(plain('Too far to plan a route there.', 154), 'drive', opts(true, true, true))).toBeNull();
    expect(routeOptionsRefusal(plain('No road near that place.', 171), 'drive', opts(true, true, true))).toBeNull();
  });
  it('no option on, or not one of our plain errors, keeps the normal path', () => {
    expect(routeOptionsRefusal(plain('No route found between those places.'), 'drive', emptyRouteOptions())).toBeNull();
    expect(routeOptionsRefusal(new Error('boom'), 'drive', opts(true, false, false))).toBeNull();
  });
  it('mapRoute carries the engine code into the error so the app can tell them apart', () => {
    const caught = (body: unknown) => { try { mapRoute(body); } catch (e) { return e; } return null; };
    const far = caught({ error_code: 154 });
    expect(far).toBeInstanceOf(PlainError);
    expect((far as PlainError).errorCode).toBe(154);
    expect(routeOptionsRefusal(far, 'drive', opts(true, false, false))).toBeNull();
    const generic = caught({});
    expect(routeOptionsRefusal(generic, 'drive', opts(true, false, false))).not.toBeNull();
  });
});

describe('the stored options are read before the first route request', () => {
  const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
  it('the screen is not ready until the stored options are in, then a queued change sees them', async () => {
    const stored = opts(true, false, true);
    let shown = emptyRouteOptions(), ready = false;
    let markReady!: () => void;
    const readyP = new Promise<void>((r) => { markReady = r; });
    const after = loadFirst(() => Promise.resolve(stored), (s) => { shown = s; }, { onReady: () => { ready = true; markReady(); } });
    expect(ready).toBe(false);
    await readyP;
    expect(ready).toBe(true);
    expect(shown).toEqual(stored);
    let changed = false;
    after(() => { shown = opts(false, true, false); changed = true; });
    await flush();
    expect(changed).toBe(true);
    expect(shown).toEqual(opts(false, true, false));
  });
  it('a read that hangs releases the screen after the fallback, and its late answer cannot turn an option back on', async () => {
    vi.useFakeTimers();
    try {
      let resolveLoad!: (v: RouteOptions) => void;
      const puts: RouteOptions[] = [];
      let shown = emptyRouteOptions(), ready = false;
      const after = loadFirst(() => new Promise<RouteOptions>((r) => { resolveLoad = r; }), (s) => { puts.push(s); shown = s; }, { onReady: () => { ready = true; }, timeoutMs: FIRST_LOAD_TIMEOUT_MS });
      after(() => { shown = emptyRouteOptions(); });
      expect(ready).toBe(false);
      await vi.advanceTimersByTimeAsync(FIRST_LOAD_TIMEOUT_MS);
      expect(ready).toBe(true);
      expect(shown).toEqual(emptyRouteOptions());
      resolveLoad(opts(true, true, true)); // the stored read lands late
      await flush();
      expect(puts).toEqual([]); // it did not overwrite what the person asked for
      expect(shown).toEqual(emptyRouteOptions());
    } finally { vi.useRealTimers(); }
  });
  it('the app waits for the stored options before its first route request', () => {
    const app = readFileSync(join(process.cwd(), 'App.tsx'), 'utf8').replace(/\r\n/g, '\n');
    expect(app).toContain('if (!from || !dest || !optionsReady) return;');
    expect(app).toContain('loadFirst(loadRouteOptions, setRouteOptions, { onReady: () => setOptionsReady(true), timeoutMs: FIRST_LOAD_TIMEOUT_MS })');
  });
  it('turning the options off goes through updateRouteOptions so a pending read cannot put one back on', () => {
    const app = readFileSync(join(process.cwd(), 'App.tsx'), 'utf8').replace(/\r\n/g, '\n');
    expect(app).toContain("const turnRouteOptionsOff = () => { setOffOptionsHint(false); setOptionsOpen(false); setMsg(''); updateRouteOptions(() => emptyRouteOptions()); };");
    expect(app).not.toContain('const n = emptyRouteOptions(); setRouteOptions(n); saveRouteOptions(n);');
  });
});
