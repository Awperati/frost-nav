import { describe, expect, it } from 'vitest';
import { closeGapM, nextPrompt } from '../src/core/guidance';
import type { Maneuver } from '../src/core/valhalla';

const mk = (text: string, shapeStart: number, verbal?: string, type = 15): Maneuver => ({ text, verbal, type, lengthM: 50, timeS: 5, shapeStart, shapeEnd: shapeStart + 1 });
const left = mk('Turn left onto High Street.', 3, 'Turn left onto High Street. Then Turn right onto Mill Road.'), right = mk('Turn right onto Mill Road.', 4);

describe('two close turns are called as one', () => {
  it('driving: second turn within 150 m is added once, with Valhalla\'s own "Then" tail replaced', () => {
    const said = new Set<string>();
    expect(nextPrompt(left, 350, 14, said, { m: right, gapM: 120 })).toEqual({ at: 'far', text: 'In 350 metres, turn left onto High Street, then turn right onto Mill Road' });
    expect(nextPrompt(left, 140, 14, said, { m: right, gapM: 120 })?.text).toBe('Turn left onto High Street, then turn right onto Mill Road');
    expect(nextPrompt(left, 20, 14, said, { m: right, gapM: 120 })).toEqual({ at: 'now', text: 'Turn left onto High Street.' });
    expect(nextPrompt(right, 160, 14, said, null)).toBeNull(); // the second turn's far was already said
    expect(nextPrompt(right, 20, 14, said, null)).toEqual({ at: 'now', text: 'Turn right onto Mill Road.' });
  });
  it('a turn further than the gap after is not added', () => {
    expect(nextPrompt(left, 140, 14, new Set(), { m: right, gapM: 151 })?.text).toBe('Turn left onto High Street. Then Turn right onto Mill Road.'.replace(' Then Turn', ' Then Turn'));
  });
  it('walking uses 40 m', () => {
    expect(closeGapM(1.4)).toBe(40); expect(closeGapM(14)).toBe(150);
    expect(nextPrompt(right, 35, 1.4, new Set(), { m: mk('Turn left.', 9), gapM: 30 })?.text).toBe('Turn right onto Mill Road, then turn left');
    expect(nextPrompt(right, 35, 1.4, new Set(), { m: mk('Turn left.', 9), gapM: 60 })?.text).toBe('Turn right onto Mill Road.');
  });
  it('a late first prompt with a close next turn says both once, as "now"', () => {
    const said = new Set<string>();
    expect(nextPrompt(right, 45, 14, said, { m: mk('Turn left.', 9), gapM: 60 })).toEqual({ at: 'now', text: 'Turn right onto Mill Road, then turn left' });
    expect(nextPrompt(right, 20, 14, said, { m: mk('Turn left.', 9), gapM: 60 })).toBeNull();
  });
  it('without a close next turn nothing changes', () => {
    expect(nextPrompt(right, 140, 14, new Set(), null)?.text).toBe('Turn right onto Mill Road.');
  });
});
