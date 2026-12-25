import { describe, it, expect, afterAll } from 'vitest';
import express from 'express';
import { PassThrough } from 'stream';
import http from 'http';
import { apiRouter } from '../server/api/routes.js';
import { dbStore } from '../server/db/store.js';
import {
  evaluateFeedFreshness,
  extractSubwayArrivalsFromFeed,
  mtaFeedClient,
} from '../server/transit/feedClient.js';
import {
  extractBusArrivalsFromFeed,
  extractBusVehiclesFromFeed,
  normalizeBusRouteId,
} from '../server/transit/busFeedClient.js';
import { evaluateRealWeatherHazards } from '../server/weather/weatherService.js';
import { commuteMonitorService, isWithinQuietHours } from '../server/monitoring/monitor.js';
import { SavedCommute } from '../shared/types.js';

const testApp = express();
testApp.use(express.json());
testApp.use('/api', apiRouter);

async function dispatchJson(
  method: 'GET' | 'POST' | 'PUT',
  urlPath: string,
  body?: unknown
): Promise<{ status: number; body: any }> {
  return await new Promise((resolve, reject) => {
    const req = Object.assign(new PassThrough(), {
      method,
      url: urlPath,
      headers: { 'content-type': 'application/json' },
      body: body ?? {},
      _body: true,
      socket: { remoteAddress: '127.0.0.1' },
      connection: { remoteAddress: '127.0.0.1' },
      httpVersion: '1.1',
      httpVersionMajor: 1,
      httpVersionMinor: 1,
    }) as unknown as http.IncomingMessage;

    const chunks: Buffer[] = [];
    const res = new PassThrough() as unknown as http.ServerResponse & PassThrough;
    res.statusCode = 200;
    (res as any).setHeader = () => res;
    (res as any).getHeader = () => undefined;
    (res as any).getHeaders = () => ({});
    (res as any).removeHeader = () => {};
    (res as any).writeHead = (code: number) => {
      res.statusCode = code;
      return res;
    };
    (res as any).write = (chunk: any) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      return true;
    };
    (res as any).end = (chunk?: any) => {
      if (chunk && typeof chunk !== 'function') {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const text = Buffer.concat(chunks).toString('utf-8');
      resolve({ status: res.statusCode, body: text ? JSON.parse(text) : {} });
      return res;
    };

    (testApp as any)(req, res, (err: any) => {
      if (err) reject(err);
    });
  });
}

describe('Real-Time Transit & Weather Reliability Upgrade', () => {
  const origDemo = dbStore.getSettings('user_default').demoMode;

  afterAll(() => {
    mtaFeedClient.clearSyntheticDisruptions();
    dbStore.updateSettings('user_default', { demoMode: origDemo });
  });

  it('validates GTFS-RT feed header freshness and skips canceled/skipped subway predictions', () => {
    const nowMs = 1_798_000_000_000;
    const nowSec = Math.floor(nowMs / 1000);

    const fresh = evaluateFeedFreshness(nowSec - 25, nowMs, 120_000);
    expect(fresh.isStale).toBe(false);
    expect(fresh.ageSeconds).toBe(25);

    const stale = evaluateFeedFreshness(nowSec - 300, nowMs, 120_000);
    expect(stale.isStale).toBe(true);
    expect(stale.ageSeconds).toBe(300);

    const mockFeed = {
      header: { timestamp: nowSec - 15 },
      entity: [
        {
          id: 'live-1',
          tripUpdate: {
            trip: { tripId: 't1', routeId: '1', scheduleRelationship: 0 },
            stopTimeUpdate: [
              { stopId: '117S', arrival: { time: nowSec + 240 }, scheduleRelationship: 0 },
              { stopId: '120S', arrival: { time: nowSec + 420 }, scheduleRelationship: 1 }, // SKIPPED
            ],
          },
        },
        {
          id: 'canceled-1',
          tripUpdate: {
            trip: { tripId: 't2', routeId: '1', scheduleRelationship: 3 }, // CANCELED
            stopTimeUpdate: [{ stopId: '117S', arrival: { time: nowSec + 120 }, scheduleRelationship: 0 }],
          },
        },
      ],
    };

    const liveArrivals = extractSubwayArrivalsFromFeed(
      mockFeed,
      '117',
      { northLabel: 'Van Cortlandt', southLabel: 'South Ferry' },
      { nowMs, feedTimestampIso: fresh.feedTimestampIso, isStale: false }
    );
    expect(liveArrivals).toHaveLength(1);
    expect(liveArrivals[0].minutesAway).toBe(4);
    expect(liveArrivals[0].statusLabel).toBe('Live MTA');
    expect(liveArrivals[0].source).toBe('OFFICIAL_LIVE');

    // Stale feed predictions must never be marked Live MTA
    const delayedArrivals = extractSubwayArrivalsFromFeed(
      mockFeed,
      '117',
      { northLabel: 'Van Cortlandt', southLabel: 'South Ferry' },
      { nowMs, feedTimestampIso: stale.feedTimestampIso, isStale: true }
    );
    expect(delayedArrivals).toHaveLength(1);
    expect(delayedArrivals[0].statusLabel).toBe('Data Delayed');
    expect(delayedArrivals[0].source).toBe('STALE_UNAVAILABLE');
  });

  it('decodes MTA Bus GTFS-RT trip updates, normalizes SBS route IDs, and validates vehicle passenger status', () => {
    expect(normalizeBusRouteId('M60+')).toBe('M60-SBS');
    expect(normalizeBusRouteId('m15-sbs')).toBe('M15-SBS');

    const nowMs = 1_798_000_000_000;
    const nowSec = Math.floor(nowMs / 1000);

    const busTripFeed = {
      header: { timestamp: nowSec - 10 },
      entity: [
        {
          id: 'b1',
          tripUpdate: {
            trip: { tripId: 'bus-t1', routeId: 'M60+', directionId: 0, scheduleRelationship: 0 },
            vehicle: { id: 'MTA NYCT_5912' },
            stopTimeUpdate: [{ stopId: 'MTA_403921', arrival: { time: nowSec + 480 }, scheduleRelationship: 0 }],
          },
        },
        {
          id: 'b-canceled',
          tripUpdate: {
            trip: { tripId: 'bus-t2', routeId: 'M60+', directionId: 0, scheduleRelationship: 3 },
            stopTimeUpdate: [{ stopId: '403921', arrival: { time: nowSec + 180 }, scheduleRelationship: 0 }],
          },
        },
      ],
    };

    const busArrivals = extractBusArrivalsFromFeed(busTripFeed, {
      stopId: '403921',
      lineId: 'M60-SBS',
      directionId: 0,
      nowMs,
      feedTimestampIso: new Date(nowMs - 10_000).toISOString(),
      isStale: false,
    });
    expect(busArrivals).toHaveLength(1);
    expect(busArrivals[0].lineId).toBe('M60-SBS');
    expect(busArrivals[0].minutesAway).toBe(8);
    expect(busArrivals[0].vehicleId).toBe('MTA NYCT_5912');
    expect(busArrivals[0].acceptingPassengers).toBe(true);
    expect(busArrivals[0].statusLabel).toBe('Live MTA');

    // Vehicle existence alone without active tripId/stopId must NOT claim acceptingPassengers
    const vehFeed = {
      header: { timestamp: nowSec - 10 },
      entity: [
        {
          id: 'v-out-of-service',
          vehicle: {
            vehicle: { id: 'MTA_9001' },
            trip: { routeId: 'M60+' }, // missing tripId & stopId
            position: { latitude: 40.807, longitude: -73.964 },
            timestamp: nowSec - 10,
          },
        },
        {
          id: 'v-active',
          vehicle: {
            vehicle: { id: 'MTA_9002' },
            trip: { tripId: 'bus-t1', routeId: 'M60+', directionId: 0, scheduleRelationship: 0 },
            stopId: '403921',
            currentStatus: 2,
            position: { latitude: 40.805, longitude: -73.965, bearing: 90 },
            timestamp: nowSec - 10,
          },
        },
      ],
    };

    const vehicles = extractBusVehiclesFromFeed(vehFeed, { lineId: 'M60-SBS', nowMs });
    expect(vehicles).toHaveLength(2);
    expect(vehicles.find((v) => v.vehicleId === 'MTA_9001')?.acceptingPassengers).toBe(false);
    expect(vehicles.find((v) => v.vehicleId === 'MTA_9002')?.acceptingPassengers).toBe(true);
  });

  it('detects all severe weather categories and evaluates quiet hours cleanly', () => {
    const floodAndWind = evaluateRealWeatherHazards({
      temperatureF: 68,
      windMph: 36,
      precipitationInches: 0.4,
      snowfallInches: 0,
      weatherCode: 95,
      hourlyMaxSnowInches: 0,
      hourlyMaxPrecipInches: 0.5,
      hourlyMaxWindMph: 40,
      nwsAlerts: [
        {
          id: 'flood-1',
          event: 'Flood Watch',
          headline: 'Urban flooding possible across NYC streets.',
          severity: 'Severe',
        },
      ],
      fetchedAt: new Date().toISOString(),
    });
    expect(floodAndWind.some((a) => a.type === 'FLOODING')).toBe(true);
    expect(floodAndWind.some((a) => a.type === 'THUNDERSTORM')).toBe(true);
    expect(floodAndWind.some((a) => a.type === 'HIGH_WIND')).toBe(true);

    // 23:30 EST should fall inside 22:00 -> 06:30 quiet hours
    const nightEst = new Date('2026-12-25T04:30:00Z'); // 23:30 EST
    const noonEst = new Date('2026-12-25T17:00:00Z');  // 12:00 EST
    expect(isWithinQuietHours(nightEst, '22:00', '06:30')).toBe(true);
    expect(isWithinQuietHours(noonEst, '22:00', '06:30')).toBe(false);
  });

  it('builds mode-scoped Live Commute Status Summary without conflating weather and transit status', async () => {
    const subwayOnlyCommute: SavedCommute = {
      id: 'commute_subway_only_summary',
      userId: 'user_default',
      label: 'Subway Only Test',
      origin: { id: 'o1', name: '116 St - Columbia University', stationId: '117', latitude: 40.807722, longitude: -73.96411 },
      destination: { id: 'd1', name: 'Times Sq - 42 St', stationId: '127', latitude: 40.75529, longitude: -73.987495 },
      schedule: { isRecurring: true, daysOfWeek: [1, 2, 3, 4, 5], targetArrivalTime: '09:00', safetyBufferMinutes: 10 },
      preferredModes: ['subway', 'walk'],
      notificationsEnabled: false,
      isActive: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const evaluation = await commuteMonitorService.evaluateCommute(subwayOnlyCommute);
    expect(evaluation.liveSummary).toBeDefined();
    expect(evaluation.liveSummary?.usesSubway).toBe(true);
    expect(evaluation.liveSummary?.usesBus).toBe(false);
    expect(evaluation.liveSummary?.nextBus).toBeUndefined();
    expect(evaluation.liveSummary?.nextSubway?.lineId).toBeDefined();
    expect(evaluation.liveSummary?.transitStatusLabel).toBe('On Track');
    expect(evaluation.liveSummary?.lastUpdated).toBeTruthy();
  });

  it('rejects disruption simulation when Demo Mode is disabled and prevents leakage', async () => {
    await dispatchJson('PUT', '/api/settings', { demoMode: false });
    const simBlocked = await dispatchJson('POST', '/api/simulate/disruption', { lineId: '1' });
    expect(simBlocked.status).toBe(400);

    const sysStatus = await dispatchJson('GET', '/api/system/status');
    expect(sysStatus.status).toBe(200);
    expect(sysStatus.body.demoModeEnabled).toBe(false);
  });
});
