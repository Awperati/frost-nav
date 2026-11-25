import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { IDLE_GPS, gpsPlan } from '../src/core/gps';
import { GPS_OLD, GPS_UPDATES } from '../src/core/puck';

describe('how hard the GPS works', () => {
  it('a trip gets the best fixes as often as the arrow needs, in front or not', () => {
    for (const active of [true, false]) { const p = gpsPlan(true, active); expect(p).toMatchObject({ watch: true, accuracy: 'best', distanceInterval: GPS_UPDATES.distanceInterval, timeInterval: GPS_UPDATES.timeInterval }); }
  });
  it('a trip with the screen off or another app in front keeps its GPS but drops the compass', () => {
    expect(gpsPlan(true, false)).toMatchObject({ watch: true, compass: false }); expect(gpsPlan(true, true)).toMatchObject({ watch: true, compass: true });
  });
  it('no trip, app in front: high accuracy, a fix every 10 m or 4 s (8 times slower than the trip rate)', () => {
    const p = gpsPlan(false, true); expect(p).toEqual({ watch: true, accuracy: 'high', distanceInterval: 10, timeInterval: 4000, compass: true });
    expect(IDLE_GPS.timeInterval / GPS_UPDATES.timeInterval).toBe(8); expect(IDLE_GPS.distanceInterval / GPS_UPDATES.distanceInterval).toBe(10);
  });
  it('no trip and the app out of sight: no GPS at all', () => expect(gpsPlan(false, false)).toEqual({ watch: false }));
  it('the trip rate is the one the owner chose (half the old 2 m and 1 s), not changed here', () => { expect(GPS_UPDATES).toEqual({ distanceInterval: GPS_OLD.distanceInterval / 2, timeInterval: GPS_OLD.timeInterval / 2 }); expect(GPS_UPDATES).toEqual({ distanceInterval: 1, timeInterval: 500 }); });
});

describe('the app asks the phone for exactly that plan', () => {
  const app = readFileSync(join(process.cwd(), 'App.tsx'), 'utf8');
  it('uses the plan for accuracy and rates, and starts over when the plan changes', () => {
    expect(app).toContain('gpsPlan(!!route || running, appActive)'); expect(app).toContain('plan.distanceInterval'); expect(app).toContain('plan.timeInterval'); expect(app).toContain('}, [planKey]);');
    expect(app).not.toContain('Accuracy.BestForNavigation, ...GPS_UPDATES');
  });
  it('does not ask for location again each time the plan restarts (the permission screen makes the app inactive: a loop)', () => {
    expect(app).toContain('Location.getForegroundPermissionsAsync()'); expect(app).toContain('!askedLocation.current'); expect(app.match(/requestForegroundPermissionsAsync/g)?.length).toBe(1);
  });
  it('follows whether the app is in front', () => expect(app).toContain("setAppActive(st === 'active')"));
  it('only listens to the compass when the plan says so', () => expect(app).toContain('if (!plan.compass) return;'));
});
