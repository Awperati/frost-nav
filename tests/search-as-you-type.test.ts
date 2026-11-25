// Owner's phone: typed "Mackay Psychiatry Group", nothing appeared and the home hint stayed. The place is not in our search data (the real index answers 0 results for it),
// and an empty answer showed nothing at all. Search already ran while typing; now the screen always says "Searching…" or "No places found for …".
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('../src/auth', () => ({ authHeader: () => ({}) }));
vi.mock('../src/config', () => ({ config: { valhalla: 'http://x/route', search: 'http://x/search', trace: 'http://x/trace', isochrone: 'http://x/isochrone', base: 'http://x' } }));
import { searchPlaces } from '../src/api';
import { SEARCH_DEBOUNCE_MS, searchRowText, worthSearching } from '../src/core/geocode';

const app = readFileSync(join(process.cwd(), 'App.tsx'), 'utf8').replace(/\r\n/g, '\n');
const A = { lat: -21.14, lon: 149.19 };
const NAME = 'Mackay Psychiatry Group';
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('when the search starts', () => {
  it('after 3 characters and a 300 ms pause', () => {
    expect(SEARCH_DEBOUNCE_MS).toBe(300); expect(worthSearching('ma')).toBe(false); expect(worthSearching('mac')).toBe(true); expect(worthSearching('  ma ')).toBe(false);
    expect(app).toContain('setTimeout(() => runSearch(q), SEARCH_DEBOUNCE_MS)'); expect(app).toContain('return () => clearTimeout(t);');
  });
  it('Enter searches at once, without the wait', () => { expect(app).toContain('onSubmitEditing={() => { if (worthSearching(q)) runSearch(q); }}'); });
});

describe('an older search never wins', () => {
  it('a newer search aborts the older request, and an old answer that still arrives is ignored', () => {
    expect(app).toContain('searchCtl.current?.abort(); const ctl = (searchCtl.current = new AbortController());');
    expect(app).toContain('searchPlaces(text, posRef.current, ctl.signal)'); expect(app).toContain('if (!searchSeq.current.isCurrent(id)) return;');
  });
  it('clearing the box (under 3 characters) cancels the request and empties the list', () => {
    expect(app).toContain('if (!worthSearching(q)) { searchCtl.current?.abort(); searchSeq.current.next(); setResults([]); setSstate(null); return; }');
  });
  it('the request really stops when the caller aborts', async () => {
    let seen: AbortSignal | undefined;
    vi.stubGlobal('fetch', vi.fn((_u: string, init: RequestInit) => { seen = init.signal!; return new Promise((_, rej) => init.signal!.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })))); }));
    const ctl = new AbortController(); const p = searchPlaces('bunnings', A, ctl.signal).catch((e) => e);
    expect(seen!.aborted).toBe(false); ctl.abort(); const e = await p; expect(seen!.aborted).toBe(true); expect(e).toBeInstanceOf(Error);
  });
  it('an already cancelled request is never sent on', async () => {
    const f = vi.fn((_u: string, init: RequestInit) => { if (init.signal!.aborted) return Promise.reject(Object.assign(new Error('aborted'), { name: 'AbortError' })); return Promise.resolve(new Response('{}')); }); vi.stubGlobal('fetch', f);
    const ctl = new AbortController(); ctl.abort(); await searchPlaces('bunnings', A, ctl.signal).catch(() => 0); expect(f.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });
});

describe('the line under the box (never a blank screen)', () => {
  it('"Searching…" from the first key that makes the text worth searching, until the answer comes', () => {
    expect(searchRowText(NAME, { q: NAME, kind: 'searching' }, 0)).toBe('Searching…');
    expect(app).toContain("setSstate({ q: q.trim(), kind: 'searching' });");
  });
  it('an empty answer says so, with the typed text and a hint', () => {
    const t = searchRowText(NAME, { q: NAME, kind: 'done' }, 0)!;
    expect(t).toContain('No places found for “Mackay Psychiatry Group”'); expect(t).toContain('Check the spelling, or try the street or suburb.');
  });
  it('nothing extra when there are results, when the text is short, when it is an old search, or when an error message already shows', () => {
    expect(searchRowText(NAME, { q: NAME, kind: 'done' }, 3)).toBeNull(); expect(searchRowText('ma', { q: 'ma', kind: 'done' }, 0)).toBeNull();
    expect(searchRowText('mackay', { q: 'mack', kind: 'done' }, 0)).toBeNull(); expect(searchRowText(NAME, null, 0)).toBeNull(); expect(searchRowText(NAME, { q: NAME, kind: 'failed' }, 0)).toBeNull();
  });
  it('a busy server says so instead of staying silent', () => { expect(searchRowText('bunnings', { q: 'bunnings', kind: 'busy' }, 0)).toBe('Lots of searches just now. One moment…'); expect(app).toContain("setSstate({ q: tq, kind: 'busy' })"); });
  it('trailing spaces do not hide it', () => { expect(searchRowText('Mackay Psychiatry Group ', { q: NAME, kind: 'done' }, 0)).toContain('No places found for “Mackay Psychiatry Group”'); });
  it('it shows on the home screen in place of the "Pick a mode" hint', () => {
    expect(app).toContain('{!!searchRow && <Text style={s.sub} accessibilityLiveRegion="polite">{searchRow}</Text>}'); expect(app).toContain('(searchRow && !msg) ? null :');
  });
});

describe('this exact name against the answer the server gives', () => {
  it('an empty answer (as the real index gives for it) comes back as no results, and the screen then says no places found', async () => {
    const f = vi.fn().mockResolvedValue(new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), { status: 200 })); vi.stubGlobal('fetch', f);
    const r = await searchPlaces(NAME, A); expect(r).toEqual([]);
    expect(String(f.mock.calls[0][0])).toContain('q=Mackay+Psychiatry+Group'); expect(searchRowText(NAME, { q: NAME, kind: 'done' }, r.length)).toContain('No places found');
  });
});
