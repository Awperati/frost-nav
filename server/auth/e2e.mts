// End-to-end check of the whole stack through Caddy using a throwaway DEV user in the local auth-data DB.
import { Auth, newTotp, openDb } from './src/core.ts';
import { writeFileSync } from 'node:fs';
const BASE = process.env.BASE ?? 'http://localhost:8799';
const PASS = 'dev-only-password-1234';
const a = new Auth(openDb(process.env.DB ?? '../auth-data/auth.db'));
const secret = newTotp('devtest').secret.base32;
await a.createUser('devtest', PASS, secret);
if (process.env.SEED_OUT) writeFileSync(process.env.SEED_OUT, secret);
const code = () => newTotp('devtest', secret).generate();
const post = (p: string, body: unknown, h: Record<string, string> = {}) => fetch(BASE + p, { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify(body) });
const route = { locations: [{ lat: -33.8688, lon: 151.2093 }, { lat: -33.8568, lon: 151.2153 }], costing: 'auto' };
const show = (n: string, v: unknown) => console.log(n.padEnd(46), v);

show('route without token', (await post('/route', route)).status);
show('tiles without token', (await fetch(BASE + '/tiles/sydney/14/9648/6144')).status);
show('login wrong password', (await post('/auth/login', { username: 'devtest', password: 'nope-nope-nope', code: code() })).status);
show('login wrong code', (await post('/auth/login', { username: 'devtest', password: PASS, code: '000000' })).status);
const ok = await post('/auth/login', { username: 'devtest', password: PASS, code: code(), device: 'e2e' });
const { token } = await ok.json() as { token: string };
show('login right', ok.status);
const again = await post('/auth/login', { username: 'devtest', password: PASS, code: code() });
show('login same code again (replay)', again.status);
const auth = { authorization: `Bearer ${token}` };
const r = await post('/route', route, auth);
show('route with token', `${r.status} ${(await r.json() as any).trip?.summary?.length} km`);
show('tiles with token', (await fetch(BASE + '/tiles/sydney/12/3770/2457', { headers: auth })).status);
show('search without token', (await fetch(BASE + '/search?q=bondi')).status);
const sr = await fetch(BASE + '/search?q=Bondi%20Beach&limit=2', { headers: auth });
show('search with token', `${sr.status} ${((await sr.json()) as any).features?.[0]?.properties?.name}`);
show('bad token on route', (await post('/route', route, { authorization: 'Bearer nope' })).status);
// rate limit: 25 quick route calls -> the first 20 pass, then 429 with Retry-After; tiles unaffected
const codes: number[] = []; let ra: string | null = null;
for (let i = 0; i < 25; i++) { const x = await post('/route', route, auth); codes.push(x.status); if (x.status === 429) ra = x.headers.get('retry-after'); await x.arrayBuffer(); }
show('25 routes: 429 count, retry-after header', `${codes.filter((c) => c === 429).length} ${ra}`);
show('tiles still fine while routes limited', (await fetch(BASE + '/tiles/sydney/12/3770/2457', { headers: auth })).status);
show('40 bad tokens: 429 count', (await Promise.all(Array.from({ length: 40 }, (_, i) => post('/route', route, { authorization: `Bearer bad${i}` })))).filter((x) => x.status === 429).length);
await post('/auth/logout', {}, auth);
show('route after logout', (await post('/route', route, auth)).status);
show('unknown path', (await fetch(BASE + '/admin')).status);
process.exit(0);
