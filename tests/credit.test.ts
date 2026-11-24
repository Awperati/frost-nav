import { describe, it, expect } from 'vitest';
import { GNAF_CREDIT, GNAF_LICENCE_URL, OSM_CREDIT } from '../src/mapStyle';
describe('data credits (Open G-NAF EULA: creator, licence, modified)', () => {
  it('names the creator, the licence and that it was modified', () => { expect(GNAF_CREDIT).toContain('Geoscape Australia'); expect(GNAF_CREDIT).toContain('Open G-NAF EULA'); expect(GNAF_CREDIT).toContain('modified'); });
  it('links to the official G-NAF page on data.gov.au', () => expect(GNAF_LICENCE_URL.startsWith('https://data.gov.au/')).toBe(true));
  it('keeps the OpenStreetMap credit', () => expect(OSM_CREDIT).toContain('OpenStreetMap'));
});
