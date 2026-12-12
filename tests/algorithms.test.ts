import { describe, it, expect, beforeEach } from 'vitest';
import { StationTrie } from '../server/transit/autocomplete.js';
import { PriorityQueue } from '../server/monitoring/priorityQueue.js';
import { CommuteInvertedIndex } from '../server/monitoring/invertedIndex.js';
import { Station, ServiceAlert } from '../shared/types.js';

describe('Algorithm & Data Structure Verification', () => {
  describe('Station Trie (Prefix Autocomplete: O(p + k))', () => {
    let trie: StationTrie;
    const sampleStations: Station[] = [
      {
        id: '127',
        gtfsStopId: '127',
        name: 'Times Sq - 42 St',
        lines: ['1', '2', '3', '7', 'N', 'Q', 'R', 'W', 'S'],
        borough: 'Manhattan',
        latitude: 40.75529,
        longitude: -73.987495,
        isTransferPoint: true,
        accessible: true,
      },
      {
        id: '631',
        gtfsStopId: '631',
        name: 'Grand Central - 42 St',
        lines: ['4', '5', '6', '7', 'S'],
        borough: 'Manhattan',
        latitude: 40.751776,
        longitude: -73.976848,
        isTransferPoint: true,
        accessible: true,
      },
      {
        id: 'L10',
        gtfsStopId: 'L10',
        name: 'Bedford Av',
        lines: ['L'],
        borough: 'Brooklyn',
        latitude: 40.717304,
        longitude: -73.956872,
        isTransferPoint: false,
        accessible: true,
      },
    ];

    beforeEach(() => {
      trie = new StationTrie(sampleStations);
    });

    it('finds stations by exact name prefix', () => {
      const results = trie.search('times', 5);
      expect(results.length).toBeGreaterThan(0);
      expect(results[0].name).toBe('Times Sq - 42 St');
      expect(results[0].id).toBe('127');
    });

    it('finds stations by subway line token', () => {
      const results = trie.search('L', 5);
      expect(results.some(r => r.name === 'Bedford Av')).toBe(true);
    });

    it('finds stations by numeric token (e.g. 42 St)', () => {
      const results = trie.search('42', 5);
      expect(results.some(r => r.name.includes('Times Sq'))).toBe(true);
      expect(results.some(r => r.name.includes('Grand Central'))).toBe(true);
    });

    it('executes O(1) average exact lookup by ID', () => {
      const station = trie.getStationById('631');
      expect(station).toBeDefined();
      expect(station?.name).toBe('Grand Central - 42 St');
    });
  });

  describe('Priority Queue (Min-Heap: O(1) peek, O(log n) push/pop)', () => {
    let pq: PriorityQueue<{ name: string }>;

    beforeEach(() => {
      pq = new PriorityQueue();
    });

    it('maintains min-heap property with earliest trigger time on top', () => {
      const now = Date.now();
      pq.push({ id: 'task-3', triggerTime: now + 3000, data: { name: 'Third' } });
      pq.push({ id: 'task-1', triggerTime: now + 1000, data: { name: 'First' } });
      pq.push({ id: 'task-2', triggerTime: now + 2000, data: { name: 'Second' } });

      expect(pq.peek()?.data.name).toBe('First');
      expect(pq.pop()?.data.name).toBe('First');
      expect(pq.pop()?.data.name).toBe('Second');
      expect(pq.pop()?.data.name).toBe('Third');
      expect(pq.isEmpty()).toBe(true);
    });

    it('supports O(log n) task cancellation and removal by ID', () => {
      const now = Date.now();
      pq.push({ id: 'task-a', triggerTime: now + 100, data: { name: 'A' } });
      pq.push({ id: 'task-b', triggerTime: now + 200, data: { name: 'B' } });

      expect(pq.size()).toBe(2);
      const removed = pq.remove('task-a');
      expect(removed).toBe(true);
      expect(pq.size()).toBe(1);
      expect(pq.peek()?.id).toBe('task-b');
    });

    it('efficiently extracts all due tasks via popDue', () => {
      const now = Date.now();
      pq.push({ id: 't1', triggerTime: now - 500, data: { name: 'Overdue 1' } });
      pq.push({ id: 't2', triggerTime: now - 100, data: { name: 'Overdue 2' } });
      pq.push({ id: 't3', triggerTime: now + 50000, data: { name: 'Future' } });

      const due = pq.popDue(now);
      expect(due.length).toBe(2);
      expect(pq.size()).toBe(1);
      expect(pq.peek()?.id).toBe('t3');
    });
  });

  describe('Commute Inverted Index (O(affected postings) Alert Matching)', () => {
    let index: CommuteInvertedIndex;

    beforeEach(() => {
      index = new CommuteInvertedIndex();
    });

    it('indexes commutes by line and station and matches alert postings', () => {
      index.indexCommute('commute-1', ['1', '2', '3'], ['117', '127']);
      index.indexCommute('commute-2', ['L'], ['L10', '635']);

      const alert1: ServiceAlert = {
        id: 'alt-1',
        source: 'MTA_GTFS_RT',
        affectedLines: ['1'],
        affectedStationIds: [],
        headerText: '1 Train Delays',
        descriptionText: 'Delays due to maintenance',
        cause: 'Maintenance',
        effect: 'SIGNIFICANT_DELAYS',
        activePeriod: { start: new Date().toISOString() },
        lastUpdated: new Date().toISOString(),
      };

      const affected = index.getAffectedCommutes(alert1);
      expect(affected).toEqual(['commute-1']);
      expect(affected.includes('commute-2')).toBe(false);
    });

    it('matches alerts affecting specific stations', () => {
      index.indexCommute('commute-brooklyn', ['L'], ['635']);

      const alertStation: ServiceAlert = {
        id: 'alt-st',
        source: 'MTA_GTFS_RT',
        affectedLines: [],
        affectedStationIds: ['635'],
        headerText: '14 St-Union Sq station congestion',
        descriptionText: 'Elevator work',
        cause: 'Inspection',
        effect: 'SIGNIFICANT_DELAYS',
        activePeriod: { start: new Date().toISOString() },
        lastUpdated: new Date().toISOString(),
      };

      const affected = index.getAffectedCommutes(alertStation);
      expect(affected).toEqual(['commute-brooklyn']);
    });
  });

  describe('NYC Place Search & Geocoding Algorithms', () => {
    it('geocodes authentic NYC numbered streets and avenues accurately', async () => {
      const { geocodeNYCAddress } = await import('../server/transit/places.js');
      
      const res1 = geocodeNYCAddress('740 West End Ave');
      expect(res1).not.toBeNull();
      expect(res1?.borough).toBe('Manhattan');
      expect(res1?.latitude).toBeGreaterThan(40.79);

      const res2 = geocodeNYCAddress('350 5th Ave');
      expect(res2).not.toBeNull();
      expect(res2?.latitude).toBeCloseTo(40.748, 1);
    });

    it('searches places across saved places, landmarks, subway stations, and bus stops', async () => {
      const { searchAllPlaces } = await import('../server/transit/places.js');
      const { dbStore } = await import('../server/db/store.js');

      const saved = dbStore.getSavedPlaces('user_default');

      // 1. Search for Home
      const homeResults = await searchAllPlaces('Home', saved);
      expect(homeResults.length).toBeGreaterThan(0);
      expect(homeResults[0].type).toBe('saved_place');

      // 2. Search for Empire State Building
      const landmarkResults = await searchAllPlaces('Empire State', saved);
      expect(landmarkResults.length).toBeGreaterThan(0);
      expect(landmarkResults.some(r => r.name.includes('Empire State'))).toBe(true);

      // 3. Search for Bus line M15
      const busResults = await searchAllPlaces('M15', saved);
      expect(busResults.length).toBeGreaterThan(0);
      expect(busResults.some(r => r.type === 'bus_stop')).toBe(true);
    });
  });
});
