import { describe, it, expect } from 'vitest';
import { mutedValue, parseMuted } from '../src/core/voicePref';

describe('saved voice choice', () => {
  it('muted round-trips', () => expect(parseMuted(mutedValue(true))).toBe(true));
  it('unmuted round-trips', () => expect(parseMuted(mutedValue(false))).toBe(false));
  it('nothing saved means voice on', () => { expect(parseMuted(null)).toBe(false); expect(parseMuted(undefined)).toBe(false); expect(parseMuted('')).toBe(false); });
});
