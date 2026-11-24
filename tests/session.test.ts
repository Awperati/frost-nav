import { describe, it, expect } from 'vitest';
import { isExpired, loginMessage, loginOutcome, parseSession } from '../src/core/session';

describe('session', () => {
  const now = 1_000_000;
  it('valid token is not expired', () => expect(isExpired({ token: 't', expiresAt: now + 3_600_000 }, now)).toBe(false));
  it('past token is expired', () => expect(isExpired({ token: 't', expiresAt: now - 1 }, now)).toBe(true));
  it('token about to expire counts as expired (1 min margin)', () => expect(isExpired({ token: 't', expiresAt: now + 30_000 }, now)).toBe(true));
  it('no session is expired', () => expect(isExpired(null, now)).toBe(true));
  it('parses stored JSON', () => expect(parseSession('{"token":"a","expiresAt":5}')).toEqual({ token: 'a', expiresAt: 5 }));
  it('rejects broken stored data', () => { expect(parseSession('{oops')).toBeNull(); expect(parseSession('{"token":1}')).toBeNull(); expect(parseSession(null)).toBeNull(); });
});
describe('login outcomes', () => {
  it('ok', () => expect(loginOutcome(200, { token: 'x', expiresAt: 9 })).toEqual({ kind: 'ok', session: { token: 'x', expiresAt: 9 } }));
  it('wrong details are one message', () => expect(loginMessage(loginOutcome(401, {}))).toBe('Username, password or code is wrong.'));
  it('lockout shows minutes', () => expect(loginMessage(loginOutcome(429, { retryAfterS: 840 }))).toBe('Too many tries. Wait 14 min.'));
  it('server error is a plain line without the status', () => expect(loginMessage(loginOutcome(500, {}))).toBe('The server had a problem. Try again in a minute.'));
  it('an odd status still names itself', () => expect(loginMessage(loginOutcome(404, {}))).toContain('404'));
  it('200 without a token is an error', () => expect(loginOutcome(200, {}).kind).toBe('error'));
});

import { shouldCheckToken, tokenVerdict } from '../src/core/session';
describe('tokenVerdict', () => {
  it('204 and 200 are fine', () => { expect(tokenVerdict(204)).toBe('ok'); expect(tokenVerdict(200)).toBe('ok'); });
  it('only 401 signs him out', () => expect(tokenVerdict(401)).toBe('signin'));
  it('429, 5xx and no network prove nothing', () => { for (const s of [429, 500, 502, 404, null]) expect(tokenVerdict(s)).toBe('unknown'); });
});
describe('shouldCheckToken', () => {
  it('checks the first time', () => expect(shouldCheckToken(null, 1000)).toBe(true));
  it('not again within a minute', () => expect(shouldCheckToken(1000, 60_999)).toBe(false));
  it('again after a minute', () => expect(shouldCheckToken(1000, 61_000)).toBe(true));
  it('forced checks always go', () => expect(shouldCheckToken(1000, 1500, true)).toBe(true));
});
