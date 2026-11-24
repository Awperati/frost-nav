import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ARRIVE_NEAR_M, arrivalAhead, bannerText, nextPrompt, tripLine } from '../src/core/guidance';
import { noticeText } from '../src/core/tripNotice';
import { turnLabel } from '../src/core/a11y';
import { speedSignSide } from '../src/core/camera';
import type { Maneuver } from '../src/core/valhalla';

const arrive = (type = 4): Maneuver => ({ text: 'You have arrived at your destination.', type, lengthM: 0, timeS: 0, shapeStart: 6, shapeEnd: 6 });
const turn: Maneuver = { text: 'Turn left onto Bridge Road.', type: 15, lengthM: 100, timeS: 10, shapeStart: 3, shapeEnd: 4 };

describe('the banner says "arrived" only at the real arrival', () => {
  it('an arrival maneuver still more than 30 m ahead reads "Destination in ..."', () => {
    expect(ARRIVE_NEAR_M).toBe(30);
    expect(bannerText(arrive(), 100)).toBe('Destination in 100 m');
    expect(bannerText(arrive(5), 1500)).toBe('Destination in 1.5 km');
    expect(bannerText(arrive(6), 31)).toBe('Destination in 30 m');
  });
  it('within 30 m, and for every other maneuver, the maneuver keeps its own words', () => {
    expect(bannerText(arrive(), 30)).toBe('You have arrived at your destination.');
    expect(bannerText(arrive(), 5)).toBe('You have arrived at your destination.');
    expect(bannerText(turn, 100)).toBe('Turn left onto Bridge Road.');
    expect(arrivalAhead(turn, 500)).toBe(false); expect(arrivalAhead(null, 500)).toBe(false);
  });
  it('the small line drops "to the next turn" when the next thing is the arrival', () => {
    expect(tripLine(arrive(), 100, 100)).toBe('0.1 km left');
    expect(tripLine(turn, 100, 1500)).toBe('100 m to the next turn, 1.5 km left');
  });
  it('the screen-reader line and the trip notification say it too', () => {
    expect(turnLabel(150, 450, true)).toBe('100 metres to the destination, 0.5 kilometres left');
    expect(turnLabel(150, 150)).toContain('to the next turn');
    expect(noticeText('49 Bridge Road', arrive(), 100).text).toBe('Destination in 100 m');
    expect(noticeText('49 Bridge Road', arrive(), 20).text).toBe('20 m · You have arrived at your destination');
    expect(noticeText('x', { text: 'Turn left.' }, 100).text).toBe('100 m · Turn left');
  });
  it('the voice does not say "you have arrived" 400 m or 150 m out', () => {
    const far = nextPrompt(arrive(), 400, 14, new Set()); expect(far).toEqual({ at: 'far', text: 'Your destination is in 400 metres' });
    const near = nextPrompt(arrive(), 140, 14, new Set()); expect(near).toEqual({ at: 'near', text: 'Your destination is in 140 metres' });
    expect(nextPrompt(arrive(), 20, 14, new Set())).toEqual({ at: 'now', text: 'You have arrived at your destination.' });
  });
  it('is on the screen', () => {
    const app = readFileSync('App.tsx', 'utf8').replace(/\r\n/g, '\n');
    expect(app).toContain('bannerText(prog.next, prog.distToNextM)'); expect(app).toContain('tripLine(prog.next, prog.distToNextM, prog.remainingM)');
  });
});

describe('the destination pin stays clear of the speed sign', () => {
  const W = 411, H = 890, B = 110; // the sign is the right-hand circle just above the bottom panel
  it('no pin, or a pin elsewhere: the sign stays on the right', () => {
    expect(speedSignSide(null, W, H, B)).toBe('right');
    expect(speedSignSide({ x: 200, y: 300 }, W, H, B)).toBe('right');
    expect(speedSignSide({ x: 200, y: H - B - 40 }, W, H, B)).toBe('right');
  });
  it('a pin under the right-hand sign sends the sign to the left', () => {
    expect(speedSignSide({ x: W - 40, y: H - B - 40 }, W, H, B)).toBe('left'); // his screenshot: pin at the right edge, level with the sign
    expect(speedSignSide({ x: W - 40, y: H - B - 90 }, W, H, B)).toBe('left'); // its number tag, above the point, reaches the sign
  });
  it('a pin in the way of both sides fades the sign instead', () => {
    expect(speedSignSide({ x: 50, y: H - B - 40 }, W, H, B)).toBe('right');
    expect(speedSignSide({ x: 100, y: H - B - 40 }, 200, H, B)).toBe('faded');
  });
  it('is wired: the map is asked where the pin is, the sign moves or fades', () => {
    const app = readFileSync('App.tsx', 'utf8').replace(/\r\n/g, '\n');
    expect(app).toContain('mapRef.current.project([destPin.lon, destPin.lat])'); expect(app).toContain("signSide === 'left'"); expect(app).toContain("signSide === 'faded'"); expect(app).toContain("signSide === 'left' ? { left: space.pad } : { right: space.pad }"); expect(app).not.toContain("limit: { position: 'absolute', right"); // one side only: both set would stretch the sign across the screen
  });
});
