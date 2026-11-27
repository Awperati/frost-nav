// Very long drives had no speed sign at all: Valhalla refuses a speed-limit question over 1000 km (error 154) or 16000 points (153).
// The app now asks in pieces and joins the answers.
import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ url: '' }));
vi.mock('../src/auth', () => ({ authHeader: () => ({}) }));
vi.mock('../src/config', () => ({ config: { get trace() { return state.url; }, valhalla: '', search: '', isochrone: '', addresses: '' } }));
import { fetchLimits } from '../src/api';
import { TRACE_MAX_KM, TRACE_MAX_POINTS, cumulative, decodeCount, tracePieces } from '../src/core/progress';

/** a line going north: `n` points, `stepM` apart */
const line = (n: number, stepM: number) => Array.from({ length: n }, (_, i) => [140, -40 + (i * stepM) / 111_320] as [number, number]);

let server: Server;
const asked: number[] = [];
beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const n = decodeCount(JSON.parse(body).encoded_polyline); asked.push(n);
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ edges: [{ speed_limit: 100, begin_shape_index: 0, end_shape_index: n - 1 }] }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  state.url = `http://127.0.0.1:${(server.address() as { port: number }).port}/trace_attributes`;
});
afterAll(() => { server.closeAllConnections(); server.close(); });

describe('speed limits on very long drives', () => {
  it('a normal drive is one question, the whole line', () => { const s = line(3000, 100); expect(tracePieces(s)).toEqual([{ from: 0, shape: s }]); });
  it('long or many-pointed lines are cut under both limits, joined end to start', () => {
    for (const s of [line(20094, 100), line(8615, 260), line(40000, 20)]) {
      const pieces = tracePieces(s);
      expect(pieces.length).toBeGreaterThan(1);
      pieces.forEach((p, i) => {
        expect(p.shape.length).toBeLessThanOrEqual(TRACE_MAX_POINTS);
        expect(cumulative(p.shape).at(-1)!).toBeLessThanOrEqual(TRACE_MAX_KM * 1000);
        expect(p.shape[0]).toBe(s[p.from]);
        if (i) expect(p.from).toBe(pieces[i - 1].from + pieces[i - 1].shape.length - 1);
      });
      expect(pieces.at(-1)!.from + pieces.at(-1)!.shape.length).toBe(s.length);
    }
  });
  it('the answers are put back at the right places along the route', async () => {
    asked.length = 0;
    const s = line(20094, 100), limits = await fetchLimits({ shape: s } as any);
    expect(asked.length).toBeGreaterThan(1);
    expect(limits[0].fromIndex).toBe(0); expect(limits.at(-1)!.toIndex).toBe(s.length - 1);
    for (let i = 1; i < limits.length; i++) expect(limits[i].fromIndex).toBe(limits[i - 1].toIndex);
  });
});
