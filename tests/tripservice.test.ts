import { beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NoticeThrottle, noticeDistance, noticeText } from '../src/core/tripNotice';

const root = process.cwd();
const read = (...p: string[]) => readFileSync(join(root, ...p), 'utf8');

describe('the trip notification text', () => {
  it('distance gets finer as the turn gets closer', () => {
    expect(noticeDistance(2400)).toBe('2.4 km'); expect(noticeDistance(1000)).toBe('1.0 km'); expect(noticeDistance(430)).toBe('450 m'); expect(noticeDistance(199)).toBe('200 m'); expect(noticeDistance(74)).toBe('70 m'); expect(noticeDistance(2)).toBe('10 m');
  });
  it('title is where to, text is the distance and the next turn', () => {
    expect(noticeText('Mater Hospital', { text: 'Turn left onto Sams Road.' }, 420)).toEqual({ title: 'To Mater Hospital', text: '400 m · Turn left onto Sams Road' });
  });
  it('without a name, a turn or a distance it still says something plain', () => {
    expect(noticeText(undefined, { text: 'Drive west.' }, null)).toEqual({ title: 'Frost Nav trip', text: 'Drive west.' });
    expect(noticeText('X', null, null)).toEqual({ title: 'To X', text: 'Trip on' });
    expect(noticeText('y'.repeat(200), null, null).title.length).toBeLessThanOrEqual(60);
  });
});

describe('the notification is not rewritten on every fix', () => {
  it('sends the first one, nothing for the same text, and a changed text only after 4 s', () => {
    const t = new NoticeThrottle();
    expect(t.shouldSend(1000, 'a')).toBe(true); expect(t.shouldSend(1500, 'a')).toBe(false);
    expect(t.shouldSend(2000, 'b')).toBe(false); expect(t.shouldSend(5000, 'b')).toBe(true); expect(t.shouldSend(9999, 'b')).toBe(false);
  });
  it('a new trip starts clean', () => { const t = new NoticeThrottle(); t.shouldSend(1000, 'a'); t.reset(); expect(t.shouldSend(1001, 'a')).toBe(true); });
});

const native = vi.hoisted(() => ({ show: vi.fn(() => true), stop: vi.fn(() => true), remove: vi.fn(), listener: null as null | (() => void), addListener: vi.fn() }));
const rn = vi.hoisted(() => ({ os: 'android', version: 34, check: vi.fn(), request: vi.fn() }));
vi.mock('expo', () => ({ requireOptionalNativeModule: () => ({ show: native.show, stop: native.stop, addListener: native.addListener }) }));
vi.mock('react-native', () => ({
  Platform: { get OS() { return rn.os; }, get Version() { return rn.version; } },
  PermissionsAndroid: { PERMISSIONS: { POST_NOTIFICATIONS: 'android.permission.POST_NOTIFICATIONS' }, RESULTS: { GRANTED: 'granted', DENIED: 'denied' }, check: rn.check, request: rn.request },
}));
import { askNotificationPermission, tripService } from '../src/tripService';

describe('the service wrapper', () => {
  beforeEach(() => { native.show.mockClear(); native.stop.mockClear(); rn.check.mockReset(); rn.request.mockReset(); rn.os = 'android'; rn.version = 34; native.addListener.mockReset().mockImplementation((_n: string, cb: () => void) => { native.listener = cb; return { remove: native.remove }; }); });
  it('show and stop reach the native service', () => { expect(tripService.show('To X', '50 m · Turn')).toBe(true); expect(native.show).toHaveBeenCalledWith('To X', '50 m · Turn'); tripService.stop(); expect(native.stop).toHaveBeenCalled(); });
  it('a refusal from Android (service not allowed to start) is not a crash', () => { native.show.mockImplementationOnce(() => { throw new Error('not allowed'); }); expect(tripService.show('a', 'b')).toBe(false); native.stop.mockImplementationOnce(() => { throw new Error('x'); }); expect(() => tripService.stop()).not.toThrow(); });
  it('Stop pressed in the notification reaches the app, and unsubscribing works', () => {
    const cb = vi.fn(); const off = tripService.onStop(cb); native.listener?.(); expect(cb).toHaveBeenCalledTimes(1); off(); expect(native.remove).toHaveBeenCalled();
  });
  it('Android 13 and later: asks once; already allowed means no question; refusing is fine', async () => {
    rn.check.mockResolvedValueOnce(true); expect(await askNotificationPermission()).toBe(true); expect(rn.request).not.toHaveBeenCalled();
    rn.check.mockResolvedValueOnce(false); rn.request.mockResolvedValueOnce('granted'); expect(await askNotificationPermission()).toBe(true);
    rn.check.mockResolvedValueOnce(false); rn.request.mockResolvedValueOnce('denied'); expect(await askNotificationPermission()).toBe(false);
    rn.check.mockRejectedValueOnce(new Error('x')); expect(await askNotificationPermission()).toBe(false);
  });
  it('two asks at the same moment make one question, not two screens', async () => {
    rn.check.mockResolvedValue(false); let answer: (v: string) => void = () => {}; rn.request.mockReturnValueOnce(new Promise<string>((r) => { answer = r; }));
    const a = askNotificationPermission(), b = askNotificationPermission(); await Promise.resolve(); await Promise.resolve(); answer('granted');
    expect(await a).toBe(true); expect(await b).toBe(true); expect(rn.request).toHaveBeenCalledTimes(1);
    rn.check.mockResolvedValue(true); expect(await askNotificationPermission()).toBe(true);
  });
  it('Android 12 and earlier, and other platforms, never ask', async () => {
    rn.version = 32; expect(await askNotificationPermission()).toBe(true); rn.version = 34; rn.os = 'ios'; expect(await askNotificationPermission()).toBe(true); expect(rn.check).not.toHaveBeenCalled(); expect(rn.request).not.toHaveBeenCalled();
  });
});

describe('the native service is declared the way Android 14 needs', () => {
  const manifest = read('modules', 'trip-service', 'android', 'src', 'main', 'AndroidManifest.xml');
  it('asks for the foreground service, its location type and the notification permission', () => {
    for (const p of ['FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_LOCATION', 'POST_NOTIFICATIONS']) expect(manifest).toContain(`android.permission.${p}"`);
  });
  it('the service is private, of type location, and stops with the app', () => {
    expect(manifest).toContain('android:name=".TripService"'); expect(manifest).toContain('android:foregroundServiceType="location"'); expect(manifest).toContain('android:exported="false"'); expect(manifest).toContain('android:stopWithTask="true"');
  });
  it('the service has a Stop button, is ongoing, does not come back by itself and ends when the task is removed', () => {
    const kt = read('modules', 'trip-service', 'android', 'src', 'main', 'java', 'app', 'frosttechnology', 'nav', 'tripservice', 'TripService.kt');
    expect(kt).toContain('.addAction(0, "Stop"'); expect(kt).toContain('.setOngoing(true)'); expect(kt).toContain('START_NOT_STICKY'); expect(kt).toContain('onTaskRemoved'); expect(kt).toContain('FOREGROUND_SERVICE_TYPE_LOCATION'); expect(kt).toContain('onStopPressed?.invoke()');
  });
  it('the module is linked and its folder is not git-ignored (only the generated root android folder is)', () => {
    expect(read('modules', 'trip-service', 'expo-module.config.json')).toContain('app.frosttechnology.nav.tripservice.TripServiceModule');
    expect(read('.gitignore').split(/\r?\n/)).toContain('/android/');
    expect(() => execFileSync('git', ['check-ignore', '-q', 'modules/trip-service/android/build.gradle'], { cwd: root })).toThrow(); // exit 1 = not ignored
  });
});

describe('the app runs the service only while a trip is on', () => {
  const app = read('App.tsx');
  it('stops it when there is no route (End, arrival, a cleared trip) and starts it when a route is set, after the notification question', () => {
    expect(app).toContain("if (!route) { if (!runRef.current) tripService.stop(); notice.current.reset(); return; }"); expect(app).toContain('askNotificationPermission().finally(');
  });
  it('updates the notification from the progress, through the throttle, and not after arrival', () => { expect(app).toContain("prog.state === 'arrived') return;"); expect(app).toContain('notice.current.shouldSend(Date.now(), n.title + n.text)) tripService.show('); });
  it('Stop in the notification ends the trip like the End button', () => { expect(app).toContain('tripService.onStop(() => { endTripRef.current(); finishRunRef.current(); })'); expect(app).toContain('endTripRef.current = endTrip;'); });
  it('keeps the battery GPS plan from before (best fixes only during a trip)', () => expect(app).toContain('gpsPlan(!!route || running, appActive)'));
});
