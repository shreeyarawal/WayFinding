import { describe, it, expect } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { MemoryAndFileStore } from '../server/db/store.js';
import { transitRouter } from '../server/routing/router.js';
import { commuteMonitorService } from '../server/monitoring/monitor.js';
import { normalizePlaceType } from '../shared/placeCategories.js';
import { SavedCommute, SavedPlace } from '../shared/types.js';
import { dbStore } from '../server/db/store.js';

describe('Saved Places Categories, Persistence & Dependent Commute Recalculation', () => {
  it('migrates legacy custom places on disk load without losing user data', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-store-'));
    try {
      const legacyPayload = {
        version: 1,
        places: [
          {
            id: 'legacy_gym',
            name: 'Equinox Tribeca',
            address: '54 Murray St, New York, NY 10007',
            type: 'custom',
            latitude: 40.7145,
            longitude: -74.0092,
          },
          {
            id: 'legacy_mom',
            name: "Mom's House",
            address: '45-10 Queens Blvd, Sunnyside, NY 11104',
            type: 'custom',
            latitude: 40.7438,
            longitude: -73.9188,
          },
        ],
        commutes: [],
        settings: [],
      };
      fs.writeFileSync(path.join(tmpDir, 'user-store.json'), JSON.stringify(legacyPayload), 'utf-8');

      const reloaded = new MemoryAndFileStore(tmpDir);
      const places = reloaded.getSavedPlaces('user_default');
      expect(places.length).toBe(2);

      const gym = places.find(p => p.id === 'legacy_gym');
      const mom = places.find(p => p.id === 'legacy_mom');
      expect(gym?.type).toBe('gym');
      expect(gym?.address).toBe('54 Murray St, New York, NY 10007');
      expect(mom?.type).toBe('other');
      expect(mom?.name).toBe("Mom's House");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('persists multiple saved places in the same category across store reloads', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-persist-'));
    try {
      const store1 = new MemoryAndFileStore(tmpDir);
      const college1: SavedPlace = {
        id: 'place_lagcc',
        name: 'College',
        address: 'LaGuardia Community College, 31-10 Thomson Ave, Long Island City, Queens, NY 11101',
        neighborhood: 'Long Island City',
        borough: 'Queens',
        type: 'school',
        latitude: 40.74388,
        longitude: -73.93556,
      };
      const college2: SavedPlace = {
        id: 'place_columbia',
        name: 'Graduate School',
        address: 'Columbia University, 116th St & Broadway, New York, NY 10027',
        neighborhood: 'Morningside Heights',
        borough: 'Manhattan',
        type: 'school',
        latitude: 40.807536,
        longitude: -73.962573,
      };

      store1.savePlace(college1);
      store1.savePlace(college2);

      // Simulate server restart / reload from disk
      const store2 = new MemoryAndFileStore(tmpDir);
      const schools = store2.getSavedPlaces('user_default').filter(p => p.type === 'school');
      expect(schools.length).toBe(2);
      expect(schools.some(s => s.name === 'College' && s.borough === 'Queens')).toBe(true);
      expect(schools.some(s => s.name === 'Graduate School' && s.borough === 'Manhattan')).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('supports all 8 place categories cleanly', () => {
    expect(normalizePlaceType('home')).toBe('home');
    expect(normalizePlaceType('work')).toBe('work');
    expect(normalizePlaceType('school')).toBe('school');
    expect(normalizePlaceType('gym')).toBe('gym');
    expect(normalizePlaceType('airport')).toBe('airport');
    expect(normalizePlaceType('hospital')).toBe('hospital');
    expect(normalizePlaceType('shopping')).toBe('shopping');
    expect(normalizePlaceType('other')).toBe('other');
  });

  it('recalculates dependent commute journeys when saved place coordinates change', async () => {
    const placeId = `place_recalc_${Date.now()}`;
    const initialPlace: SavedPlace = {
      id: placeId,
      name: 'College',
      address: 'LaGuardia Community College, 31-10 Thomson Ave, Queens, NY 11101',
      neighborhood: 'Long Island City',
      borough: 'Queens',
      type: 'school',
      latitude: 40.74388,
      longitude: -73.93556,
    };
    dbStore.savePlace(initialPlace);

    const commute: SavedCommute = {
      id: `commute_recalc_${Date.now()}`,
      userId: 'user_default',
      label: 'Home to College',
      origin: dbStore.getPlaceById('place_home_default', 'user_default')!,
      destination: { ...initialPlace },
      schedule: {
        isRecurring: true,
        daysOfWeek: [1, 3, 5],
        targetArrivalTime: '10:00',
        safetyBufferMinutes: 10,
      },
      preferredModes: ['subway', 'bus', 'walk'],
      notificationsEnabled: true,
      isActive: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    commute.lastEvaluation = await commuteMonitorService.evaluateCommute(commute);
    dbStore.saveCommute(commute);

    const initialExitStation = commute.lastEvaluation.chosenRoute.exitStationId;
    const initialDuration = commute.lastEvaluation.chosenRoute.totalDurationMinutes;

    // Move "College" coordinates to Downtown Brooklyn (Barclays / NYU Tandon area)
    const movedPlace: SavedPlace = {
      ...initialPlace,
      address: '6 MetroTech Center, Brooklyn, NY 11201',
      borough: 'Brooklyn',
      latitude: 40.6943,
      longitude: -73.9866,
    };
    dbStore.savePlace(movedPlace);
    const synced = dbStore.syncCommutesForUpdatedPlace(movedPlace, initialPlace);
    expect(synced.length).toBe(1);

    synced[0].lastEvaluation = await commuteMonitorService.evaluateCommute(synced[0]);
    expect(synced[0].destination.latitude).toBeCloseTo(40.6943, 3);
    expect(synced[0].lastEvaluation.chosenRoute.exitStationId).not.toBe(initialExitStation);
    expect(synced[0].lastEvaluation.chosenRoute.totalDurationMinutes).not.toBe(initialDuration);

    // Also test direct Trip Planner routing to a saved place by name
    const planned = await transitRouter.planTripDetailed({
      originName: 'Home',
      destinationName: 'College',
      mode: 'leave_now',
    });
    expect(planned.destinationResolved.latitude).toBeCloseTo(40.6943, 3);
    expect(planned.routes.length).toBeGreaterThan(0);

    // Clean up
    dbStore.deleteCommute(commute.id, 'user_default');
    dbStore.deletePlace(placeId, 'user_default');
  });
});
