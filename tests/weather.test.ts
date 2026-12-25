import { describe, it, expect, afterAll } from 'vitest';
import express from 'express';
import { PassThrough } from 'stream';
import http from 'http';
import { apiRouter } from '../server/api/routes.js';
import { dbStore } from '../server/db/store.js';
import {
  evaluateRealWeatherHazards,
  matchAlertToCommutes,
  weatherService,
} from '../server/weather/weatherService.js';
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
    const headers: Record<string, string | string[]> = {};
    const res = new PassThrough() as unknown as http.ServerResponse & PassThrough;
    res.statusCode = 200;
    (res as any).setHeader = (name: string, val: string | string[]) => {
      headers[name.toLowerCase()] = val;
      return res;
    };
    (res as any).getHeader = (name: string) => headers[name.toLowerCase()];
    (res as any).getHeaders = () => headers;
    (res as any).removeHeader = (name: string) => {
      delete headers[name.toLowerCase()];
    };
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

describe('Weather & Commute Alert Feature', () => {
  const originalDemoMode = dbStore.getSettings('user_default').demoMode;

  afterAll(() => {
    weatherService.clearSimulatedWeather();
    dbStore.updateSettings('user_default', { demoMode: originalDemoMode });
  });

  it('produces zero alerts during calm weather so Home alert card stays hidden', () => {
    const calm = evaluateRealWeatherHazards({
      temperatureF: 38,
      windMph: 14,
      precipitationInches: 0,
      snowfallInches: 0,
      weatherCode: 3,
      hourlyMaxSnowInches: 0,
      hourlyMaxPrecipInches: 0,
      hourlyMaxWindMph: 16,
      nwsAlerts: [],
      fetchedAt: new Date().toISOString(),
    });
    expect(calm).toEqual([]);
  });

  it('detects live winter snow & NWS hazards and matches them against active saved commutes', () => {
    const hazards = evaluateRealWeatherHazards({
      temperatureF: 29,
      windMph: 19,
      precipitationInches: 0.2,
      snowfallInches: 0.4,
      weatherCode: 73,
      hourlyMaxSnowInches: 0.8,
      hourlyMaxPrecipInches: 0.3,
      hourlyMaxWindMph: 22,
      nwsAlerts: [
        {
          id: 'nws-1',
          event: 'Winter Weather Advisory',
          headline: 'Winter Weather Advisory issued for New York City',
          severity: 'Moderate',
        },
      ],
      fetchedAt: new Date().toISOString(),
    });

    expect(hazards.length).toBeGreaterThanOrEqual(1);
    expect(hazards[0].type).toBe('SNOW_ADVISORY');
    expect(hazards[0].isSimulated).toBe(false);
    expect(hazards[0].source).toBe('OFFICIAL_LIVE');

    const commutes: SavedCommute[] = [
      {
        id: 'c_active',
        userId: 'user_default',
        label: 'Home to Work',
        origin: { id: 'p1', name: 'Home', latitude: 40.74, longitude: -73.88 },
        destination: { id: 'p2', name: 'Work', latitude: 40.75, longitude: -73.97 },
        schedule: { isRecurring: true, daysOfWeek: [1, 2, 3, 4, 5], targetArrivalTime: '09:00', safetyBufferMinutes: 15 },
        preferredModes: ['subway', 'bus', 'walk'],
        notificationsEnabled: true,
        isActive: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        id: 'c_paused',
        userId: 'user_default',
        label: 'Paused Trip',
        origin: { id: 'p1', name: 'Home', latitude: 40.74, longitude: -73.88 },
        destination: { id: 'p2', name: 'Work', latitude: 40.75, longitude: -73.97 },
        schedule: { isRecurring: true, daysOfWeek: [1], targetArrivalTime: '10:00', safetyBufferMinutes: 10 },
        preferredModes: ['subway'],
        notificationsEnabled: false,
        isActive: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ];

    const matched = matchAlertToCommutes(hazards[0], commutes);
    expect(matched).toHaveLength(1);
    expect(matched[0].commuteLabel).toBe('Home to Work');
    expect(matched[0].recommendedExtraBufferMinutes).toBe(12);
    expect(matched[0].impactSummary).toMatch(/Home to Work/);
  });

  it('triggers Snow Advisory only in Demo Mode, labels it synthetic, and clears when Demo Mode is disabled', async () => {
    // 1. Ensure Demo Mode OFF rejects simulation and returns no risk
    await dispatchJson('PUT', '/api/settings', { demoMode: false });
    const blockedRes = await dispatchJson('POST', '/api/simulate/weather', { type: 'SNOW_ADVISORY' });
    expect(blockedRes.status).toBe(400);

    const cleanRes = await dispatchJson('GET', '/api/weather');
    expect(cleanRes.status).toBe(200);
    expect(cleanRes.body.hasRelevantRisk).toBe(false);
    expect(cleanRes.body.alerts).toEqual([]);

    // 2. Enable Demo Mode and simulate Snow Advisory
    await dispatchJson('PUT', '/api/settings', { demoMode: true });
    const simRes = await dispatchJson('POST', '/api/simulate/weather', { type: 'SNOW_ADVISORY' });
    expect(simRes.status).toBe(200);
    expect(simRes.body.weather.hasRelevantRisk).toBe(true);
    expect(simRes.body.weather.alerts[0].title).toBe('Snow Advisory');
    expect(simRes.body.weather.alerts[0].isSimulated).toBe(true);
    expect(simRes.body.weather.alerts[0].source).toBe('SYNTHETIC_DEMO');
    expect(simRes.body.weather.alerts[0].providerLabel).toMatch(/Demo Simulation|Not Real Weather/i);
    expect(simRes.body.weather.alerts[0].affectedCommutes.length).toBeGreaterThan(0);

    // 3. Confirm GET /api/weather serves simulated alert while Demo Mode is enabled
    const activeRes = await dispatchJson('GET', '/api/weather');
    expect(activeRes.status).toBe(200);
    expect(activeRes.body.hasRelevantRisk).toBe(true);
    expect(activeRes.body.alerts[0].isSimulated).toBe(true);

    // 4. Disable Demo Mode -> simulated weather alert immediately disappears
    await dispatchJson('PUT', '/api/settings', { demoMode: false });
    const afterDisable = await dispatchJson('GET', '/api/weather');
    expect(afterDisable.status).toBe(200);
    expect(afterDisable.body.demoModeEnabled).toBe(false);
    expect(afterDisable.body.hasRelevantRisk).toBe(false);
    expect(afterDisable.body.alerts).toEqual([]);
  });
});
