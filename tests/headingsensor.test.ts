import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compassNote } from '../src/core/orientation';

const read = (...p: string[]) => readFileSync(join(process.cwd(), ...p), 'utf8').replace(/\r\n/g, '\n');

const native = vi.hoisted(() => ({ available: vi.fn(() => true), start: vi.fn(() => true), stop: vi.fn(() => true), setLocation: vi.fn(() => true), remove: vi.fn(), cb: null as null | ((e: { mag: number; trueDeg: number; accuracy: number }) => void), addListener: vi.fn() }));
vi.mock('expo', () => ({ requireOptionalNativeModule: () => ({ available: native.available, start: native.start, stop: native.stop, setLocation: native.setLocation, addListener: native.addListener }) }));
import { compassSample, setSensorLocation, watchCompass } from '../src/headingSensor';

describe('the compass wrapper', () => {
  beforeEach(() => { native.available.mockReset().mockReturnValue(true); native.start.mockReset().mockReturnValue(true); native.stop.mockClear(); native.remove.mockClear(); native.setLocation.mockClear(); native.addListener.mockReset().mockImplementation((_n: string, cb: never) => { native.cb = cb; return { remove: native.remove }; }); });
  it('true north when the position is known, magnetic north before that', () => {
    expect(compassSample({ mag: 100, trueDeg: 110, accuracy: 3 })).toEqual({ deg: 110, accuracy: 3 }); expect(compassSample({ mag: 100, trueDeg: -1, accuracy: 2 })).toEqual({ deg: 100, accuracy: 2 });
  });
  it('accuracy is kept between 0 and 3 whatever the phone says', () => { expect(compassSample({ mag: 1, trueDeg: -1, accuracy: -1 }).accuracy).toBe(0); expect(compassSample({ mag: 1, trueDeg: -1, accuracy: 9 }).accuracy).toBe(3); expect(compassSample({ mag: 1, trueDeg: -1, accuracy: NaN }).accuracy).toBe(0); });
  it('passes the samples on and stops the sensor when you stop listening', () => {
    const got: unknown[] = []; const off = watchCompass((c) => got.push(c)); expect(off).not.toBeNull(); native.cb?.({ mag: 10, trueDeg: 15, accuracy: 3 }); expect(got).toEqual([{ deg: 15, accuracy: 3 }]);
    off!(); expect(native.remove).toHaveBeenCalled(); expect(native.stop).toHaveBeenCalled();
  });
  it('a phone without the sensor, or a sensor that will not start, gives null (the app falls back)', () => {
    native.available.mockReturnValue(false); expect(watchCompass(() => {})).toBeNull();
    native.available.mockReturnValue(true); native.start.mockReturnValue(false); expect(watchCompass(() => {})).toBeNull(); expect(native.remove).toHaveBeenCalled();
    native.start.mockImplementation(() => { throw new Error('x'); }); expect(watchCompass(() => {})).toBeNull();
  });
  it('the position goes to the module for the declination, and a failure there is not a crash', () => {
    setSensorLocation(-21.1, 149.2, null); expect(native.setLocation).toHaveBeenCalledWith(-21.1, 149.2, 0);
    native.setLocation.mockImplementationOnce(() => { throw new Error('x'); }); expect(() => setSensorLocation(1, 2, 3)).not.toThrow();
  });
});

describe('the native module', () => {
  const kt = read('modules', 'heading-sensor', 'android', 'src', 'main', 'java', 'app', 'frosttechnology', 'nav', 'headingsensor', 'HeadingSensorModule.kt');
  it('is linked', () => expect(read('modules', 'heading-sensor', 'expo-module.config.json')).toContain('app.frosttechnology.nav.headingsensor.HeadingSensorModule'));
  it('uses the fused rotation-vector sensor at a fast rate, throttled to 25 a second, and handles the screen turning and the phone held upright', () => {
    expect(kt).toContain('TYPE_ROTATION_VECTOR'); expect(kt).toContain('SENSOR_DELAY_GAME'); expect(kt).toContain('now - lastEmit < 40'); expect(kt).toContain('Surface.ROTATION_90'); expect(kt).toContain('val back = floatArrayOf(-r[2], -r[5], -r[8])');
  });
  it('turns magnetic north into true north with the declination, and reports the sensor accuracy', () => {
    expect(kt).toContain('GeomagneticField'); expect(kt).toContain('"trueDeg"'); expect(kt).toContain('"accuracy" to accuracy'); expect(kt).toContain('onAccuracyChanged');
  });
  it('lets go of the sensor when stopped or destroyed', () => { expect(kt).toContain('unregisterListener'); expect(kt).toContain('OnDestroy'); });
});

describe('what the screen says about the compass', () => {
  const r = (compassAccuracy: number | null, source: 'gps' | 'blend' | 'compass' | 'hold') => ({ heading: 0, source, still: source === 'hold', compassAccuracy });
  it('nothing when it is fine, when there is none, or while the GPS course is steering', () => {
    expect(compassNote(r(3, 'hold'))).toBeNull(); expect(compassNote(r(2, 'compass'))).toBeNull(); expect(compassNote(r(null, 'hold'))).toBeNull(); expect(compassNote(r(0, 'gps'))).toBeNull(); expect(compassNote(r(1, 'blend'))).toBeNull();
  });
  it('a plain note with what to do, when it is low or unreliable and not the GPS steering', () => {
    expect(compassNote(r(1, 'hold'))).toBe('Compass low accuracy. Wave the phone in a figure 8.'); expect(compassNote(r(0, 'compass'))).toBe('Compass unreliable. Wave the phone in a figure 8.');
  });
});

describe('App.tsx', () => {
  const app = read('App.tsx');
  it('listens to the fast compass, falls back to the expo one, and stops whichever it started', () => {
    expect(app).toContain('watchCompass('); expect(app).toContain('Location.watchHeadingAsync('); expect(app).toContain('stopCompass?.()'); expect(app).toContain('setSensorLocation(');
  });
  it('shows the compass note as a live region above the bottom panel', () => { expect(app).toContain('compassMsg &&'); expect(app).toContain('accessibilityLiveRegion="polite" accessibilityLabel={compassMsg}'); });
  it('the compass is only listened to when the plan says so (not with the screen off)', () => expect(app).toContain('if (!plan.compass) return;'));
});
