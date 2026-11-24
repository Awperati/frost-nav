import { describe, expect, it } from 'vitest';
import { Latest } from '../src/core/latest';

describe('Latest', () => {
  it('only the newest request is current', () => {
    const l = new Latest(); const a = l.next(), b = l.next();
    expect(l.isCurrent(a)).toBe(false); expect(l.isCurrent(b)).toBe(true);
  });
  it('a reply to an old request is dropped even when it arrives last', async () => {
    const l = new Latest(); const shown: string[] = [];
    const ask = (q: string, ms: number) => { const id = l.next(); return new Promise<void>((r) => setTimeout(() => { if (l.isCurrent(id)) shown.push(q); r(); }, ms)); };
    await Promise.all([ask('abc', 30), ask('abcd', 5)]); // "abc" answers late
    expect(shown).toEqual(['abcd']);
  });
  it('starting a new request (or cancelling) drops the one in flight', () => {
    const l = new Latest(); const id = l.next(); l.next(); expect(l.isCurrent(id)).toBe(false);
  });
});
