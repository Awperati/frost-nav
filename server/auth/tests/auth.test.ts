import { describe, it, expect, beforeEach } from 'vitest';
import { Auth, newTotp, openDb, secretDisplay } from '../src/core.ts';

// Throwaway test identity, generated here, used only against an in-memory database.
const USER = 'tester', PASS = 'correct horse battery staple';
let t = 1_700_000_000_000;
let auth: Auth;
let secret: string;
const code = (at = t) => newTotp(USER, secret).generate({ timestamp: at });
const step = (s: number) => { t += s * 1000; };

beforeEach(async () => {
  t = 1_700_000_000_000;
  auth = new Auth(openDb(':memory:'), { now: () => t });
  secret = newTotp(USER).secret.base32;
  await auth.createUser(USER, PASS, secret);
});

describe('login', () => {
  it('accepts the right password and code, gives a token', async () => {
    const r = await auth.login(USER, PASS, code(), '1.1.1.1');
    expect(r.ok).toBe(true);
    if (r.ok) expect(auth.verifyToken(r.token)).toBe(USER);
  });
  it('rejects a wrong password', async () => expect(await auth.login(USER, 'wrong password here', code(), '1.1.1.1')).toEqual({ ok: false, reason: 'invalid' }));
  it('rejects a wrong code', async () => expect(await auth.login(USER, PASS, '000000', '1.1.1.1')).toEqual({ ok: false, reason: 'invalid' }));
  it('rejects an unknown user with the same answer', async () => expect(await auth.login('nobody', PASS, code(), '1.1.1.1')).toEqual({ ok: false, reason: 'invalid' }));
  it('rejects a replayed code', async () => {
    const c = code();
    expect((await auth.login(USER, PASS, c, '1.1.1.1')).ok).toBe(true);
    expect(await auth.login(USER, PASS, c, '1.1.1.2')).toEqual({ ok: false, reason: 'invalid' });
  });
  it('rejects an older code than the last used one', async () => {
    const old = code(t - 30_000);
    expect((await auth.login(USER, PASS, code(t + 30_000), '1.1.1.1')).ok).toBe(true);
    expect(await auth.login(USER, PASS, old, '1.1.1.2')).toEqual({ ok: false, reason: 'invalid' });
  });
  it('accepts the next code after the window moves on', async () => {
    expect((await auth.login(USER, PASS, code(), '1.1.1.1')).ok).toBe(true);
    step(60);
    expect((await auth.login(USER, PASS, code(), '1.1.1.1')).ok).toBe(true);
  });
  it('rejects a code from far in the past', async () => expect(await auth.login(USER, PASS, code(t - 300_000), '1.1.1.1')).toEqual({ ok: false, reason: 'invalid' }));
});

describe('lockout', () => {
  it('locks the user after 5 failures, even with the right details', async () => {
    for (let i = 0; i < 5; i++) await auth.login(USER, 'wrong password here', '000000', `9.9.9.${i}`);
    const r = await auth.login(USER, PASS, code(), '8.8.8.8');
    expect(r.ok).toBe(false);
    if (!r.ok) { expect(r.reason).toBe('locked'); expect(r.retryAfterS).toBeGreaterThan(800); }
  });
  it('unlocks after the lock time', async () => {
    for (let i = 0; i < 5; i++) await auth.login(USER, 'wrong password here', '000000', `9.9.9.${i}`);
    step(15 * 60 + 1);
    expect((await auth.login(USER, PASS, code(), '8.8.8.8')).ok).toBe(true);
  });
  it('locks an unknown username too, so lockout cannot reveal who exists', async () => {
    for (let i = 0; i < 5; i++) await auth.login('ghost', 'x'.repeat(12), '000000', `9.9.9.${i}`);
    const r = await auth.login('ghost', 'x'.repeat(12), '000000', '8.8.8.8');
    expect(r.ok === false && r.reason).toBe('locked');
  });
  it('locks one IP after 20 failures across usernames', async () => {
    for (let i = 0; i < 20; i++) await auth.login(`user${i}`, 'x'.repeat(12), '000000', '7.7.7.7');
    const r = await auth.login(USER, PASS, code(), '7.7.7.7');
    expect(r.ok === false && r.reason).toBe('locked');
  });
  it('a good login clears the failure count', async () => {
    for (let i = 0; i < 4; i++) await auth.login(USER, 'wrong password here', '000000', '1.1.1.1');
    expect((await auth.login(USER, PASS, code(), '1.1.1.1')).ok).toBe(true);
    step(30);
    for (let i = 0; i < 4; i++) await auth.login(USER, 'wrong password here', '000000', '1.1.1.1');
    step(30);
    expect((await auth.login(USER, PASS, code(), '1.1.1.1')).ok).toBe(true);
  });
});

describe('tokens', () => {
  async function token() { const r = await auth.login(USER, PASS, code(), '1.1.1.1'); if (!r.ok) throw new Error('login failed'); return r.token; }
  it('are valid for 30 days then expire', async () => {
    const tk = await token();
    step(29 * 24 * 3600); expect(auth.verifyToken(tk)).toBe(USER);
    step(2 * 24 * 3600); expect(auth.verifyToken(tk)).toBeNull();
  });
  it('are revoked by logout', async () => { const tk = await token(); auth.logout(tk); expect(auth.verifyToken(tk)).toBeNull(); });
  it('are all revoked by revokeAll', async () => { const tk = await token(); expect(auth.revokeAll(USER)).toBe(1); expect(auth.verifyToken(tk)).toBeNull(); });
  it('are revoked when the account is re-enrolled', async () => { const tk = await token(); await auth.createUser(USER, PASS + '!', newTotp(USER).secret.base32); expect(auth.verifyToken(tk)).toBeNull(); });
  it('reject garbage and empty tokens', () => { expect(auth.verifyToken('nope')).toBeNull(); expect(auth.verifyToken('')).toBeNull(); });
  it('are stored hashed, not in clear', async () => {
    const tk = await token();
    const rows = auth.db.prepare('SELECT token_hash FROM sessions').all() as { token_hash: string }[];
    expect(rows.some((r) => r.token_hash === tk)).toBe(false);
  });
});

describe('enrolment rules', () => {
  it('rejects short passwords', async () => { await expect(auth.createUser('someone', 'short', secret)).rejects.toThrow(/12/); });
  it('rejects odd usernames', async () => { await expect(auth.createUser('Bad Name!', PASS, secret)).rejects.toThrow(/username/); });
  it('passwords are stored as argon2id', () => {
    const r = auth.db.prepare('SELECT pass_hash FROM users').get() as { pass_hash: string };
    expect(r.pass_hash.startsWith('$argon2id$')).toBe(true);
  });
});

describe("enrolment secret display", () => {
  const totp = newTotp("someone");
  it("prints nothing extra by default", () => expect(secretDisplay(totp, false)).toBe(""));
  it("with --show-secret prints the link, the base32 secret and a warning", () => {
    const out = secretDisplay(totp, true);
    expect(out).toContain("otpauth://totp/");
    expect(out).toContain(totp.secret.base32);
    expect(out).toMatch(/Do not paste it anywhere else/);
  });
  it("the shown secret makes the same codes as the QR", () => {
    const shown = /Secret \(base32\):\s+(\S+)/.exec(secretDisplay(totp, true))![1];
    expect(newTotp("someone", shown).generate({ timestamp: 1_700_000_000_000 })).toBe(totp.generate({ timestamp: 1_700_000_000_000 }));
  });
});
