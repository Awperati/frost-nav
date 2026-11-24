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
  it('an arrival maneuver not yet reached reads "Destination in ..."', () => {
    expect(ARRIVE_NEAR_M).toBe(30);
    expect(bannerText(arrive(), 100)).toBe('Destination in 100 m');
    expect(bannerText(arrive(5), 1500)).toBe('Destination in 1.5 km');
    expect(bannerText(arrive(6), 31)).toBe('Destination in 30 m');
  });
  it('within 30 m it still waits for the real arrival, and every other maneuver keeps its own words', () => {
    expect(bannerText(arrive(), 30)).toBe('Destination in 30 m'); // the arrival card takes over at the real arrival
    expect(bannerText(arrive(), 5)).toBe('Destination in 10 m');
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
    expect(noticeText('49 Bridge Road', arrive(), 20).text).toBe('Destination in 20 m');
    expect(noticeText('x', { text: 'Turn left.' }, 100).text).toBe('100 m · Turn left');
  });
  it('the voice does not say "you have arrived" 400 m or 150 m out', () => {
    const far = nextPrompt(arrive(), 400, 14, new Set()); expect(far).toEqual({ at: 'far', text: 'Your destination is in 400 metres' });
    const near = nextPrompt(arrive(), 140, 14, new Set()); expect(near).toEqual({ at: 'near', text: 'Your destination is in 140 metres' });
    expect(nextPrompt(arrive(), 20, 14, new Set())).toEqual({ at: 'now', text: 'Your destination is ahead.' });
  });
  it('is on the screen', () => {
    const app = readFileSync('App.tsx', 'utf8').replace(/\r\n/g, '\n');
    expect(app).toContain('bannerText(prog.next, prog.distToNextM, route.maneuvers[route.maneuvers.indexOf(prog.next) - 1])'); expect(app).toContain('tripLine(prog.next, prog.distToNextM, prog.remainingM)');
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
    expect(app).toContain('mapRef.current.project([destPin.lon, destPin.lat])'); expect(app).toContain("signSide === 'left'"); expect(app).toContain("signSide === 'faded'"); expect(app).toContain("signSide === 'left' ? { left: space.pad + mapLeft } : { right: space.pad }"); expect(app).not.toContain("limit: { position: 'absolute', right"); // one side only: both set would stretch the sign across the screen
  });
});

import { FIT_MIN_ZOOM, fitZoom } from '../src/core/camera';
import { destination } from '../src/core/loop';
describe('the camera keeps the destination pin on the map near the end', () => {
  const you = { lat: -21.1635, lon: 149.19 }, W = 411, H = 890, TOP = 140, BOTTOM = 110, Z = 17.2;
  const at = (bearing: number, m: number, dir: number) => destination(you, dir, m);
  it('a pin well ahead of a heading-up map, or far away, changes nothing', () => {
    expect(fitZoom(Z, you, at(90, 150, 90), 90, W, H, TOP, BOTTOM)).toBe(Z); // straight ahead, 150 m
    expect(fitZoom(Z, you, at(0, 800, 0), 0, W, H, TOP, BOTTOM)).toBe(Z); // far
    expect(fitZoom(Z, null, at(0, 100, 0), 0, W, H, TOP, BOTTOM)).toBe(Z);
  });
  it('a pin 100 m to the side (north-up, east) would sit at the edge: the map zooms out until it is inside', () => {
    const z = fitZoom(Z, you, at(0, 100, 90), 0, W, H, TOP, BOTTOM); expect(z).toBeLessThan(Z); expect(z).toBeGreaterThanOrEqual(FIT_MIN_ZOOM);
    const o = toPixelsAt(at(0, 100, 90), z); expect(Math.abs(o.x)).toBeLessThanOrEqual(W / 2 - 16 - 30 + 0.5);
  });
  it('the number tag above the pin also stays under the top panel', () => {
    const z = fitZoom(Z, you, at(0, 190, 0), 0, W, H, TOP + 200, BOTTOM); expect(z).toBeLessThan(Z);
  });
  it('eases in: nothing at 300 m, the whole move within 200 m', () => {
    const z300 = fitZoom(Z, you, at(0, 299, 90), 0, W, H, TOP, BOTTOM), z250 = fitZoom(Z, you, at(0, 250, 90), 0, W, H, TOP, BOTTOM), z150 = fitZoom(Z, you, at(0, 150, 90), 0, W, H, TOP, BOTTOM);
    expect(z300).toBeGreaterThan(z250 - 1e-9); expect(z300).toBeGreaterThan(Z - 0.2); expect(z150).toBeLessThan(Z);
  });
  it('is wired in App from the pin, the bearing and the panel heights', () => {
    const app = readFileSync('App.tsx', 'utf8').replace(/\r\n/g, '\n');
    expect(app).toContain('fitZoom(zoomBase, shown, destPin, cameraBearing(heading, northUp), width, height, land ? 28 : topH, land ? 0 : bottomH)');
  });
});
import { metresPerPixel, toPixels } from '../src/core/houseLabels';
const toPixelsAt = (p: { lat: number; lon: number }, z: number) => toPixels(p, { lat: -21.1635, lon: 149.19 }, z, 0);
void metresPerPixel;
