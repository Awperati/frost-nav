import { describe, it, expect } from 'vitest';
import { LIMITS, RateLimiter, checkLimits, kindFrom, kindOf } from '../src/limiter.ts';

let t = 0;
const mk = () => { t = 1_000_000; return new RateLimiter(() => t); };

describe('kindOf', () => {
  it('maps paths', () => {
    expect(kindOf('/tiles/sydney/12/1/2')).toBe('tiles');
    expect(kindOf('/search?q=a')).toBe('search');
    expect(kindOf('/route')).toBe('route');
    expect(kindOf('/trace_attributes')).toBe('route');
    expect(kindOf('')).toBe('route');
  });
});

describe('kindFrom', () => {
  it('trusts the header from Caddy (it strips /tiles from the path)', () => expect(kindFrom('tiles', '/12/3770/2457')).toBe('tiles'));
  it('ignores an unknown header and uses the path', () => expect(kindFrom('bogus', '/search?q=a')).toBe('search'));
});

describe('limits', () => {
  it('allows the burst, then says wait', () => {
    const rl = mk();
    for (let i = 0; i < LIMITS.route.token.burst; i++) expect(checkLimits(rl, 'route', 'tokA', '1.1.1.1')).toBe(0);
    expect(checkLimits(rl, 'route', 'tokA', '1.1.1.1')).toBeGreaterThanOrEqual(1);
  });
  it('refills over time', () => {
    const rl = mk();
    for (let i = 0; i < 20; i++) checkLimits(rl, 'route', 'tokA', '1.1.1.1');
    expect(checkLimits(rl, 'route', 'tokA', '1.1.1.1')).toBeGreaterThan(0);
    t += 2000; // 0.5/s -> one more
    expect(checkLimits(rl, 'route', 'tokA', '1.1.1.1')).toBe(0);
  });
  it('one token does not use up another token', () => {
    const rl = mk();
    for (let i = 0; i < 25; i++) checkLimits(rl, 'route', 'tokA', '1.1.1.1');
    expect(checkLimits(rl, 'route', 'tokB', '2.2.2.2')).toBe(0);
  });
  it('kinds are separate: heavy tile use does not block routes', () => {
    const rl = mk();
    for (let i = 0; i < 400; i++) expect(checkLimits(rl, 'tiles', 'tokA', '1.1.1.1')).toBe(0);
    expect(checkLimits(rl, 'route', 'tokA', '1.1.1.1')).toBe(0);
  });
  it('a pan fetching 60 tiles at once is fine', () => {
    const rl = mk();
    for (let i = 0; i < 60; i++) expect(checkLimits(rl, 'tiles', 'tokA', '1.1.1.1')).toBe(0);
  });
  it('typing a search: 10 calls a second apart-ish is fine', () => {
    const rl = mk();
    for (let i = 0; i < 100; i++) { t += 400; expect(checkLimits(rl, 'search', 'tokA', '1.1.1.1')).toBe(0); }
  });
  it('many tokens from one address hit the address limit', () => {
    const rl = mk();
    let blocked = 0;
    for (let i = 0; i < 60; i++) if (checkLimits(rl, 'route', `tok${i}`, '9.9.9.9')) blocked++;
    expect(blocked).toBeGreaterThan(0);
  });
  it('guessing bad tokens from one address is limited', () => {
    const rl = mk();
    let blocked = 0;
    for (let i = 0; i < 60; i++) if (checkLimits(rl, 'route', null, '9.9.9.9')) blocked++;
    expect(blocked).toBeGreaterThan(20);
    expect(checkLimits(rl, 'route', null, '8.8.8.8')).toBe(0);
  });
  it('old entries are dropped when the table is large', () => {
    const rl = mk();
    for (let i = 0; i < 20001; i++) rl.take(`k${i}`, { burst: 5, perSec: 1 });
    t += 700_000;
    rl.take('new', { burst: 5, perSec: 1 });
    expect((rl as any).b.size).toBeLessThan(10);
  });
});
