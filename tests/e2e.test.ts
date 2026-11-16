import { describe, it, expect, beforeEach } from 'vitest';
import { dbStore } from '../server/db/store.js';
import { transitRouter } from '../server/routing/router.js';
import { commuteMonitorService } from '../server/monitoring/monitor.js';
import { mtaFeedClient } from '../server/transit/feedClient.js';
import { stationTrie } from '../server/transit/autocomplete.js';
import { SavedCommute } from '../shared/types.js';

describe('End-to-End User Journeys Verification (Section 10 Criteria)', () => {
  const userId = 'user_default';

  beforeEach(() => {
    mtaFeedClient.clearSyntheticDisruptions();
  });

  it('Journey 1: Check a commute in seconds (Hero card with leave-by and ETA)', async () => {
    // Check clean route: Atlantic Av - Barclays Ctr to Times Sq - 42 St
    const cleanCommute = dbStore.getCommuteById('commute_brooklyn_2', userId) || dbStore.getCommutes(userId)[0];
    expect(cleanCommute).toBeDefined();

    const evaluation = await commuteMonitorService.evaluateCommute(cleanCommute);
    expect(evaluation.recommendedLeaveTime).toMatch(/^\d{1,2}:\d{2}\s(AM|PM)$/);
    expect(evaluation.estimatedArrivalTime).toMatch(/^\d{1,2}:\d{2}\s(AM|PM)$/);
    expect(evaluation.status).toBe('ON_TRACK');
    expect(evaluation.deadlineDeltaMinutes).toBeLessThanOrEqual(0); // Arrives before deadline!
  });

  it('Journey 2: Plan a new trip between any NYC stations with Arrive-by deadline', async () => {
    // Search origin and destination via Trie
    const originResults = stationTrie.search('Times Sq', 3);
    const destResults = stationTrie.search('Grand Central', 3);
    expect(originResults.length).toBeGreaterThan(0);
    expect(destResults.length).toBeGreaterThan(0);

    const routes = await transitRouter.planTrip({
      originStationId: originResults[0].id,
      originName: originResults[0].name,
      destinationStationId: destResults[0].id,
      destinationName: destResults[0].name,
      targetArrivalTime: '18:00',
      safetyBufferMinutes: 10,
      mode: 'arrive_by',
    });

    expect(routes.length).toBeGreaterThanOrEqual(1);
    const best = routes[0];
    expect(best.isRecommended).toBe(true);
    expect(best.totalDurationMinutes).toBeGreaterThan(0);
    expect(best.walkingMinutes).toBeGreaterThan(0);
    expect(best.recommendationReason).toContain('Recommended');
  });

  it('Journey 3: Save, edit, pause, and delete a recurring commute', async () => {
    // Create new commute
    const newCommute: SavedCommute = {
      id: `commute_test_${Date.now()}`,
      userId,
      label: 'Columbia Law Clinic',
      origin: {
        id: 'orig_columbia',
        name: '116 St - Columbia University',
        stationId: '117',
        latitude: 40.807722,
        longitude: -73.964110,
      },
      destination: {
        id: 'dest_fulton',
        name: 'Fulton St',
        stationId: '228',
        latitude: 40.710058,
        longitude: -74.008453,
      },
      schedule: {
        isRecurring: true,
        daysOfWeek: [1, 3, 5], // Mon, Wed, Fri
        targetArrivalTime: '10:00',
        safetyBufferMinutes: 15,
      },
      preferredModes: ['subway', 'walk'],
      notificationsEnabled: true,
      isActive: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    dbStore.saveCommute(newCommute);
    expect(dbStore.getCommuteById(newCommute.id, userId)).toBeDefined();

    // Pause commute
    newCommute.isActive = false;
    dbStore.saveCommute(newCommute);
    expect(dbStore.getCommuteById(newCommute.id, userId)?.isActive).toBe(false);

    // Resume commute
    newCommute.isActive = true;
    dbStore.saveCommute(newCommute);
    expect(dbStore.getCommuteById(newCommute.id, userId)?.isActive).toBe(true);

    // Delete commute
    const deleted = dbStore.deleteCommute(newCommute.id, userId);
    expect(deleted).toBe(true);
    expect(dbStore.getCommuteById(newCommute.id, userId)).toBeUndefined();
  });

  it('Journey 4: Save a one-time commute for an appointment or flight', async () => {
    const flightCommute: SavedCommute = {
      id: 'commute_jfk_flight',
      userId,
      label: 'Flight from JFK Terminal 4',
      origin: {
        id: 'orig_times_sq',
        name: 'Times Sq - 42 St',
        stationId: '127',
        latitude: 40.75529,
        longitude: -73.987495,
      },
      destination: {
        id: 'dest_jfk',
        name: 'Howard Beach - JFK Airport',
        stationId: 'A65',
        latitude: 40.660476,
        longitude: -73.830301,
      },
      schedule: {
        isRecurring: false,
        oneTimeDate: '2026-11-20',
        targetArrivalTime: '16:00',
        safetyBufferMinutes: 30, // Extra flight buffer
      },
      preferredModes: ['subway', 'walk'],
      notificationsEnabled: true,
      isActive: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    dbStore.saveCommute(flightCommute);
    const evaluation = await commuteMonitorService.evaluateCommute(flightCommute);
    expect(evaluation.targetArrivalTime).toBe('16:00');
    expect(evaluation.recommendedLeaveTime).toBeDefined();

    // Clean up
    dbStore.deleteCommute(flightCommute.id, userId);
  });

  it('Journey 5 & 6: Actionable alerts and side-by-side alternative comparison', async () => {
    // Inject realistic transit delay on 1 train
    mtaFeedClient.injectDisruption({
      id: 'sim_major_delay_1',
      source: 'MTA_GTFS_RT',
      affectedLines: ['1'],
      affectedStationIds: ['117', '127'],
      headerText: '1 Train experiencing 18-minute signal delays at 96 St',
      descriptionText: 'Track and signal maintenance in progress.',
      cause: 'Signal malfunction',
      effect: 'SIGNIFICANT_DELAYS',
      activePeriod: { start: new Date().toISOString() },
      lastUpdated: new Date().toISOString(),
    });

    // Evaluate commute that uses 1 train
    const commute = dbStore.getCommutes(userId)[0];
    const evalResult = await commuteMonitorService.evaluateCommute(commute);

    expect(evalResult.status).toBe('DISRUPTED');
    expect(evalResult.alternativeRoute).toBeDefined();

    // Verify side-by-side comparison numbers:
    const regularRoute = evalResult.chosenRoute;
    const alternativeRoute = evalResult.alternativeRoute!;

    expect(regularRoute.arrivalTime).toBeDefined();
    expect(alternativeRoute.arrivalTime).toBeDefined();

    // Verify notification was logged with actionable comparison
    const notifs = dbStore.getNotifications(userId);
    const alertNotif = notifs.find(n => n.commuteId === commute.id);
    expect(alertNotif).toBeDefined();
    expect(alertNotif?.currentRouteETA).toBe(evalResult.estimatedArrivalTime);
    expect(alertNotif?.alternativeRouteETA).toBe(alternativeRoute.arrivalTime);
  });
});
