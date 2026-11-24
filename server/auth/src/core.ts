// Frost Nav auth core: username + password (argon2id) + TOTP (RFC 6238), lockout, replay guard, revocable 30-day tokens.
// No secrets live in code. Passwords and TOTP seeds are chosen by the owner at enrolment (cli.ts) and kept only in the DB file.
import type { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import * as OTPAuth from 'otpauth';

export interface Opts {
  now?: () => number; // ms
  tokenTtlMs?: number; // default 30 days
  maxUserFails?: number; // default 5
  maxIpFails?: number; // default 20
  lockMs?: number; // default 15 min
}
export type LoginResult =
  | { ok: true; token: string; expiresAt: number }
  | { ok: false; reason: 'invalid' | 'locked'; retryAfterS?: number };

// argon2id parameters (OWASP minimum-ish, light enough for a Pi): 19 MiB, 2 passes.
const ARGON = { algorithm: 2, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export function newTotp(username: string, secretB32?: string): OTPAuth.TOTP {
  return new OTPAuth.TOTP({
    issuer: 'Frost Nav', label: username, algorithm: 'SHA1', digits: 6, period: 30,
    secret: secretB32 ? OTPAuth.Secret.fromBase32(secretB32) : new OTPAuth.Secret({ size: 20 }),
  });
}

export class Auth {
  db: DatabaseSync;
  now: () => number;
  ttl: number; maxUser: number; maxIp: number; lockMs: number;
  dummyHash: Promise<string>;

  constructor(db: DatabaseSync, o: Opts = {}) {
    this.db = db;
    this.now = o.now ?? Date.now;
    this.ttl = o.tokenTtlMs ?? 30 * 24 * 3600 * 1000;
    this.maxUser = o.maxUserFails ?? 5;
    this.maxIp = o.maxIpFails ?? 20;
    this.lockMs = o.lockMs ?? 15 * 60 * 1000;
    db.exec(`
      CREATE TABLE IF NOT EXISTS users (username TEXT PRIMARY KEY, pass_hash TEXT NOT NULL, totp_secret TEXT NOT NULL, last_counter INTEGER NOT NULL DEFAULT -1);
      CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, username TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0, device TEXT);
      CREATE TABLE IF NOT EXISTS attempts (key TEXT PRIMARY KEY, fails INTEGER NOT NULL, locked_until INTEGER NOT NULL DEFAULT 0);
    `);
    this.dummyHash = hash('not-a-real-password', ARGON); // burns the same time when the user does not exist
  }

  /** Called by the enrolment CLI after the owner proved the authenticator works. */
  async createUser(username: string, password: string, totpSecretB32: string): Promise<void> {
    if (!/^[a-z0-9._-]{3,32}$/.test(username)) throw new Error('username must be 3-32 chars: a-z 0-9 . _ -');
    if (password.length < 12) throw new Error('password must be at least 12 characters');
    const h = await hash(password, ARGON);
    this.db.prepare('INSERT OR REPLACE INTO users (username, pass_hash, totp_secret, last_counter) VALUES (?,?,?,-1)').run(username, h, totpSecretB32);
    this.db.prepare('UPDATE sessions SET revoked=1 WHERE username=?').run(username);
  }

  private lockedFor(key: string): number {
    const r = this.db.prepare('SELECT locked_until FROM attempts WHERE key=?').get(key) as { locked_until: number } | undefined;
    return r && r.locked_until > this.now() ? Math.ceil((r.locked_until - this.now()) / 1000) : 0;
  }
  private fail(key: string, max: number) {
    const r = this.db.prepare('SELECT fails, locked_until FROM attempts WHERE key=?').get(key) as { fails: number; locked_until: number } | undefined;
    const fails = (r && r.locked_until <= this.now() && r.fails >= max ? 0 : r?.fails ?? 0) + 1;
    const lock = fails >= max ? this.now() + this.lockMs : 0;
    this.db.prepare('INSERT OR REPLACE INTO attempts (key, fails, locked_until) VALUES (?,?,?)').run(key, fails, lock);
  }
  private clear(key: string) { this.db.prepare('DELETE FROM attempts WHERE key=?').run(key); }

  async login(username: string, password: string, code: string, ip: string, device = ''): Promise<LoginResult> {
    const uKey = `u:${String(username).toLowerCase().slice(0, 64)}`, iKey = `ip:${ip}`;
    const wait = Math.max(this.lockedFor(uKey), this.lockedFor(iKey));
    if (wait > 0) return { ok: false, reason: 'locked', retryAfterS: wait };

    const u = this.db.prepare('SELECT * FROM users WHERE username=?').get(String(username).toLowerCase()) as
      { username: string; pass_hash: string; totp_secret: string; last_counter: number } | undefined;
    const passOk = await verify(u ? u.pass_hash : await this.dummyHash, String(password)).catch(() => false);

    // TOTP: accept the previous, current or next 30 s step, but never a step at or before the last one used (replay).
    let codeOk = false, counter = -1;
    if (u) {
      const totp = newTotp(u.username, u.totp_secret);
      const delta = totp.validate({ token: String(code).replace(/\s/g, ''), timestamp: this.now(), window: 1 });
      if (delta !== null) {
        counter = Math.floor(this.now() / 1000 / 30) + delta;
        codeOk = counter > u.last_counter;
      }
    }
    if (!(u && passOk && codeOk)) {
      this.fail(uKey, this.maxUser); this.fail(iKey, this.maxIp);
      return { ok: false, reason: 'invalid' };
    }
    this.db.prepare('UPDATE users SET last_counter=? WHERE username=?').run(counter, u.username);
    this.clear(uKey);
    const token = randomBytes(32).toString('base64url');
    const expiresAt = this.now() + this.ttl;
    this.db.prepare('INSERT INTO sessions (token_hash, username, created, expires, device) VALUES (?,?,?,?,?)').run(sha(token), u.username, this.now(), expiresAt, device.slice(0, 80));
    return { ok: true, token, expiresAt };
  }

  /** Used by Caddy forward_auth on every /route and /tiles request. */
  verifyToken(token: string): string | null {
    if (!token) return null;
    const s = this.db.prepare('SELECT username, expires, revoked FROM sessions WHERE token_hash=?').get(sha(token)) as
      { username: string; expires: number; revoked: number } | undefined;
    return s && !s.revoked && s.expires > this.now() ? s.username : null;
  }
  logout(token: string) { this.db.prepare('UPDATE sessions SET revoked=1 WHERE token_hash=?').run(sha(token)); }
  revokeAll(username: string): number { return Number(this.db.prepare('UPDATE sessions SET revoked=1 WHERE username=? AND revoked=0').run(username.toLowerCase()).changes); }
  listSessions(username: string) { return this.db.prepare('SELECT created, expires, revoked, device FROM sessions WHERE username=? ORDER BY created DESC').all(username.toLowerCase()); }
}

// Vite strips the node: prefix from 'node:sqlite', so open the database through getBuiltinModule (works in node and in tests).
export function openDb(path: string): DatabaseSync {
  const { DatabaseSync: DB } = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite');
  return new DB(path);
}

/** What enrolment prints under the QR code. Default: nothing extra. With --show-secret: the typed secret for a password manager. */
export function secretDisplay(totp: OTPAuth.TOTP, showSecret: boolean): string {
  if (!showSecret) return "";
  return [
    "",
    "Authenticator link: " + totp.toString(),
    "Secret (base32):    " + totp.secret.base32,
    "Keep this secret only in your password manager (KeePassXC or Frost Keys). Do not paste it anywhere else.",
    "",
  ].join('\n');
}
