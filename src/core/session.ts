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
