// Starts the real auth server on a spare port and checks what Caddy's forward_auth would see: 204, 401 and 429 with Retry-After.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Auth, newTotp, openDb } from '../src/core.ts';

const PORT = 18081, B = `http://127.0.0.1:${PORT}`;
let dir: string, proc: ChildProcess, token = '';
const verify = (kind: string | null, tok: string, ip = '10.0.0.1', uri = '/') =>
  fetch(`${B}/auth/verify`, { headers: { authorization: `Bearer ${tok}`, ...(kind ? { 'x-limit-kind': kind } : {}), 'x-forwarded-uri': uri, 'cf-connecting-ip': ip } });

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'fn-auth-'));
  const secret = newTotp('srvtest').secret.base32;
  const a = new Auth(openDb(join(dir, 'auth.db')));
  await a.createUser('srvtest', 'throwaway test pass 1234', secret);
  const r = await a.login('srvtest', 'throwaway test pass 1234', newTotp('srvtest', secret).generate(), '127.0.0.1');
  if (!r.ok) throw new Error('setup login failed');
  token = r.token;
  proc = spawn(process.execPath, [join(import.meta.dirname, '../src/server.ts')], { env: { ...process.env, AUTH_DATA: dir, PORT: String(PORT) }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { if ((await fetch(`${B}/auth/health`)).ok) return; } catch { /* not up yet */ } await new Promise((r) => setTimeout(r, 100)); }
  throw new Error('server did not start');
}, 20000);
afterAll(() => { proc?.kill(); try { rmSync(dir, { recursive: true, force: true }); } catch { /* the db may still be open on Windows */ } });

describe('forward_auth answers', () => {
  it('a bad token gets 401', async () => expect((await verify('route', 'nope', '10.9.9.9')).status).toBe(401));
  it('a good token gets 204', async () => expect((await verify('route', token, '10.1.1.1')).status).toBe(204));
  it('a route burst gets 429 with Retry-After, tiles still pass (X-Limit-Kind, not the path)', async () => {
    const codes: number[] = []; let ra: string | null = null;
    for (let i = 0; i < 30; i++) { const r = await verify('route', token, '10.2.2.2', '/12/1/2'); codes.push(r.status); if (r.status === 429) ra = r.headers.get('retry-after'); }
    expect(codes.slice(0, 15).every((c) => c === 204 || c === 429)).toBe(true);
    expect(codes).toContain(429);
    expect(Number(ra)).toBeGreaterThanOrEqual(1);
    expect((await verify('tiles', token, '10.2.2.2', '/12/1/2')).status).toBe(204);
  });
  it('the header decides the limit kind even when the path looks like tiles', async () => {
    const t2: number[] = [];
    for (let i = 0; i < 30; i++) t2.push((await verify('search', token, '10.3.3.3', '/tiles/x')).status);
    expect(t2).toContain(429); // search burst is 20
  });
  it('guessing bad tokens is limited per address, other addresses are not', async () => {
    let blocked = 0;
    for (let i = 0; i < 45; i++) if ((await verify('route', `bad${i}`, '10.4.4.4')).status === 429) blocked++;
    expect(blocked).toBeGreaterThan(5);
    expect((await verify('route', 'bad-other', '10.5.5.5')).status).toBe(401);
  });
});
