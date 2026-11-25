// The route of a run is kept in pieces: a new piece after a GPS jump or a long gap, so no line is drawn across the break.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RunTracker } from '../src/core/run';
import { MAX_LINE_POINTS, MAX_SEGMENTS, linesFromString, linesToString, lineFromString, lineToString, parseRun, serializeRun } from '../src/core/runHistory';
import { parseActive, serializeActive } from '../src/core/runStorage';
import { destination } from '../src/core/loop';
import { distanceM } from '../src/core/corrections';

const src = (f: string) => readFileSync(join(process.cwd(), f), 'utf8').replace(/\r\n/g, '\n');
const T0 = 30_000_000, START = { lat: -21.14, lon: 149.18 };
const at = (m: number, sec: number, bearing = 90) => ({ ...destination(START, bearing, m), t: T0 + sec * 1000, accuracy: 5 });
/** The biggest step between two neighbouring points inside any one piece (metres). */
const widest = (segs: [number, number][][]) => Math.max(0, ...segs.flatMap((g) => g.slice(1).map((p, i) => distanceM(g[i][1], g[i][0], p[1], p[0]))));

describe('pieces of the route', () => {
  it('a steady run is one piece', () => { const tr = new RunTracker(5000, 70, T0); for (let s = 0; s <= 200; s++) tr.feed(at(3 * s, s)); expect(tr.segments).toHaveLength(1); expect(tr.pointCount).toBe(tr.points.length); });
  it('a GPS jump that does not go away starts a new piece, and no piece has a jump inside it', () => {
    const tr = new RunTracker(5000, 70, T0); for (let s = 0; s <= 100; s++) tr.feed(at(3 * s, s)); // 300 m
    for (let s = 101; s <= 103; s++) tr.feed(at(5000 + s, s, 200)); // three fixes 5 km off, in a row: the line starts again over there
    for (let s = 104; s <= 150; s++) tr.feed(at(5103 + 3 * (s - 103), s, 200));
    expect(tr.segments).toHaveLength(2); expect(widest(tr.segments)).toBeLessThan(15); expect(tr.stats(T0 + 150_000).distM).toBeLessThan(450);
  });
  it('one bad fix that goes away again is not a break', () => {
    const tr = new RunTracker(5000, 70, T0); for (let s = 0; s <= 50; s++) tr.feed(at(3 * s, s)); tr.feed(at(4000, 51, 10)); for (let s = 52; s <= 100; s++) tr.feed(at(3 * s, s));
    expect(tr.segments).toHaveLength(1); expect(widest(tr.segments)).toBeLessThan(15);
  });
  it('a gap of more than 15 minutes starts a new piece; a short gap does not', () => {
    const a = new RunTracker(5000, 70, T0), b = new RunTracker(5000, 70, T0); for (const t of [a, b]) for (let s = 0; s <= 100; s++) t.feed(at(3 * s, s));
    a.feed(at(900, 100 + 20 * 60)); a.feed(at(904, 100 + 20 * 60 + 1)); a.feed(at(908, 100 + 20 * 60 + 2)); b.feed(at(900, 100 + 5 * 60)); b.feed(at(904, 100 + 5 * 60 + 1));
    expect(a.segments).toHaveLength(2); expect(a.segments[1]).toHaveLength(3); expect(b.segments).toHaveLength(1);
  });
  it('after a kill and a late reopen the line carries on in a new piece (the first piece is kept)', () => {
    const tr = new RunTracker(5000, 70, T0); for (let s = 0; s <= 100; s++) tr.feed(at(3 * s, s)); const snap = parseActive(serializeActive(tr.snapshot(T0 + 100_000)))!;
    const rt = RunTracker.restore(snap, 70, T0 + 3 * 3_600_000); rt.feed(at(2000, 3 * 3600)); rt.feed(at(2003, 3 * 3600 + 1)); expect(rt.segments).toHaveLength(2); expect(rt.segments[0].length).toBe(snap.segments[0].length);
  });
});

describe('saved runs and checkpoints keep the pieces', () => {
  const two = (): [number, number][][] => { const mk = (b: number, n: number, bearing: number) => Array.from({ length: n }, (_, i) => { const p = destination(START, bearing, b + 20 * i); return [p.lon, p.lat] as [number, number]; }); return [mk(0, 30, 90), mk(5000, 25, 200)]; };
  it('the text round trip keeps two pieces apart, and pieces never merge', () => { const s = linesToString(two()), back = linesFromString(s); expect(s).toContain(';'); expect(back).toHaveLength(2); expect(back[0].length).toBeGreaterThan(1); expect(back[1].length).toBeGreaterThan(1); });
  it('";" can never be part of a polyline text (they use only characters 63 to 126)', () => {
    for (let i = 0; i < 200; i++) { const segs = [[...Array(8)].map((_, j) => [149 + (i % 7) * 0.01 + j * 0.0007, -21 + (i % 5) * 0.01 + ((j * i) % 3) * 0.0004] as [number, number])]; for (const ch of linesToString(segs)) expect(ch.charCodeAt(0)).toBeGreaterThanOrEqual(63); }
  });
  it('an OLD saved run (one polyline, no ";") loads as one piece, and a flat list still works', () => {
    const pts = two()[0], old = lineToString(pts); expect(old).not.toContain(';'); expect(linesFromString(old)).toHaveLength(1); expect(lineFromString(old).length).toBeGreaterThan(1);
    const rec = { v: 1 as const, id: '1', startedAt: 1, distM: 600, timeS: 300, movingS: 280, avgPaceSPerKm: 466, kcal: 40, goalM: 5000, line: old }; expect(parseRun(JSON.stringify(rec))).toEqual(rec); expect(linesFromString(parseRun(serializeRun(rec))!.line)).toHaveLength(1);
  });
  it('an old checkpoint (one polyline in "line") is read as one piece', () => {
    const tr = new RunTracker(5000, 70, T0); for (let s = 0; s <= 100; s++) tr.feed(at(3 * s, s)); const j = JSON.parse(serializeActive(tr.snapshot(T0 + 100_000))); j.line = lineToString(tr.points);
    const snap = parseActive(JSON.stringify(j))!; expect(snap.segments).toHaveLength(1); expect(snap.segments[0].length).toBeGreaterThan(1); expect(RunTracker.restore(snap, 70).segments).toHaveLength(1);
  });
  it('a checkpoint with two pieces comes back with two pieces', () => {
    const tr = new RunTracker(5000, 70, T0); for (let s = 0; s <= 100; s++) tr.feed(at(3 * s, s)); for (let s = 0; s <= 40; s++) tr.feed(at(3000 + 3 * s, 100 + 1200 + s));
    const snap = parseActive(serializeActive(tr.snapshot(T0 + 1_400_000)))!; expect(snap.segments).toHaveLength(2);
  });
  it('simplifying keeps every piece with at least 2 points, the total under the limit, and the record small even with many pieces', () => {
    const many = Array.from({ length: 40 }, (_, k) => Array.from({ length: 120 }, (_, i) => { const p = destination(destination(START, 90, k * 300), 0, i * 9 + (i % 5) * 3); return [p.lon, p.lat] as [number, number]; }));
    const s = linesToString(many), back = linesFromString(s); expect(back.length).toBeLessThanOrEqual(MAX_SEGMENTS); expect(back.every((g) => g.length >= 2)).toBe(true); expect(back.flat().length).toBeLessThanOrEqual(MAX_LINE_POINTS + 2 * MAX_SEGMENTS); expect(s.length).toBeLessThan(1500);
  });
  it('a piece of one point is dropped (nothing to draw), an empty route is an empty text', () => { expect(linesToString([[[149, -21]]])).toBe(''); expect(linesToString([])).toBe(''); expect(linesFromString('')).toEqual([]); expect(lineToString([[149, -21]])).toBe(''); });
});

describe('drawn on the map and in the history', () => {
  const app = src('App.tsx'), ui = src('src/RunUi.tsx');
  it('the map line is one line per piece (MultiLineString), nothing joins them', () => { expect(app).toContain("type: 'MultiLineString' as const, coordinates: runPieces"); expect(app).toContain('runLine.filter((g) => g.length > 1)'); expect(app).toContain('setRunLine(rt.segments.map((g) => g.slice()))'); });
  it('the saved line, the checkpoint and the finish card all use the pieces', () => { expect(app).toContain('linesToString(rt.segments)'); expect(app).toContain('linesToString(o.segments)'); expect(app).not.toContain('lineToString('); });
  it('the sketch draws each piece along its own points only', () => { expect(ui).toContain('linesFromString(line)'); expect(ui).toContain('nothing joins one piece to the next'); });
});
