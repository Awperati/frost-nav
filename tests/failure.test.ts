import { describe, it, expect } from 'vitest';
import { AuthError, HttpError, NetworkError, RateLimitedError, RerouteGate, TimeoutError, describeFailure, fromFetchError, fromStatus } from '../src/core/failure';

describe('describeFailure', () => {
  it('401 sends you to sign in, no retry', () => expect(describeFailure(new AuthError('x'))).toMatchObject({ kind: 'auth', signIn: true, retry: false }));
  it('429 says busy and how long, with retry', () => expect(describeFailure(new RateLimitedError(7))).toMatchObject({ kind: 'busy', message: 'Busy, try again in 7 s', retry: true, waitS: 7, signIn: false }));
  it('timeout and offline get plain messages with retry', () => {
    expect(describeFailure(new TimeoutError())).toMatchObject({ kind: 'timeout', retry: true });
    expect(describeFailure(new NetworkError())).toMatchObject({ kind: 'offline', message: 'Cannot reach the server. Check your connection.', retry: true });
  });
  it('a server error names the status', () => expect(describeFailure(new HttpError(503)).message).toBe('The server had a problem (503).'));
  it('anything else still gives one sentence', () => { expect(describeFailure(new Error('No route found')).message).toBe('No route found'); expect(describeFailure('boom').message).toBe('Something went wrong.'); });
});

describe('fromStatus / fromFetchError', () => {
  it('maps statuses', () => {
    expect(fromStatus(200, 0)).toBeNull(); expect(fromStatus(400, 0)).toBeNull();
    expect(fromStatus(401, 0)).toBeInstanceOf(AuthError);
    expect((fromStatus(429, 3) as RateLimitedError).retryAfterS).toBe(3);
    expect((fromStatus(429, 0) as RateLimitedError).retryAfterS).toBe(5);
    expect(fromStatus(502, 0)).toBeInstanceOf(HttpError);
  });
  it('abort is a timeout, anything else is offline', () => {
    expect(fromFetchError({ name: 'AbortError' })).toBeInstanceOf(TimeoutError);
    expect(fromFetchError(new TypeError('Network request failed'))).toBeInstanceOf(NetworkError);
  });
});

describe('RerouteGate', () => {
  it('lets the first reroute go, then waits 8 s after a success', () => {
    const g = new RerouteGate(); expect(g.canStart(1000)).toBe(true); g.start(); g.done(1000, true);
    expect(g.canStart(8999)).toBe(false); expect(g.canStart(9000)).toBe(true);
  });
  it('never runs two at once', () => { const g = new RerouteGate(); g.start(); expect(g.canStart(1e9)).toBe(false); });
  it('backs off after failures: 16 s, 32 s, then 60 s at most', () => {
    const g = new RerouteGate(); let t = 0;
    g.start(); g.done(t, false); expect(g.canStart(t + 15999)).toBe(false); expect(g.canStart(t + 16000)).toBe(true);
    t = 16000; g.start(); g.done(t, false); expect(g.canStart(t + 31999)).toBe(false); expect(g.canStart(t + 32000)).toBe(true);
    t += 32000; g.start(); g.done(t, false); t += 64000; g.start(); g.done(t, false);
    expect(g.canStart(t + 59999)).toBe(false); expect(g.canStart(t + 60000)).toBe(true);
  });
  it('obeys a longer Retry-After', () => { const g = new RerouteGate(); g.start(); g.done(0, false, 40); expect(g.canStart(39999)).toBe(false); expect(g.canStart(40000)).toBe(true); });
  it('a success clears the backoff', () => { const g = new RerouteGate(); g.start(); g.done(0, false); g.start(); g.done(20000, true); expect(g.canStart(28000)).toBe(true); });
  it('stays under the server limit of 20 burst, 0.5/s', () => { // 1 hour of constant off-route: one call per 8 s = 450 calls, 0.125/s
    const g = new RerouteGate(); let calls = 0;
    for (let t = 0; t < 3_600_000; t += 1000) if (g.canStart(t)) { g.start(); g.done(t, true); calls++; }
    expect(calls / 3600).toBeLessThan(0.5);
  });
});
