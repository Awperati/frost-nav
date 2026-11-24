import { describe, expect, it } from 'vitest';
import { SignInGate } from '../src/core/signin';

describe('SignInGate: a dead login in the middle of a trip', () => {
  it('with no trip, go to the sign-in screen now', () => expect(new SignInGate().request()).toBe('now'));
  it('during a trip, keep navigating and sign in after it', () => {
    const g = new SignInGate(); g.setTrip(true);
    expect(g.request()).toBe('later'); expect(g.request()).toBe('later');
    g.setTrip(false); expect(g.tripEnded()).toBe(true);
  });
  it('the sign-in is due once, not again at the next trip', () => {
    const g = new SignInGate(); g.setTrip(true); g.request(); expect(g.tripEnded()).toBe(true); expect(g.tripEnded()).toBe(false);
  });
  it('a trip that ends with a good login owes nothing', () => { const g = new SignInGate(); g.setTrip(true); expect(g.tripEnded()).toBe(false); });
});
