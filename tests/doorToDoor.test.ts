import { describe, it, expect, beforeEach } from 'vitest';
import { transitRouter } from '../server/routing/router.js';
import { searchAllPlaces, findNearbyTransitOptions } from '../server/transit/places.js';
import { subwaySpatialIndex } from '../server/transit/stations.js';
import { busSpatialIndex } from '../server/transit/buses.js';
import { mtaFeedClient } from '../server/transit/feedClient.js';
import { dbStore } from '../server/db/store.js';

describe('Google Maps-Style Door-to-Door Scenarios (A–I Verification)', () => {
  beforeEach(() => {
    mtaFeedClient.clearSyntheticDisruptions();
  });

  it('Scenario A: Street address to street address (740 West End Ave -> 350 5th Ave)', async () => {
    const detailed = await transitRouter.planTripDetailed({
      originName: '740 West End Ave',
      destinationName: '350 5th Ave',
      targetArrivalTime: '09:30',
      safetyBufferMinutes: 10,
      mode: 'arrive_by',
      preferredModes: ['subway', 'bus', 'walk'],
    });

    expect(detailed.originResolved.latitude).toBeGreaterThan(40.78);
    expect(detailed.destinationResolved.latitude).toBeCloseTo(40.748, 1);
    expect(detailed.nearbyOriginStations.length).toBeGreaterThanOrEqual(2);
    expect(detailed.routes.length).toBeGreaterThan(0);

    const top = detailed.routes[0];
    expect(top.legs[0].type).toBe('WALK');
    expect(top.legs[top.legs.length - 1].type).toBe('WALK');
    expect(top.legs.some(l => l.type === 'SUBWAY')).toBe(true);
    expect(top.initialWalkMinutes).toBeGreaterThanOrEqual(1);
    expect(top.finalWalkMinutes).toBeGreaterThanOrEqual(1);

    // Exact non-overlapping arithmetic: Total = initialWalk + access + wait + ride + transfer + finalWalk
    const sum =
      (top.initialWalkMinutes || 0) +
      (top.stationAccessMinutes || 0) +
      (top.waitingMinutes || 0) +
      (top.transitMinutes || 0) +
      (top.transferMinutes || 0) +
      (top.finalWalkMinutes || 0);
    expect(top.totalDurationMinutes).toBe(sum);
  });

  it('Scenario B: Home location to specific subway station (Home -> Grand Central - 42 St)', async () => {
    const detailed = await transitRouter.planTripDetailed({
      originName: 'Home',
      destinationName: 'Grand Central - 42 St',
      destinationStationId: '631',
      targetArrivalTime: '09:00',
      safetyBufferMinutes: 15,
      mode: 'arrive_by',
    });

    expect(detailed.routes.length).toBeGreaterThan(0);
    const top = detailed.routes[0];
    expect(top.initialWalkMinutes).toBeGreaterThanOrEqual(1);
    expect(top.finalWalkMinutes).toBe(0); // Destination is already the station
    expect(top.exitStationId).toBe('631');
  });

  it('Scenario C: Choosing between two nearby subway stations changes boarding station and walk', async () => {
    // 2960 Broadway (Columbia) has nearby stations like 116 St-Columbia Univ (117), Cathedral Pkwy (118), 116 St B/C (A16)
    const nearby = await findNearbyTransitOptions(40.8077, -73.9641, {
      stationLimit: 4,
      skipNetworkWalk: true,
    });
    expect(nearby.stations.length).toBeGreaterThanOrEqual(2);

    const stFirst = nearby.stations[0];
    const stSecond = nearby.stations[1];
    expect(stFirst.id).not.toBe(stSecond.id);

    const trip1 = await transitRouter.planTripDetailed({
      originName: '2960 Broadway',
      originCoordinates: { latitude: 40.8077, longitude: -73.9641 },
      destinationName: 'Times Sq - 42 St',
      destinationStationId: '127',
      preferredOriginStationId: stFirst.id,
      mode: 'leave_now',
    });

    const trip2 = await transitRouter.planTripDetailed({
      originName: '2960 Broadway',
      originCoordinates: { latitude: 40.8077, longitude: -73.9641 },
      destinationName: 'Times Sq - 42 St',
      destinationStationId: '127',
      preferredOriginStationId: stSecond.id,
      mode: 'leave_now',
    });

    expect(trip1.routes[0].boardingStationId).toBe(stFirst.id);
    expect(trip2.routes[0].boardingStationId).toBe(stSecond.id);
  });

  it('Scenario D: Trip requiring a subway transfer (Williamsburg L -> Upper East Side 4/5/6)', async () => {
    const detailed = await transitRouter.planTripDetailed({
      originName: 'Bedford Av',
      originStationId: 'L10',
      destinationName: '86 St (Lexington)',
      destinationStationId: '626',
      mode: 'leave_now',
      preferredModes: ['subway', 'walk'],
    });

    expect(detailed.routes.length).toBeGreaterThan(0);
    const xferRoute = detailed.routes.find(r => r.transferCount >= 1);
    expect(xferRoute).toBeDefined();
    expect(xferRoute!.legs.some(l => l.type === 'TRANSFER')).toBe(true);
    expect(xferRoute!.transferMinutes).toBeGreaterThan(0);

    // Check stop geometry and intermediate stops populated for map rendering
    const subLeg = xferRoute!.legs.find(l => l.type === 'SUBWAY');
    expect(subLeg?.pathCoordinates?.length).toBeGreaterThanOrEqual(2);
    expect(subLeg?.stops?.length).toBeGreaterThanOrEqual(2);
  });

  it('Scenario E: Multimodal trip combining walking, bus, and subway (LGA Airport -> Times Sq)', async () => {
    const detailed = await transitRouter.planTripDetailed({
      originName: 'LaGuardia Airport (LGA)',
      originCoordinates: { latitude: 40.77382, longitude: -73.87282 },
      destinationName: 'Times Sq - 42 St',
      destinationStationId: '127',
      mode: 'leave_now',
      preferredModes: ['subway', 'bus', 'walk'],
    });

    expect(detailed.routes.length).toBeGreaterThan(0);
    const busPlusSubway = detailed.routes.find(
      r => r.legs.some(l => l.type === 'BUS') && r.legs.some(l => l.type === 'SUBWAY')
    );
    expect(busPlusSubway).toBeDefined();
    expect(busPlusSubway!.legs[0].type).toBe('WALK');
  });

  it('Scenario F: Disrupted route surfaces alternate unaffected station route cleanly', async () => {
    // Inject disruption on B and C trains; origin 215 W 116 St is near both 116 St (B/C) and 116 St (2/3 or 1)
    mtaFeedClient.injectDisruption({
      id: 'sim_bc_delay',
      source: 'MTA_GTFS_RT',
      affectedLines: ['B', 'C', 'A', 'D'],
      affectedStationIds: ['A16', 'A15'],
      headerText: 'A/B/C/D signal malfunction delays in Harlem',
      descriptionText: 'Severe delays at 116 St - 125 St',
      cause: 'Signal malfunction',
      effect: 'SIGNIFICANT_DELAYS',
      activePeriod: { start: new Date().toISOString() },
      lastUpdated: new Date().toISOString(),
    });

    const detailed = await transitRouter.planTripDetailed({
      originName: '215 W 116th St',
      originCoordinates: { latitude: 40.8037, longitude: -73.9535 },
      destinationName: 'Times Sq - 42 St',
      destinationStationId: '127',
      mode: 'arrive_by',
      targetArrivalTime: '09:30',
      preferredModes: ['subway', 'walk'],
    });

    expect(detailed.routes.length).toBeGreaterThan(0);
    const cleanAlt = detailed.routes.find(r => r.status === 'ON_TRACK');
    expect(cleanAlt).toBeDefined();
    // Clean option should avoid disrupted B/C/A/D lines (e.g. walk to 2/3 or 1)
    expect(cleanAlt!.legs.every(l => !['A', 'B', 'C', 'D'].includes(l.lineId || ''))).toBe(true);
  });

  it('Scenario G: Desired arrival time calculates leave-by including entire door-to-door trip + buffer', async () => {
    const detailed = await transitRouter.planTripDetailed({
      originName: 'Home',
      destinationName: 'Work',
      targetArrivalTime: '18:00',
      safetyBufferMinutes: 15,
      mode: 'arrive_by',
    });

    const top = detailed.routes[0];
    expect(top.minutesDifferenceFromDeadline).toBeLessThanOrEqual(0);
    // Expected arrival with 15 min buffer is ~15 min early (-15)
    expect(top.minutesDifferenceFromDeadline).toBe(-15);
    expect(top.departureTime).toMatch(/AM|PM/);
    expect(top.arrivalTime).toMatch(/AM|PM/);
  });

  it('Scenario H: Route with significant final walk (Times Sq -> Hudson River Pier 57)', async () => {
    const detailed = await transitRouter.planTripDetailed({
      originName: 'Grand Central - 42 St',
      originStationId: '631',
      destinationName: 'Pier 57 (15th St & West Side Hwy)',
      destinationCoordinates: { latitude: 40.7438, longitude: -74.0102 },
      mode: 'leave_now',
      preferredModes: ['subway', 'walk'],
    });

    expect(detailed.routes.length).toBeGreaterThan(0);
    const top = detailed.routes[0];
    const lastLeg = top.legs[top.legs.length - 1];
    expect(lastLeg.type).toBe('WALK');
    expect(lastLeg.distanceMeters).toBeGreaterThan(600);
    expect(top.finalWalkMinutes).toBeGreaterThanOrEqual(7);
  });

  it('Scenario I: Invalid or ambiguous input handled safely without fabricated routes', async () => {
    const saved = dbStore.getSavedPlaces('user_default');
    const invalidSearch = await searchAllPlaces('zzzzqqqq9999nonexistent', saved, 10);
    expect(invalidSearch.length).toBe(0);

    await expect(
      transitRouter.planTripDetailed({
        originName: 'zzzzqqqq9999nonexistent',
        destinationName: 'Times Sq - 42 St',
        mode: 'leave_now',
      })
    ).rejects.toThrow(/Could not locate/);

    const ambiguousSearch = await searchAllPlaces('116 St', saved, 10);
    expect(ambiguousSearch.length).toBeGreaterThanOrEqual(2);
  });

  it('Spatial index covers complete MTA network (496 stations, 13,161 bus stops)', () => {
    expect(subwaySpatialIndex.size()).toBeGreaterThanOrEqual(450);
    expect(busSpatialIndex.size()).toBeGreaterThanOrEqual(10000);
  });
});
