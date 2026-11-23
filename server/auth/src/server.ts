// HTTP front for the auth core. Caddy sits in front: /auth/* goes here, /route and /tiles call /auth/verify first.
import http from 'node:http';
import { mkdirSync } from 'node:fs';
import { Auth, openDb } from './core.ts';

const DATA = process.env.AUTH_DATA ?? '/data';
mkdirSync(DATA, { recursive: true, mode: 0o700 });
const auth = new Auth(openDb(`${DATA}/auth.db`));

const bearer = (req: http.IncomingMessage) => (/^Bearer (.+)$/.exec(String(req.headers.authorization ?? '')) ?? [])[1] ?? '';
const send = (res: http.ServerResponse, code: number, body?: unknown, h: Record<string, string> = {}) => {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store', ...h });
  res.end(body === undefined ? undefined : JSON.stringify(body));
};
function readJson(req: http.IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    let n = 0; const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => { n += c.length; if (n > 2048) { reject(new Error('too big')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString() || '{}')); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}
// Behind Caddy and Cloudflare the real client address is in CF-Connecting-IP (set by Cloudflare, passed on by Caddy as X-Client-IP).
const clientIp = (req: http.IncomingMessage) => String(req.headers['x-client-ip'] || req.socket.remoteAddress || 'unknown');

http.createServer(async (req, res) => {
  try {
    const path = new URL(req.url ?? '/', 'http://x').pathname; // the proxy may append the original query string
    if (req.method === 'GET' && path === '/auth/verify') { // forward_auth target: 2xx lets the request through
      return auth.verifyToken(bearer(req)) ? send(res, 204) : send(res, 401, { error: 'login required' });
    }
    if (req.method === 'POST' && path === '/auth/login') {
      const b = await readJson(req);
      const r = await auth.login(String(b.username ?? ''), String(b.password ?? ''), String(b.code ?? ''), clientIp(req), String(b.device ?? ''));
      if (r.ok) return send(res, 200, { token: r.token, expiresAt: r.expiresAt });
      if (r.reason === 'locked') return send(res, 429, { error: 'too many attempts', retryAfterS: r.retryAfterS }, { 'retry-after': String(r.retryAfterS) });
      return send(res, 401, { error: 'invalid credentials' }); // never says which of the three was wrong
    }
    if (req.method === 'POST' && path === '/auth/logout') { auth.logout(bearer(req)); return send(res, 204); }
    if (req.method === 'GET' && path === '/auth/health') return send(res, 200, { ok: true });
    send(res, 404, { error: 'not found' });
  } catch { send(res, 400, { error: 'bad request' }); }
}).listen(8081, '0.0.0.0', () => console.log('frost-nav-auth listening on 8081'));
