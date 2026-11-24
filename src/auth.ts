// Login against the Frost Nav auth service. The 30-day token lives only in Android's encrypted store (expo-secure-store).
import * as SecureStore from 'expo-secure-store';
import { TransformRequestManager } from '@maplibre/maplibre-react-native';
import { config, TEST_BACKEND, TEST_TOKEN } from './config';
import { isExpired, loginOutcome, parseSession, tokenVerdict, type LoginOutcome, type Session, type TokenVerdict } from './core/session';

const KEY = 'frostnav.session';
let current: Session | null = null;
let headerId: string | null = null;

export { AuthError } from './core/failure';

/** Map tile requests are made by the native map, so the token is attached there. */
function applyMapHeader() {
  if (headerId) TransformRequestManager.removeHeader(headerId);
  headerId = current ? TransformRequestManager.addHeader({ name: 'Authorization', value: `Bearer ${current.token}`, match: config.base.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&') }) : null;
}

export async function loadSession(): Promise<Session | null> {
  if (TEST_BACKEND && TEST_TOKEN) { current = { token: TEST_TOKEN, expiresAt: Date.now() + 30 * 86_400_000 }; applyMapHeader(); return current; } // test build: signed in with the fixed test token, no account
  try { current = parseSession(await SecureStore.getItemAsync(KEY)); } catch { current = null; }
  if (isExpired(current, Date.now())) current = null;
  applyMapHeader();
  return current;
}
export const authHeader = (): Record<string, string> => (current ? { authorization: `Bearer ${current.token}` } : {});

export const LOGIN_TIMEOUT_MS = 15000;
export async function login(username: string, password: string, code: string): Promise<LoginOutcome> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), LOGIN_TIMEOUT_MS); // covers reading the answer too: a stalled connection must not leave the button spinning
  let out: LoginOutcome;
  try {
    const res = await fetch(`${config.auth}/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: ctl.signal,
      body: JSON.stringify({ username: username.trim().toLowerCase(), password, code: code.replace(/\s/g, ''), device: 'Frost Nav app' }),
    });
    let body: unknown = {};
    try { body = await res.json(); } catch { if (ctl.signal.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' }); }
    out = loginOutcome(res.status, body);
  } catch (e) {
    return { kind: 'error', message: (e as { name?: string } | null)?.name === 'AbortError' ? 'The server took too long. Try again.' : 'Cannot reach the server.' };
  } finally { clearTimeout(timer); }
  if (out.kind === 'ok') {
    current = out.session; applyMapHeader();
    // if the phone cannot save the login, you are still signed in for this run (you will be asked again next time)
    await SecureStore.setItemAsync(KEY, JSON.stringify(out.session)).catch(() => {});
  }
  return out;
}
export async function logout(): Promise<void> {
  const h = authHeader();
  current = null; applyMapHeader();
  await SecureStore.deleteItemAsync(KEY).catch(() => {});
  fetch(`${config.auth}/logout`, { method: 'POST', headers: h }).catch(() => {});
}
/** Called when any request comes back 401: the token is dead, so go back to the login screen. */
export async function dropSession(): Promise<void> {
  current = null; applyMapHeader();
  await SecureStore.deleteItemAsync(KEY).catch(() => {});
}

/** Cheap check that the saved login is still accepted (the server may have revoked it). Never throws. */
export async function checkSession(): Promise<TokenVerdict> {
  if (!current) return 'unknown';
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 8000);
    const res = await fetch(`${config.auth}/verify`, { headers: authHeader(), signal: ctl.signal }).finally(() => clearTimeout(t));
    return tokenVerdict(res.status);
  } catch { return 'unknown'; }
}
