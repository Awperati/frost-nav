// What went wrong with a server call, in one plain sentence, and what the app should do about it.
export class AuthError extends Error {}
/** An error whose message was written for the person using the app (everything else is never shown as it is). */
export class PlainError extends Error {
  /** The routing engine's own code, when it gave one (154 too far, 171 no road near a point). */
  errorCode?: number;
  constructor(message: string, errorCode?: number) { super(message); this.errorCode = errorCode; }
}
export class RateLimitedError extends Error { retryAfterS: number; constructor(retryAfterS: number) { super(`Busy, try again in ${retryAfterS} s`); this.retryAfterS = retryAfterS; } }
export class TimeoutError extends Error { constructor() { super('The server took too long.'); } }
export class NetworkError extends Error { constructor() { super('Cannot reach the server. Check your connection.'); } }
export class HttpError extends Error { status: number; constructor(status: number) { super(`The server had a problem (${status}).`); this.status = status; } }

export interface Failure { kind: 'auth' | 'busy' | 'timeout' | 'offline' | 'server' | 'other'; message: string; /** show a Retry button */ retry: boolean; /** go to the sign-in screen */ signIn: boolean; waitS: number }

export function describeFailure(e: unknown): Failure {
  if (e instanceof AuthError) return { kind: 'auth', message: 'Please sign in again.', retry: false, signIn: true, waitS: 0 };
  if (e instanceof RateLimitedError) return { kind: 'busy', message: e.message, retry: true, signIn: false, waitS: e.retryAfterS };
  if (e instanceof TimeoutError) return { kind: 'timeout', message: e.message, retry: true, signIn: false, waitS: 0 };
  if (e instanceof NetworkError) return { kind: 'offline', message: e.message, retry: true, signIn: false, waitS: 0 };
  if (e instanceof HttpError) return { kind: 'server', message: e.message, retry: true, signIn: false, waitS: 0 };
  if (e instanceof PlainError) return { kind: 'other', message: e.message, retry: true, signIn: false, waitS: 0 };
  // Never show raw exception text: a network-looking one is "cannot reach", anything else is generic.
  if (looksLikeNetworkError(e)) return describeFailure(new NetworkError());
  return { kind: 'other', message: 'Something went wrong.', retry: true, signIn: false, waitS: 0 };
}

/** Text that Android, Hermes or the fetch library put in an error when the network call itself failed. */
const NETWORK_TEXT = /UnknownHost|Unable to resolve host|ENOTFOUND|ConnectException|SocketTimeout|ECONN|EHOSTUNREACH|ENETUNREACH|timed? ?out|Network request failed|fetch failed|No address associated|SSLException|SocketException/i;
export function looksLikeNetworkError(e: unknown): boolean {
  const text = e instanceof Error ? `${e.name} ${e.message}` : String(e);
  return NETWORK_TEXT.test(text);
}
const isOurs = (e: unknown) => e instanceof AuthError || e instanceof RateLimitedError || e instanceof HttpError || e instanceof TimeoutError || e instanceof NetworkError || e instanceof PlainError;
/** Turns whatever a failed fetch threw into one of our own errors (our own timer abort is a timeout, anything else is "cannot reach"). */
export function fromFetchError(e: unknown): Error {
  if (isOurs(e)) return e as Error;
  const name = (e as { name?: string } | null)?.name;
  return name === 'AbortError' ? new TimeoutError() : new NetworkError();
}
/** Turns a bad HTTP status into our own error; returns null when the answer is fine. */
export function fromStatus(status: number, retryAfterS: number): Error | null {
  if (status === 401) return new AuthError('Please log in again');
  if (status === 429) return new RateLimitedError(retryAfterS || 5);
  if (status >= 500) return new HttpError(status);
  return null;
}

/** Decides when a reroute may be asked for: one at a time, spaced out, and slower after each failure. */
export class RerouteGate {
  private nextAt = 0; private busy = false; private fails = 0;
  constructor(private spacingMs = 8000, private maxMs = 60000) {}
  canStart(now: number): boolean { return !this.busy && now >= this.nextAt; }
  start(): void { this.busy = true; }
  done(now: number, ok: boolean, retryAfterS = 0): void {
    this.busy = false;
    if (ok) { this.fails = 0; this.nextAt = now + this.spacingMs; return; }
    this.fails++;
    this.nextAt = now + Math.min(this.maxMs, Math.max(retryAfterS * 1000, this.spacingMs * 2 ** this.fails));
  }
  reset(): void { this.nextAt = 0; this.busy = false; this.fails = 0; }
}
