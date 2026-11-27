// The search box's bad days, against a real local server that behaves badly: offline, geocoder down, too slow, nothing found, too many.
// Every one must end in clear words; none may leave "Searching…" for ever.
import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ search: '' }));
vi.mock('../src/auth', () => ({ authHeader: () => ({}) }));
vi.mock('../src/config', () => ({ config: { get search() { return state.search; }, valhalla: '', trace: '', isochrone: '', base: '' } }));
import { searchPlaces } from '../src/api';
import { NetworkError, RateLimitedError, TimeoutError, describeFailure } from '../src/core/failure';
import { busyWaitMs, searchRowText } from '../src/core/geocode';

let server: Server, url = '';
beforeAll(async () => {
  server = createServer((req, res) => {
    const q = new URL(req.url!, 'http://x').searchParams.get('q');
    if (q === 'down') { res.writeHead(502); return void res.end('bad gateway'); }
    if (q === 'busy') { res.writeHead(429, { 'retry-after': '7' }); return void res.end(); }
    if (q === 'slow') return; // never answers
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ features: [] }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as { port: number }).port}/search`; state.search = url;
});
afterAll(() => { server.closeAllConnections(); server.close(); });
const failure = async (q: string) => describeFailure(await searchPlaces(q, null).then(() => { throw new Error('no error'); }, (e) => e));

describe('each bad day says something clear', () => {
  it('geocoder down (502): "The server had a problem", with a Retry', async () => { const f = await failure('down'); expect(f).toMatchObject({ kind: 'server', retry: true }); expect(f.message).toContain('502'); });
  it('nothing found: an empty list, and the line says so', async () => {
    expect(await searchPlaces('nothing here', null)).toEqual([]);
    expect(searchRowText('nothing here', { q: 'nothing here', kind: 'done' }, 0)).toContain('No places found');
  });
  it('too many searches: it says so and tries again by itself after the wait the server asks (2 to 15 s)', async () => {
    const e = await searchPlaces('busy', null).catch((x) => x); expect(e).toBeInstanceOf(RateLimitedError); expect(e.retryAfterS).toBe(7); expect(busyWaitMs(7)).toBe(7000);
    expect(busyWaitMs(0)).toBe(5000); expect(busyWaitMs(1)).toBe(2000); expect(busyWaitMs(600)).toBe(15000);
  });
  it('a slow answer is given up after 8 seconds: "took too long", with a Retry', async () => {
    const t = Date.now(); const e = await searchPlaces('slow', null).catch((x) => x);
    expect(e).toBeInstanceOf(TimeoutError); expect(Date.now() - t).toBeLessThan(11000); expect(describeFailure(e)).toMatchObject({ message: 'The server took too long.', retry: true });
  }, 15000);
  it('no connection: "Cannot reach the server"', async () => {
    state.search = 'http://127.0.0.1:1/search';
    const e = await searchPlaces('x', null).catch((x) => x); state.search = url;
    expect(e).toBeInstanceOf(NetworkError); expect(describeFailure(e).kind).toBe('offline');
  });
});

describe('what the screen does with them', () => {
  const app = readFileSync(join(process.cwd(), 'App.tsx'), 'utf8').replace(/\r\n/g, '\n');
  it('a failed search never keeps the old list under new words, and offers a Retry', () => { expect(app).toContain('else { setResults([]); fail(e, () => runSearch(text)); }'); });
  it('busy retries by itself and the retry is dropped when the words change', () => {
    expect(app).toContain('searchWait.current = setTimeout(() => { if (searchSeq.current.isCurrent(id)) runSearch(text); }, busyWaitMs(e.retryAfterS))');
    expect(app.match(/clearTimeout\(searchWait\.current\);/g)).toHaveLength(2);
  });
  it('the failed state adds no "Searching…" line', () => { expect(searchRowText('bunnings', { q: 'bunnings', kind: 'failed' }, 0)).toBeNull(); });
});
