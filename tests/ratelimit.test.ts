import { describe, it, expect } from 'vitest';
import { retryAfterS } from '../src/core/ratelimit';

const r = (status: number, h?: string) => ({ status, headers: { get: () => h ?? null } });
describe('retryAfterS', () => {
  it('is 0 for normal answers', () => { expect(retryAfterS(r(200))).toBe(0); expect(retryAfterS(r(401))).toBe(0); });
  it('reads Retry-After on a 429', () => expect(retryAfterS(r(429, '3'))).toBe(3));
  it('defaults to 5 s when the header is missing or odd', () => { expect(retryAfterS(r(429))).toBe(5); expect(retryAfterS(r(429, 'abc'))).toBe(5); });
  it('caps long waits at 60 s', () => expect(retryAfterS(r(429, '900'))).toBe(60));
});
