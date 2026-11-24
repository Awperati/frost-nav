import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, string>();
const secure = vi.hoisted(() => ({ getItemAsync: vi.fn(), setItemAsync: vi.fn(), deleteItemAsync: vi.fn() }));
vi.mock('expo-secure-store', () => secure);
vi.mock('@maplibre/maplibre-react-native', () => ({ TransformRequestManager: { addHeader: () => 'id', removeHeader: () => {} } }));
vi.mock('../src/config', () => ({ config: { auth: 'http://x/auth', base: 'http://x' }, TEST_BACKEND: undefined, TEST_TOKEN: undefined }));
import { LOGIN_TIMEOUT_MS, authHeader, checkSession, dropSession, loadSession, login } from '../src/auth';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const aborted = () => Object.assign(new Error('aborted'), { name: 'AbortError' });
const hang = (signal?: AbortSignal | null) => new Promise<Response>((_r, rej) => signal?.addEventListener('abort', () => rej(aborted())));
const stalled = (signal?: AbortSignal | null) => new Response(new ReadableStream({ start(c) { signal?.addEventListener('abort', () => c.error(aborted())); } }), { status: 200 });
const GOOD = { token: 'tok', expiresAt: Date.now() + 86_400_000 };

beforeEach(async () => {
  vi.useFakeTimers(); store.clear();
  secure.getItemAsync.mockReset().mockImplementation(async (k: string) => store.get(k) ?? null);
  secure.setItemAsync.mockReset().mockImplementation(async (k: string, v: string) => { store.set(k, v); });
  secure.deleteItemAsync.mockReset().mockImplementation(async (k: string) => { store.delete(k); });
  vi.stubGlobal('fetch', vi.fn());
  await dropSession();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('login on a bad signal', () => {
  it('no signal: one plain line', async () => {
    (fetch as any).mockRejectedValue(new TypeError('Network request failed'));
    expect(await login('a', 'b', '123456')).toEqual({ kind: 'error', message: 'Cannot reach the server.' });
  });
  it('a server that never answers ends after 15 s with a plain line', async () => {
    (fetch as any).mockImplementation((_u: string, init: RequestInit) => hang(init.signal));
    const p = login('a', 'b', '123456'); await vi.advanceTimersByTimeAsync(LOGIN_TIMEOUT_MS + 100);
    expect(await p).toEqual({ kind: 'error', message: 'The server took too long. Try again.' });
  });
  it('an answer that stalls half way also ends after 15 s', async () => {
    (fetch as any).mockImplementation(async (_u: string, init: RequestInit) => stalled(init.signal));
    const p = login('a', 'b', '123456'); await vi.advanceTimersByTimeAsync(LOGIN_TIMEOUT_MS + 100);
    expect(await p).toEqual({ kind: 'error', message: 'The server took too long. Try again.' });
  });
  it('a server error says so in plain words', async () => {
    (fetch as any).mockResolvedValue(json(503, {}));
    expect(await login('a', 'b', '123456')).toEqual({ kind: 'error', message: 'The server had a problem. Try again in a minute.' });
  });
  it('wrong details and lockout keep their own messages', async () => {
    (fetch as any).mockResolvedValueOnce(json(401, {})).mockResolvedValueOnce(json(429, { retryAfterS: 600 }));
    expect((await login('a', 'b', '1')).kind).toBe('invalid');
    expect(await login('a', 'b', '1')).toEqual({ kind: 'locked', retryAfterS: 600 });
  });
  it('a good login is saved and used', async () => {
    (fetch as any).mockResolvedValue(json(200, { token: 'tok', expiresAt: GOOD.expiresAt }));
    expect((await login(' A ', 'b', '123 456')).kind).toBe('ok');
    expect(authHeader()).toEqual({ authorization: 'Bearer tok' });
    expect(JSON.parse(store.get('frostnav.session')!)).toEqual(GOOD);
    expect(JSON.parse((fetch as any).mock.calls[0][1].body)).toMatchObject({ username: 'a', code: '123456' });
  });
  it('if the phone cannot save the login you are still signed in for this run', async () => {
    secure.setItemAsync.mockRejectedValueOnce(new Error('keystore locked'));
    (fetch as any).mockResolvedValue(json(200, { token: 'tok2', expiresAt: GOOD.expiresAt }));
    expect((await login('a', 'b', '1')).kind).toBe('ok');
    expect(authHeader()).toEqual({ authorization: 'Bearer tok2' });
  });
});

describe('checkSession (is my login still good?)', () => {
  const signedIn = async () => { store.set('frostnav.session', JSON.stringify(GOOD)); await loadSession(); };
  it('without a saved login there is nothing to check', async () => expect(await checkSession()).toBe('unknown'));
  it('401 means sign in again', async () => { await signedIn(); (fetch as any).mockResolvedValue(new Response(null, { status: 401 })); expect(await checkSession()).toBe('signin'); });
  it('a good answer is ok', async () => { await signedIn(); (fetch as any).mockResolvedValue(new Response(null, { status: 204 })); expect(await checkSession()).toBe('ok'); });
  it('no signal, 503 and 429 never sign you out', async () => {
    await signedIn();
    (fetch as any).mockRejectedValueOnce(new TypeError('Network request failed')).mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValueOnce(new Response(null, { status: 429 }));
    expect(await checkSession()).toBe('unknown'); expect(await checkSession()).toBe('unknown'); expect(await checkSession()).toBe('unknown');
  });
  it('a server that never answers gives up after 8 s and does not sign you out', async () => {
    await signedIn(); (fetch as any).mockImplementation((_u: string, init: RequestInit) => hang(init.signal));
    const p = checkSession(); await vi.advanceTimersByTimeAsync(8100);
    expect(await p).toBe('unknown');
  });
});

describe('loadSession', () => {
  it('a saved good login is used', async () => { store.set('frostnav.session', JSON.stringify(GOOD)); expect((await loadSession())?.token).toBe('tok'); expect(authHeader()).toEqual({ authorization: 'Bearer tok' }); });
  it('an expired login is dropped at start', async () => { store.set('frostnav.session', JSON.stringify({ token: 't', expiresAt: Date.now() - 1000 })); expect(await loadSession()).toBeNull(); expect(authHeader()).toEqual({}); });
  it('a broken saved value means signed out, not a crash', async () => { store.set('frostnav.session', '{not json'); expect(await loadSession()).toBeNull(); });
  it('a locked key store means signed out, not a crash', async () => { secure.getItemAsync.mockRejectedValueOnce(new Error('keystore')); expect(await loadSession()).toBeNull(); });
  it('dropSession forgets the login', async () => { store.set('frostnav.session', JSON.stringify(GOOD)); await loadSession(); await dropSession(); expect(authHeader()).toEqual({}); expect(store.has('frostnav.session')).toBe(false); });
});
