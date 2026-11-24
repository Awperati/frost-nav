import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/auth', () => ({ authHeader: () => ({}) }));
vi.mock('../src/config', () => ({ config: { valhalla: 'http://x/route', search: 'http://x/search', trace: 'http://x/trace', isochrone: 'http://x/isochrone', base: 'http://x' } }));
import { fetchLimits, fetchRoute, searchPlaces } from '../src/api';
import { AuthError, HttpError, NetworkError, PlainError, RateLimitedError, TimeoutError, describeFailure } from '../src/core/failure';

const A = { lat: -21.14, lon: 149.19 }, B = { lat: -21.15, lon: 149.2 };
const json = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });
/** A response whose body never finishes arriving (until the request is aborted). */
const stalled = (signal?: AbortSignal | null) => {
  const stream = new ReadableStream({ start(c) { signal?.addEventListener('abort', () => c.error(Object.assign(new Error('aborted'), { name: 'AbortError' }))); } });
  return new Response(stream, { status: 200 });
};
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('what the app shows when a server call fails', () => {
  it('no signal: fetch throws -> "Cannot reach the server"', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Network request failed')));
    for (const call of [() => fetchRoute([A, B], 'drive'), () => searchPlaces('bunnings', A), () => fetchLimits({ shape: [[149.19, -21.14], [149.2, -21.15]] } as any)]) {
      const e = await call().catch((x) => x);
      expect(e).toBeInstanceOf(NetworkError);
      expect(describeFailure(e)).toMatchObject({ kind: 'offline', retry: true, message: 'Cannot reach the server. Check your connection.' });
    }
  });
  it('401 on search or route sends you to sign in', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(401, {})));
    expect(await searchPlaces('x', A).catch((e) => e)).toBeInstanceOf(AuthError);
    expect(await fetchRoute([A, B], 'drive').catch((e) => e)).toBeInstanceOf(AuthError);
  });
  it('502 is a server problem with a retry', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(502, {})));
    const e = await fetchRoute([A, B], 'drive').catch((x) => x);
    expect(e).toBeInstanceOf(HttpError); expect(describeFailure(e)).toMatchObject({ kind: 'server', retry: true });
  });
  it('a route that does not exist says so in plain words', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(400, { error: 'No path could be found', error_code: 442 })));
    const e = await fetchRoute([A, B], 'drive').catch((x) => x);
    expect(e).toBeInstanceOf(PlainError); expect(describeFailure(e).message).toBe('No route found between those places.');
  });
  it('429 with a short Retry-After: waits once, then the second answer is used', async () => {
    const route = { trip: { status: 0, legs: [{ shape: '??', maneuvers: [] }], summary: { length: 1, time: 60 } } };
    const f = vi.fn().mockResolvedValueOnce(json(429, {}, { 'retry-after': '2' })).mockResolvedValueOnce(json(200, route));
    vi.stubGlobal('fetch', f);
    const p = fetchRoute([A, B], 'drive'); await vi.advanceTimersByTimeAsync(2100);
    expect((await p).distanceM).toBe(1000); expect(f).toHaveBeenCalledTimes(2);
  });
  it('429 with a long Retry-After is shown as busy, with the wait', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(429, {}, { 'retry-after': '30' })));
    const e = await fetchRoute([A, B], 'drive').catch((x) => x);
    expect(e).toBeInstanceOf(RateLimitedError); expect(describeFailure(e)).toMatchObject({ kind: 'busy', waitS: 30, retry: true });
  });
  it('a server that never answers is a timeout (route 20 s, search 8 s)', async () => {
    vi.stubGlobal('fetch', vi.fn((_u: string, init: RequestInit) => new Promise((_r, rej) => init.signal?.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))))));
    const s = searchPlaces('x', A).catch((e) => e); await vi.advanceTimersByTimeAsync(8100);
    expect(await s).toBeInstanceOf(TimeoutError);
    const r = fetchRoute([A, B], 'drive').catch((e) => e); await vi.advanceTimersByTimeAsync(20100);
    expect(await r).toBeInstanceOf(TimeoutError);
  });
  it('an answer whose body stalls half way is a timeout, not a hang', async () => {
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: RequestInit) => stalled(init.signal)));
    const s = searchPlaces('x', A).catch((e) => e); await vi.advanceTimersByTimeAsync(8100);
    expect(await s).toBeInstanceOf(TimeoutError);
  });
  it('a search answer that is not JSON gives no results rather than a crash', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>oops</html>', { status: 200 })));
    expect(await searchPlaces('x', A)).toEqual([]);
  });
  it('a 404 from search gives no results (the app keeps what it had)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(404, {})));
    expect(await searchPlaces('x', A)).toEqual([]);
  });
});
