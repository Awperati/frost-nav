import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GNAF_CREDIT, GNAF_LICENCE_URL, OSM_CREDIT, OVERTURE_CREDIT, OVERTURE_LICENCE_URL } from '../src/mapStyle';
describe('data credits (Open G-NAF EULA: creator, licence, modified)', () => {
  it('names the creator, the licence and that it was modified', () => { expect(GNAF_CREDIT).toContain('Geoscape Australia'); expect(GNAF_CREDIT).toContain('Open G-NAF EULA'); expect(GNAF_CREDIT).toContain('modified'); });
  it('links to the official G-NAF page on data.gov.au', () => expect(GNAF_LICENCE_URL.startsWith('https://data.gov.au/')).toBe(true));
  it('keeps the OpenStreetMap credit', () => expect(OSM_CREDIT).toContain('OpenStreetMap'));
});
describe('business data credit (Overture Maps Places, CDLA-Permissive-2.0)', () => {
  const app = readFileSync(join(process.cwd(), 'App.tsx'), 'utf8').replace(/\r\n/g, '\n');
  it('names the creator and the licence', () => { expect(OVERTURE_CREDIT).toContain('Overture Maps Foundation'); expect(OVERTURE_CREDIT).toContain('CDLA-Permissive-2.0'); });
  it('links to the Overture attribution page', () => expect(OVERTURE_LICENCE_URL).toBe('https://docs.overturemaps.org/attribution/'));
  it('is on the map credit line, upright and sideways, and the menu links to the licence', () => {
    expect(app.match(/\{OSM_CREDIT\} · \{GNAF_CREDIT\} · \{OVERTURE_CREDIT\}/g)).toHaveLength(2);
    expect(app).toContain('Linking.openURL(OVERTURE_LICENCE_URL)'); expect(app).toContain('Business data licence');
  });
});
