// Nothing kept the screen on: the phone went to sleep in the middle of a drive. It stays on for a drive trip with the app in front, and only then
// (walks and runs go in a pocket).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { screenStaysOn } from '../src/core/gps';
const read = (p: string) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

describe('the screen during a trip', () => {
  it('stays on for a drive trip in front of you', () => { expect(screenStaysOn(true, 'drive', true)).toBe(true); });
  it.each([[false, 'drive', true], [true, 'drive', false], [true, 'walk', true], [true, 'run', true]] as const)('not for trip=%s mode=%s inFront=%s', (trip, mode, front) => {
    expect(screenStaysOn(trip, mode, front)).toBe(false);
  });
  it('is wired: asked whenever the trip, the mode or the app state changes, and given up when the screen goes away', () => {
    expect(read('App.tsx')).toContain('tripService.keepScreenOn(screenStaysOn(navigating, mode, appActive));');
    expect(read('App.tsx')).toContain('return () => tripService.keepScreenOn(false);');
    expect(read('src/tripService.ts')).toContain('native?.keepScreenOn(on)');
    const kt = read('modules/trip-service/android/src/main/java/app/frosttechnology/nav/tripservice/TripServiceModule.kt');
    expect(kt).toContain('Function("keepScreenOn")');
    expect(kt).toContain('addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)');
    expect(kt).toContain('clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)');
  });
});
