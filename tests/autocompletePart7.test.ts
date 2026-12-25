import { describe, it, expect, afterEach } from 'vitest';
import {
  buildSearchQueryVariants,
  searchAllPlacesDetailed,
} from '../server/transit/places.js';
import { dbStore } from '../server/db/store.js';

describe('Part 7 — Google Maps-Style NYC Address Autocomplete & Smart Ranking', () => {
  const originalVitest = process.env.VITEST;
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    process.env.VITEST = originalVitest;
    globalThis.fetch = originalFetch;
  });

  it('interprets partial numeric, hyphenated Queens, and abbreviated street queries cleanly', () => {
    const p40 = buildSearchQueryVariants('40');
    expect(p40.partialHouseToken).toBe('40');
    expect(p40.isZipQuery).toBe(false);

    const p4040 = buildSearchQueryVariants('40-40');
    expect(p4040.partialHouseToken).toBe('40-40');
    expect(p4040.normalizedHouseDigits).toBe('4040');

    const p404079 = buildSearchQueryVariants('40-40 79');
    expect(p404079.normalizedHouseDigits).toBe('4040');
    expect(p404079.streetTokens).toContain('79');

    const pUnhyphen = buildSearchQueryVariants('4040 79th');
    expect(pUnhyphen.normalizedHouseDigits).toBe('4040');
    expect(pUnhyphen.hyphenated).toBe('40-40 79th');
  });

  it('supports LaGuardia landmark/airport/college, Times Sq stations, bus stops, parks & businesses', async () => {
    const saved = dbStore.getSavedPlaces('user_default');

    const lga = await searchAllPlacesDetailed('LaGuardia', saved, 8);
    expect(lga.results.some((r) => r.name.includes('LaGuardia Airport'))).toBe(true);
    expect(lga.results.some((r) => r.name.includes('LaGuardia Community College'))).toBe(true);

    const ts = await searchAllPlacesDetailed('Times Sq', saved, 8);
    expect(ts.results.some((r) => r.type === 'station' && r.name.includes('Times Sq'))).toBe(true);
    expect(ts.results.some((r) => r.type === 'landmark' && r.name.includes('Times Square'))).toBe(true);

    const park = await searchAllPlacesDetailed('Central Park', saved, 8);
    expect(park.results.some((r) => r.borough === 'Manhattan' && r.name.includes('Central Park'))).toBe(true);

    const biz = await searchAllPlacesDetailed('Trader Joe', saved, 8);
    expect(biz.results.some((r) => r.name.includes('Trader Joe'))).toBe(true);
  });

  it('triggers GeoSearch & Photon at 2+ characters and ranks exact house numbers & focus proximity cleanly', async () => {
    process.env.VITEST = '';
    globalThis.fetch = (async (url: string | URL) => {
      const sUrl = String(url);
      if (sUrl.includes('geosearch.planninglabs.nyc')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                geometry: { coordinates: [-73.943026, 40.784585] },
                properties: {
                  id: 'geo_unrelated',
                  gid: 'nycpad:venue:geo_unrelated',
                  name: '406 EAST 99 STREET',
                  housenumber: '406',
                  street: 'EAST 99 STREET',
                  borough: 'Manhattan',
                  neighbourhood: 'Spanish Harlem',
                  postalcode: '10029',
                  confidence: 0.7,
                },
              },
              {
                geometry: { coordinates: [-73.88687, 40.746179] },
                properties: {
                  id: 'geo_4040_79',
                  gid: 'nycpad:venue:geo_4040_79',
                  name: '40-40 79 STREET',
                  housenumber: '40-40',
                  street: '79 STREET',
                  borough: 'Queens',
                  neighbourhood: 'Elmhurst',
                  postalcode: '11373',
                  confidence: 0.95,
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (sUrl.includes('photon.komoot.io')) {
        return new Response(JSON.stringify({ features: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('[]', { status: 200 });
    }) as any;

    const twoChar = await searchAllPlacesDetailed('40', [], 8);
    expect(twoChar.results.length).toBeGreaterThanOrEqual(2);

    const exact = await searchAllPlacesDetailed('40-40 79', [], 8, {
      focusLat: 40.7403,
      focusLon: -73.8855,
    });
    expect(exact.results[0].name).toContain('40-40');
    expect(exact.results[0].borough).toBe('Queens');
    expect(exact.results[0].neighborhood).toBe('Elmhurst');
    expect(exact.results[0].providerPlaceId).toBe('nycpad:venue:geo_4040_79');
  });

  it('never fabricates results for invalid non-existent addresses even outside VITEST', async () => {
    process.env.VITEST = '';
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ features: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as any;

    const invalid = await searchAllPlacesDetailed('999999 Nonexistent Fake Blvd', [], 8);
    expect(invalid.results).toEqual([]);
    expect(invalid.providerError).toBeUndefined();
  });
});
