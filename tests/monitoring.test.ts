import { describe, it, expect, beforeEach } from 'vitest';
import { commuteMonitorService } from '../server/monitoring/monitor.js';
import { dbStore } from '../server/db/store.js';
import { mtaFeedClient } from '../server/transit/feedClient.js';
import { SavedCommute, ServiceAlert } from '../shared/types.js';

describe('Commute Monitoring & Actionable Alerts Integration', () => {
  const testUserId = 'user_default';
  let testCommute: SavedCommute;

  beforeEach(() => {
    mtaFeedClient.clearSyntheticDisruptions();

    testCommute = {
      id: 'test_commute_work',
      userId: testUserId,
      label: 'Work (Midtown)',
      origin: {
        id: 'orig_1',
        name: '116 St - Columbia University',
        stationId: '117',
        latitude: 40.807722,
        longitude: -73.964110,
      },
      destination: {
        id: 'dest_1',
        name: 'Grand Central - 42 St',
        stationId: '631',
        latitude: 40.751776,
        longitude: -73.976848,
      },
      schedule: {
        isRecurring: true,
        daysOfWeek: [1, 2, 3, 4, 5],
        targetArrivalTime: '09:00',
        safetyBufferMinutes: 15,
      },
      preferredModes: ['subway', 'walk'],
      notificationsEnabled: true,
      isActive: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    dbStore.saveCommute(testCommute);
  });

  it('evaluates commute and computes leave-by time and status', async () => {
    const evaluation = await commuteMonitorService.evaluateCommute(testCommute);

    expect(evaluation.commuteId).toBe(testCommute.id);
    expect(evaluation.recommendedLeaveTime).toBeDefined();
    expect(evaluation.estimatedArrivalTime).toBeDefined();
    expect(evaluation.status).toBeDefined();
    expect(evaluation.chosenRoute).toBeDefined();
  });

  it('triggers disruption alert with alternative comparison on synthetic delay', async () => {
    // Inject delay on 1 train
    const testAlert: ServiceAlert = {
      id: 'alert_track_inspection',
      source: 'MTA_GTFS_RT',
      affectedLines: ['1'],
      affectedStationIds: ['117'],
      headerText: '1 Trains delayed 20 minutes',
      descriptionText: 'Track inspection between 96 St and 116 St',
      cause: 'Track maintenance inspection',
      effect: 'SIGNIFICANT_DELAYS',
      activePeriod: { start: new Date().toISOString() },
      lastUpdated: new Date().toISOString(),
    };

    mtaFeedClient.injectDisruption(testAlert);
    const affected = await commuteMonitorService.handleAlertUpdate(testAlert);

    expect(affected.length).toBeGreaterThan(0);
    const evalResult = affected[0];
    expect(evalResult.status).toBe('DISRUPTED');

    // Verify in-app notification was generated with side-by-side comparison
    const notifications = dbStore.getNotifications(testUserId);
    const alertNotif = notifications.find(n => n.commuteId === testCommute.id);

    expect(alertNotif).toBeDefined();
    expect(alertNotif?.type).toBe('DISRUPTION_ALERT');
    expect(alertNotif?.currentRouteETA).toBeDefined();
    expect(alertNotif?.disruptionReason).toBe('Track maintenance inspection');
  });

  it('deduplicates alerts and avoids notification spam on identical state', async () => {
    const initialCount = dbStore.getNotifications(testUserId).length;

    // Evaluate once
    await commuteMonitorService.evaluateCommute(testCommute);
    const countAfterFirst = dbStore.getNotifications(testUserId).length;

    // Evaluate again immediately with identical state
    await commuteMonitorService.evaluateCommute(testCommute);
    const countAfterSecond = dbStore.getNotifications(testUserId).length;

    expect(countAfterSecond).toBe(countAfterFirst);
  });
});
