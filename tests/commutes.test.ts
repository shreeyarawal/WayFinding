import { describe, it, expect, afterAll, vi } from 'vitest';
import express from 'express';
import { PassThrough } from 'stream';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { apiRouter } from '../server/api/routes.js';
import { dbStore } from '../server/db/store.js';
import { commuteMonitorService } from '../server/monitoring/monitor.js';
import { transitRouter } from '../server/routing/router.js';
import { SavedCommute, SavedPlace } from '../shared/types.js';
import { api } from '../src/lib/api.js';

const testApp = express();
testApp.use(express.json());
testApp.use('/api', apiRouter);

async function dispatchJson(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  urlPath: string,
  body?: unknown
): Promise<{ status: number; body: any }> {
  return await new Promise((resolve, reject) => {
    const reqStream = new PassThrough();

    const req = Object.assign(reqStream, {
      method,
      url: urlPath,
      headers: {
        'content-type': 'application/json',
      },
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
      let parsed: any = text;
      try {
        parsed = text ? JSON.parse(text) : {};
      } catch {
        // leave text as-is
      }
      resolve({ status: res.statusCode, body: parsed });
      return res;
    };

    (testApp as any)(req, res, (err: any) => {
      if (err) reject(err);
    });
  });
}

describe('Way Finding Commutes API, Error Handling & Brand Logo Verification', () => {
  const createdCommuteIds: string[] = [];
  const createdPlaceIds: string[] = [];

  afterAll(() => {
    for (const id of createdCommuteIds) {
      dbStore.deleteCommute(id, 'user_default');
    }
    for (const id of createdPlaceIds) {
      dbStore.deletePlace(id, 'user_default');
    }
  });

  it('saves, evaluates, and persists Home -> College Mon-Fri 09:00 commute with 15m buffer', async () => {
    const places = dbStore.getSavedPlaces('user_default');
    const home = places.find((p) => p.name.toLowerCase() === 'home') || places[0];
    let college = places.find((p) => p.name.toLowerCase() === 'college');

    if (!college) {
      const tempCollege: SavedPlace = {
        id: `place_test_college_${Date.now()}`,
        name: 'College',
        address: '450 W 33rd St, New York, NY 10001',
        type: 'school',
        latitude: 40.751412,
        longitude: -73.9923728,
        stationId: 'A28',
      };
      college = dbStore.savePlace(tempCollege);
      createdPlaceIds.push(college.id);
    }

    const res = await dispatchJson('POST', '/api/commutes', {
      label: 'Home to College',
      originPlaceId: home.id,
      destinationPlaceId: college.id,
      origin: { ...home },
      destination: { ...college },
      schedule: {
        isRecurring: true,
        daysOfWeek: [1, 2, 3, 4, 5],
        targetArrivalTime: '09:00',
        safetyBufferMinutes: 15,
      },
      preferredModes: ['subway', 'bus', 'walk'],
      notificationsEnabled: true,
    });

    expect(res.status).toBe(201);
    const data = res.body;
    expect(data.commute).toBeDefined();
    createdCommuteIds.push(data.commute.id);

    expect(data.commute.label).toBe('Home to College');
    expect(data.commute.origin.id).toBe(home.id);
    expect(data.commute.origin.latitude).toBeCloseTo(home.latitude, 4);
    expect(data.commute.destination.id).toBe(college.id);
    expect(data.commute.destination.latitude).toBeCloseTo(college.latitude, 4);
    expect(data.commute.schedule.daysOfWeek).toEqual([1, 2, 3, 4, 5]);
    expect(data.commute.schedule.targetArrivalTime).toBe('09:00');
    expect(data.commute.schedule.safetyBufferMinutes).toBe(15);
    expect(data.commute.preferredModes).toEqual(['subway', 'bus', 'walk']);
    expect(data.commute.notificationsEnabled).toBe(true);
    expect(data.commute.lastEvaluation).toBeDefined();
    expect(['ON_TRACK', 'DELAY_RISK', 'DISRUPTED', 'NO_DATA']).toContain(data.commute.lastEvaluation.status);

    // Verify GET /api/commutes returns persisted record
    const listRes = await dispatchJson('GET', '/api/commutes');
    expect(listRes.status).toBe(200);
    const found = listRes.body.commutes.find((c: SavedCommute) => c.id === data.commute.id);
    expect(found).toBeDefined();
    expect(found.label).toBe('Home to College');

    // Verify editing, toggling pause/resume, and deleting
    const editRes = await dispatchJson('PUT', `/api/commutes/${data.commute.id}`, {
      schedule: {
        isRecurring: true,
        daysOfWeek: [1, 3, 5],
        targetArrivalTime: '09:30',
        safetyBufferMinutes: 10,
      },
    });
    expect(editRes.status).toBe(200);
    expect(editRes.body.commute.schedule.daysOfWeek).toEqual([1, 3, 5]);
    expect(editRes.body.commute.schedule.targetArrivalTime).toBe('09:30');

    const toggleRes = await dispatchJson('POST', `/api/commutes/${data.commute.id}/toggle`);
    expect(toggleRes.status).toBe(200);
    expect(toggleRes.body.commute.isActive).toBe(false);

    const delRes = await dispatchJson('DELETE', `/api/commutes/${data.commute.id}`);
    expect(delRes.status).toBe(200);
    createdCommuteIds.pop();
  });

  it('returns clear HTTP 400 validation errors for invalid commute payloads', async () => {
    const places = dbStore.getSavedPlaces('user_default');
    const home = places[0];

    // Same origin & destination
    const sameRes = await dispatchJson('POST', '/api/commutes', {
      label: 'Invalid Same Place',
      origin: { ...home },
      destination: { ...home },
      schedule: {
        isRecurring: true,
        daysOfWeek: [1, 2, 3, 4, 5],
        targetArrivalTime: '09:00',
        safetyBufferMinutes: 15,
      },
      preferredModes: ['subway'],
      notificationsEnabled: true,
    });
    expect(sameRes.status).toBe(400);
    expect(sameRes.body.error).toMatch(/same location/i);

    // Recurring schedule with no days selected
    const noDaysRes = await dispatchJson('POST', '/api/commutes', {
      label: 'No Days',
      origin: { ...home },
      destination: {
        id: 'dest_midtown',
        name: 'Times Sq - 42 St',
        latitude: 40.75529,
        longitude: -73.987495,
      },
      schedule: {
        isRecurring: true,
        daysOfWeek: [],
        targetArrivalTime: '09:00',
        safetyBufferMinutes: 15,
      },
      preferredModes: ['subway'],
      notificationsEnabled: true,
    });
    expect(noDaysRes.status).toBe(400);
    expect(noDaysRes.body.error).toMatch(/day/i);
  });

  it('safely handles empty route evaluations without throwing undefined status errors', async () => {
    const spy = vi.spyOn(transitRouter, 'planTrip').mockResolvedValueOnce([]);
    try {
      const dummyCommute: SavedCommute = {
        id: 'commute_empty_route_test',
        userId: 'user_default',
        label: 'Empty Route Edge Case',
        origin: { id: 'o1', name: 'Home', latitude: 40.7403711, longitude: -73.8855503 },
        destination: { id: 'd1', name: 'College', latitude: 40.751412, longitude: -73.9923728 },
        schedule: {
          isRecurring: true,
          daysOfWeek: [1, 2, 3, 4, 5],
          targetArrivalTime: '09:00',
          safetyBufferMinutes: 15,
        },
        preferredModes: ['subway', 'bus', 'walk'],
        notificationsEnabled: true,
        isActive: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const evaluation = await commuteMonitorService.evaluateCommute(dummyCommute);
      expect(evaluation.status).toBe('NO_DATA');
    } finally {
      spy.mockRestore();
    }
  });

  it('client api safely handles 400, 500, malformed JSON, undefined responses, and network errors', async () => {
    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ error: 'Invalid commute days' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        })) as any;
      await expect(api.createCommute({})).rejects.toMatchObject({
        name: 'ApiError',
        status: 400,
        message: 'Invalid commute days',
      });

      globalThis.fetch = (async () =>
        new Response('<html><body>502 Bad Gateway</body></html>', {
          status: 502,
          headers: { 'Content-Type': 'text/html' },
        })) as any;
      await expect(api.createCommute({})).rejects.toThrow(/Server error \(HTTP 502\)/i);

      globalThis.fetch = (async () => undefined as any) as any;
      await expect(api.createCommute({})).rejects.toThrow(/No response received/i);

      globalThis.fetch = (async () => {
        throw new TypeError('Failed to fetch');
      }) as any;
      await expect(api.createCommute({})).rejects.toThrow(/Unable to reach the Way Finding transit server/i);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('verifies official Way Finding logo, favicons, and PWA manifest assets exist and are linked', () => {
    const publicDir = path.resolve(process.cwd(), 'public');
    expect(fs.existsSync(path.join(publicDir, 'way-finding-logo.png'))).toBe(true);
    expect(fs.existsSync(path.join(publicDir, 'favicon-32x32.png'))).toBe(true);
    expect(fs.existsSync(path.join(publicDir, 'apple-touch-icon.png'))).toBe(true);
    expect(fs.existsSync(path.join(publicDir, 'icon-192.png'))).toBe(true);
    expect(fs.existsSync(path.join(publicDir, 'icon-512.png'))).toBe(true);
    expect(fs.existsSync(path.join(publicDir, 'manifest.webmanifest'))).toBe(true);

    const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf-8');
    expect(html).toContain('/favicon-32x32.png');
    expect(html).toContain('/apple-touch-icon.png');
    expect(html).toContain('/way-finding-logo.png');
    expect(html).toContain('/manifest.webmanifest');
  });
});
