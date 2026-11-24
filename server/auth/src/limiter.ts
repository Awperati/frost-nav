// Token-bucket rate limits for the logged-in endpoints. Generous: a real navigation session never gets near them.
export interface Bucket { burst: number; perSec: number }
export type Kind = 'route' | 'search' | 'tiles';

/** Per login token, and per client address (an address can be a whole mobile carrier, so it is higher). */
export const LIMITS: Record<Kind, { token: Bucket; ip: Bucket }> = {
  route: { token: { burst: 20, perSec: 0.5 }, ip: { burst: 40, perSec: 1 } },     // reroutes, loops (3 calls each)
  search: { token: { burst: 20, perSec: 3 }, ip: { burst: 40, perSec: 6 } },      // typing with a short delay between calls
  tiles: { token: { burst: 400, perSec: 40 }, ip: { burst: 800, perSec: 80 } },   // panning and zooming fetches dozens of tiles at once
};
/** Failed logins-by-token (guessing tokens) per address. */
export const BAD_TOKEN: Bucket = { burst: 30, perSec: 0.5 };

export function kindOf(uri: string): Kind {
  const p = new URL(uri || '/', 'http://x').pathname;
  return p.startsWith('/tiles') ? 'tiles' : p.startsWith('/search') ? 'search' : 'route';
}

/** Caddy names the limit kind itself (X-Limit-Kind) because it strips /tiles before forwarding; the path is only a fallback. */
export function kindFrom(header: string, uri: string): Kind {
  return header === 'tiles' || header === 'search' || header === 'route' ? header : kindOf(uri);
}

export class RateLimiter {
  private b = new Map<string, { n: number; t: number }>();
  private now: () => number;
  constructor(now: () => number = Date.now) { this.now = now; }
  /** 0 when the call may go ahead (and one unit is used), else the whole seconds to wait. */
  take(key: string, c: Bucket): number {
    const t = this.now();
    if (this.b.size > 20000) this.prune(t);
    const e = this.b.get(key) ?? { n: c.burst, t };
    e.n = Math.min(c.burst, e.n + ((t - e.t) / 1000) * c.perSec); e.t = t;
    this.b.set(key, e);
    if (e.n >= 1) { e.n -= 1; return 0; }
    return Math.max(1, Math.ceil((1 - e.n) / c.perSec));
  }
  private prune(t: number) { for (const [k, e] of this.b) if (t - e.t > 600_000) this.b.delete(k); }
}

/** One check for a verified or unverified request. Returns 0 to allow, else seconds to wait. */
export function checkLimits(rl: RateLimiter, kind: Kind, tokenKey: string | null, ip: string): number {
  if (tokenKey === null) return rl.take(`bad|${ip}`, BAD_TOKEN);
  const L = LIMITS[kind];
  const a = rl.take(`t|${kind}|${tokenKey}`, L.token);
  if (a) return a;
  return rl.take(`i|${kind}|${ip}`, L.ip);
}
