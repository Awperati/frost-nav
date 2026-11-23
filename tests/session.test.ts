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
  it('server error', () => expect(loginMessage(loginOutcome(500, {}))).toContain('500'));
  it('200 without a token is an error', () => expect(loginOutcome(200, {}).kind).toBe('error'));
});
