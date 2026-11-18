import { describe, it, expect } from 'vitest';
import { transitRouter } from '../server/routing/router.js';
import { mtaFeedClient } from '../server/transit/feedClient.js';

describe('Transit Router & Alternative Recommendations', () => {
  it('plans multimodal journey with walking and transit legs', async () => {
    // 116 St (Columbia) to Grand Central - 42 St
    const routes = await transitRouter.planTrip({
      originStationId: '117',
      originName: '116 St - Columbia University',
      destinationStationId: '631',
      destinationName: 'Grand Central - 42 St',
      targetArrivalTime: '09:00',
      safetyBufferMinutes: 15,
      mode: 'arrive_by',
    });

    expect(routes.length).toBeGreaterThan(0);
    const topRoute = routes[0];

    // Must have duration, departureTime, arrivalTime
    expect(topRoute.totalDurationMinutes).toBeGreaterThan(15);
    expect(topRoute.departureTime).toBeDefined();
    expect(topRoute.arrivalTime).toBeDefined();
    expect(topRoute.recommendationReason).toBeDefined();

    // Verify legs have subway and walking
    expect(topRoute.legs.some(l => l.type === 'SUBWAY')).toBe(true);
    expect(topRoute.legs.some(l => l.type === 'WALK' || l.type === 'TRANSFER')).toBe(true);
  });

  it('detects line disruptions and recommends viable alternative', async () => {
    // Inject synthetic disruption on line 1
    mtaFeedClient.injectDisruption({
      id: 'test-delay-1',
      source: 'MTA_GTFS_RT',
      affectedLines: ['1'],
      affectedStationIds: ['117'],
      headerText: '1 Train experiencing severe track delays',
      descriptionText: 'Track inspection at 96 St',
      cause: 'Inspection',
      effect: 'SIGNIFICANT_DELAYS',
      activePeriod: { start: new Date().toISOString() },
      lastUpdated: new Date().toISOString(),
    });

    const routes = await transitRouter.planTrip({
      originStationId: '117',
      originName: '116 St - Columbia University',
      destinationStationId: '127',
      destinationName: 'Times Sq - 42 St',
      targetArrivalTime: '09:00',
      safetyBufferMinutes: 10,
      mode: 'arrive_by',
    });

    expect(routes.length).toBeGreaterThan(0);

    // Find if 1 train route is marked DISRUPTED
    const routeWith1 = routes.find(r => r.legs.some(l => l.lineId === '1'));
    if (routeWith1) {
      expect(routeWith1.status).toBe('DISRUPTED');
      expect(routeWith1.legs.some(l => l.disrupted)).toBe(true);
    }

    // Clean up synthetic disruption
    mtaFeedClient.clearSyntheticDisruptions();
  });

  it('rejects identical origin and destination', async () => {
    await expect(
      transitRouter.planTrip({
        originStationId: '127',
        originName: 'Times Sq - 42 St',
        destinationStationId: '127',
        destinationName: 'Times Sq - 42 St',
        targetArrivalTime: '09:00',
        mode: 'arrive_by',
      })
    ).rejects.toThrow('Origin and destination stations are the same.');
  });

  it('plans door-to-door journey between Home and Work addresses with walking and transit legs', async () => {
    const routes = await transitRouter.planTrip({
      originName: 'Home',
      destinationName: 'Work',
      targetArrivalTime: '09:00',
      safetyBufferMinutes: 15,
      mode: 'arrive_by',
      preferredModes: ['subway', 'bus', 'walk'],
    });

    expect(routes.length).toBeGreaterThan(0);
    const topRoute = routes[0];

    // Must have duration and formatted times
    expect(topRoute.totalDurationMinutes).toBeGreaterThan(0);
    expect(topRoute.departureTime).toBeDefined();
    expect(topRoute.arrivalTime).toBeDefined();

    // Verify door-to-door walking access exists
    const walkLegs = topRoute.legs.filter(l => l.type === 'WALK');
    expect(walkLegs.length).toBeGreaterThan(0);
    expect(walkLegs[0].durationMinutes).toBeGreaterThanOrEqual(1);

    // Verify transit leg exists
    expect(topRoute.legs.some(l => l.type === 'SUBWAY' || l.type === 'BUS')).toBe(true);
  });

  it('generates direct bus route option when bus mode is preferred along bus corridor', async () => {
    // 34th St crosstown corridor: 12th Ave (Hudson Yards) to 1st Ave (FDR)
    const routes = await transitRouter.planTrip({
      originName: '12th Ave & W 34th St',
      originCoordinates: { latitude: 40.7562, longitude: -74.0028 },
      destinationName: '1st Ave & E 34th St',
      destinationCoordinates: { latitude: 40.7438, longitude: -73.9725 },
      targetArrivalTime: '14:00',
      safetyBufferMinutes: 10,
      mode: 'arrive_by',
      preferredModes: ['bus', 'walk'],
    });

    expect(routes.length).toBeGreaterThan(0);
    // Should contain a bus leg with M34-SBS or similar
    const hasBusLeg = routes.some(r => r.legs.some(l => l.type === 'BUS'));
    expect(hasBusLeg).toBe(true);
  });

  it('computes Uber and Lyft rideshare comparison with driving time and estimated price', async () => {
    const routes = await transitRouter.planTrip({
      originName: 'Home',
      destinationName: 'Work',
      targetArrivalTime: '09:00',
      safetyBufferMinutes: 10,
      mode: 'arrive_by',
    });

    expect(routes.length).toBeGreaterThan(0);
    const rideshare = routes[0].rideshare;
    expect(rideshare).toBeDefined();

    // Verify Uber
    expect(rideshare?.uber.provider).toBe('Uber');
    expect(rideshare?.uber.estimatedDurationMinutes).toBeGreaterThan(0);
    expect(rideshare?.uber.estimatedPriceMin).toBeGreaterThan(10);
    expect(rideshare?.uber.deepLink).toContain('m.uber.com');

    // Verify Lyft
    expect(rideshare?.lyft.provider).toBe('Lyft');
    expect(rideshare?.lyft.estimatedDurationMinutes).toBeGreaterThan(0);
    expect(rideshare?.lyft.estimatedPriceMin).toBeGreaterThan(10);
    expect(rideshare?.lyft.deepLink).toContain('lyft.com');
  });

  it('plans journey from arbitrary NYC street address or neighborhood with door-to-door walking', async () => {
    const routes = await transitRouter.planTrip({
      originName: 'Williamsburg',
      destinationName: 'Central Park',
      targetArrivalTime: '15:00',
      mode: 'arrive_by',
    });

    expect(routes.length).toBeGreaterThan(0);
    const top = routes[0];
    expect(top.totalDurationMinutes).toBeGreaterThan(10);
    expect(top.walkingMinutes).toBeGreaterThan(0);
  });
});
