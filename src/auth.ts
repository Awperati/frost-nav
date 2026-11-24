// Login against the Frost Nav auth service. The 30-day token lives only in Android's encrypted store (expo-secure-store).
import * as SecureStore from 'expo-secure-store';
import { TransformRequestManager } from '@maplibre/maplibre-react-native';
import { config } from './config';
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
  try { current = parseSession(await SecureStore.getItemAsync(KEY)); } catch { current = null; }
  if (isExpired(current, Date.now())) current = null;
  applyMapHeader();
  return current;
}
export const authHeader = (): Record<string, string> => (current ? { authorization: `Bearer ${current.token}` } : {});

export async function login(username: string, password: string, code: string): Promise<LoginOutcome> {
  try {
    const res = await fetch(`${config.auth}/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: username.trim().toLowerCase(), password, code: code.replace(/\s/g, ''), device: 'Frost Nav app' }),
    });
    const out = loginOutcome(res.status, await res.json().catch(() => ({})));
    if (out.kind === 'ok') { current = out.session; await SecureStore.setItemAsync(KEY, JSON.stringify(out.session)); applyMapHeader(); }
    return out;
  } catch (e) { return { kind: 'error', message: 'Cannot reach the server.' }; }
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
