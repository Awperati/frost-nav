// Login session helpers that do not touch the device, so they can be tested.
export interface Session { token: string; expiresAt: number }

export function isExpired(s: Session | null, now: number, marginMs = 60_000): boolean {
  return !s || !s.token || s.expiresAt - marginMs <= now;
}
export function parseSession(raw: string | null): Session | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw);
    return typeof s?.token === 'string' && typeof s?.expiresAt === 'number' ? { token: s.token, expiresAt: s.expiresAt } : null;
  } catch { return null; }
}
export type LoginOutcome = { kind: 'ok'; session: Session } | { kind: 'invalid' } | { kind: 'locked'; retryAfterS: number } | { kind: 'error'; message: string };

/** Maps the auth server's answer to something the login screen can show. Never says which of the three details was wrong. */
export function loginOutcome(status: number, body: any): LoginOutcome {
  if (status === 200 && typeof body?.token === 'string') return { kind: 'ok', session: { token: body.token, expiresAt: Number(body.expiresAt) } };
  if (status === 401) return { kind: 'invalid' };
  if (status === 429) return { kind: 'locked', retryAfterS: Number(body?.retryAfterS) || 900 };
  if (status >= 500) return { kind: 'error', message: 'The server had a problem. Try again in a minute.' };
  return { kind: 'error', message: `Server answered ${status}` };
}
export function loginMessage(o: LoginOutcome): string {
  switch (o.kind) {
    case 'ok': return '';
    case 'invalid': return 'Username, password or code is wrong.';
    case 'locked': return `Too many tries. Wait ${Math.ceil(o.retryAfterS / 60)} min.`;
    case 'error': return o.message;
  }
}

/** What the "is my login still good?" call (auth /verify) told us. Only a 401 means the login is gone. */
export type TokenVerdict = 'ok' | 'signin' | 'unknown';
export function tokenVerdict(status: number | null): TokenVerdict {
  if (status === 204 || status === 200) return 'ok';
  if (status === 401) return 'signin';
  return 'unknown'; // 429, 5xx, no network: not proof of anything, so do not sign him out
}
/** Check on start and when the app comes back to the front, but not more than once a minute unless forced (map load failed). */
export function shouldCheckToken(lastCheckMs: number | null, nowMs: number, force = false, minGapMs = 60_000): boolean {
  return force || lastCheckMs === null || nowMs - lastCheckMs >= minGapMs;
}
