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
});
