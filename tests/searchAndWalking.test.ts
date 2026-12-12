import { describe, it, expect, afterEach } from 'vitest';
import {
  buildSearchQueryVariants,
  searchAllPlacesDetailed,
} from '../server/transit/places.js';
import {
  calculateStreetGridFallback,
  getPedestrianWalkRoute,
} from '../server/routing/pedestrian.js';
import { transitRouter } from '../server/routing/router.js';
import { dbStore } from '../server/db/store.js';

describe('Enhanced NYC Location Search & Pedestrian Turn-by-Turn Directions', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('normalizes Queens unhyphenated house numbers and street abbreviations', () => {
    const q1 = buildSearchQueryVariants('9603 Liberty ave');
    expect(q1.normalizedHouseDigits).toBe('9603');
    expect(q1.hyphenated).toBe('96-03 Liberty ave');
    expect(q1.hyphenatedExpanded).toBe('96-03 Liberty Avenue');
    expect(q1.variants).toContain('9603 Liberty ave');
    expect(q1.variants).toContain('96-03 Liberty Avenue');

    const q2 = buildSearchQueryVariants('96-03 Liberty Avenue, Queens');
    expect(q2.normalizedHouseDigits).toBe('9603');
    expect(q2.variants).toContain('96-03 Liberty Avenue, Queens');
  });

  it('finds NYC landmarks, subway stations, and bus stops with address and borough', async () => {
    const saved = dbStore.getSavedPlaces('user_default');

    const landmarkRes = await searchAllPlacesDetailed('Empire State', saved, 8);
    expect(landmarkRes.results.some((r) => r.name.includes('Empire State') && r.borough === 'Manhattan')).toBe(true);

    const stationRes = await searchAllPlacesDetailed('Times Sq', saved, 8);
    expect(stationRes.results.some((r) => r.type === 'station' && r.name.includes('Times Sq'))).toBe(true);

    const busRes = await searchAllPlacesDetailed('Q53', saved, 8);
    expect(busRes.results.some((r) => r.type === 'bus_stop' && r.borough)).toBe(true);
  });

  it('never fabricates turn-by-turn walking directions when live pedestrian provider is unavailable', () => {
    const fallback = calculateStreetGridFallback(40.74037, -73.88555, 40.7445, -73.8812);
    expect(fallback.walkSource).toBe('APPROXIMATE_GRID');
    expect(fallback.instructions).toEqual([]);
    expect(fallback.walkUnavailableReason).toMatch(/unavailable/i);
    expect(fallback.pathCoordinates).toHaveLength(2);
  });

  it('extracts per-step geometry, street names, and instructions from OSRM pedestrian responses', async () => {
    globalThis.fetch = (async (url: string | URL) => {
      const sUrl = String(url);
      if (sUrl.includes('valhalla')) {
        return new Response('unavailable', { status: 503 });
      }
      if (sUrl.includes('project-osrm.org')) {
        return new Response(
          JSON.stringify({
            routes: [
              {
                distance: 320,
                duration: 240,
                geometry: {
                  coordinates: [
                    [-73.8855, 40.7404],
                    [-73.8842, 40.7418],
                    [-73.8828, 40.7431],
                  ],
                },
                legs: [
                  {
                    steps: [
                      {
                        distance: 150,
                        duration: 112,
                        name: 'Broadway',
                        maneuver: { type: 'depart', modifier: 'north' },
                        geometry: {
                          coordinates: [
                            [-73.8855, 40.7404],
                            [-73.8842, 40.7418],
                          ],
                        },
                      },
                      {
                        distance: 170,
                        duration: 128,
                        name: '78th Street',
                        maneuver: { type: 'turn', modifier: 'right' },
                        geometry: {
                          coordinates: [
                            [-73.8842, 40.7418],
                            [-73.8828, 40.7431],
                          ],
                        },
                      },
                    ],
                  },
                ],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    }) as any;

    const walk = await getPedestrianWalkRoute(40.74041, -73.88551, 40.74311, -73.88281, {
      skipNetwork: false,
      timeoutMs: 1500,
    });

    expect(walk.walkSource).toBe('OSRM_FOOT_LIVE');
    expect(walk.distanceMeters).toBe(320);
    expect(walk.instructions).toHaveLength(2);
    expect(walk.instructions[0].instruction).toBe('Head north on Broadway');
    expect(walk.instructions[0].streetName).toBe('Broadway');
    expect(walk.instructions[0].pathCoordinates).toHaveLength(2);
    expect(walk.instructions[1].instruction).toBe('Turn right onto 78th Street');
    expect(walk.instructions[1].streetName).toBe('78th Street');
    expect(walk.instructions[1].pathCoordinates).toHaveLength(2);
  });

  it('populates initialWalkDistanceMeters and honest transfer metadata on multimodal routes', async () => {
    const detailed = await transitRouter.planTripDetailed({
      originName: 'LaGuardia Airport (LGA)',
      originCoordinates: { latitude: 40.77382, longitude: -73.87282 },
      destinationName: 'Times Sq - 42 St',
      destinationStationId: '127',
      mode: 'leave_now',
      preferredModes: ['subway', 'bus', 'walk'],
    });

    expect(detailed.routes.length).toBeGreaterThan(0);
    for (const route of detailed.routes) {
      expect(route.initialWalkDistanceMeters).toBeGreaterThan(0);
      const firstWalk = route.legs.find((l) => l.type === 'WALK');
      expect(firstWalk).toBeDefined();
      expect(firstWalk?.distanceMeters).toBeGreaterThan(0);
    }

    const multi = detailed.routes.find(
      (r) => r.legs.some((l) => l.type === 'BUS') && r.legs.some((l) => l.type === 'SUBWAY')
    );
    expect(multi).toBeDefined();
    const xfer = multi!.legs.find((l) => l.type === 'TRANSFER');
    expect(xfer).toBeDefined();
    expect(xfer!.isOutdoorTransfer).toBe(true);
  });
});
