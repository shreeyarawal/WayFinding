import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { BusLine, BusStop } from '@shared/types.js';
import { SpatialGridIndex } from './spatialIndex.js';

export interface BusRouteSchedule extends BusLine {
  // Direction ID ("0" or "1") -> ordered array of [stopId, cumulativeMinutesFromStart]
  directions: Record<string, Array<[string, number]>>;
}

interface RawBusFile {
  source: string;
  routes: Record<string, {
    id: string;
    name: string;
    borough: BusLine['borough'];
    serviceType: BusLine['serviceType'];
    color: string;
    textColor: string;
    headwayMinutes: number;
    dirs: Record<string, Array<[string, number]>>;
  }>;
  stops: Record<string, {
    id: string;
    n: string;
    la: number;
    lo: number;
    b: string;
    r: string[];
  }>;
}

const FALLBACK_BUS_LINES: BusRouteSchedule[] = [
  {
    id: 'M34-SBS',
    name: 'M34 34th Street Crosstown SBS',
    borough: 'Manhattan',
    serviceType: 'SBS',
    color: '#00A3E0',
    textColor: '#FFFFFF',
    status: 'Good Service',
    headwayMinutes: 7,
    lastUpdated: new Date().toISOString(),
    stops: [
      { id: 'M34-1', name: '12th Ave / 34th St (Javits Ctr)', latitude: 40.75682, longitude: -74.00282 },
      { id: 'M34-5', name: '6th Ave / 34th St (Herald Sq)', latitude: 40.749719, longitude: -73.987823 },
      { id: 'M34-8', name: 'FDR Drive / 34th St (Ferry Landing)', latitude: 40.74312, longitude: -73.97212 },
    ],
    directions: { '0': [['M34-1', 0], ['M34-5', 7], ['M34-8', 14]] },
  },
];

function loadBusDataset(): {
  routes: BusRouteSchedule[];
  routeMap: Map<string, BusRouteSchedule>;
  stops: BusStop[];
  stopMap: Map<string, BusStop>;
} {
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(process.cwd(), 'data/mta-bus.json'),
    path.resolve(process.cwd(), '../data/mta-bus.json'),
    path.resolve(moduleDir, '../../data/mta-bus.json'),
    path.resolve(moduleDir, '../../../data/mta-bus.json'),
  ];

  for (const filePath of candidates) {
    if (fs.existsSync(filePath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as RawBusFile;
        const stopMap = new Map<string, BusStop>();
        const stops: BusStop[] = [];

        for (const s of Object.values(raw.stops)) {
          const bs: BusStop = {
            id: s.id,
            name: s.n,
            busLines: s.r || [],
            borough: (s.b as BusStop['borough']) || 'Manhattan',
            latitude: s.la,
            longitude: s.lo,
          };
          stopMap.set(bs.id, bs);
          stops.push(bs);
        }

        const routeMap = new Map<string, BusRouteSchedule>();
        const routes: BusRouteSchedule[] = [];
        const nowIso = new Date().toISOString();

        for (const r of Object.values(raw.routes)) {
          // Pick primary direction's stops for compact summary display
          const dir0 = r.dirs['0'] || Object.values(r.dirs)[0] || [];
          const routeStops = dir0
            .map(([sid]) => stopMap.get(sid))
            .filter((s): s is BusStop => Boolean(s))
            .map(s => ({
              id: s.id,
              name: s.name,
              latitude: s.latitude,
              longitude: s.longitude,
            }));

          const br: BusRouteSchedule = {
            id: r.id,
            name: r.name,
            borough: r.borough,
            serviceType: r.serviceType,
            color: r.color || '#00539B',
            textColor: r.textColor || '#FFFFFF',
            status: 'Good Service',
            headwayMinutes: r.headwayMinutes || 10,
            lastUpdated: nowIso,
            stops: routeStops,
            directions: r.dirs,
          };
          routeMap.set(br.id, br);
          routes.push(br);
        }

        // Put SBS routes first for nice UI browsing, then alphanumeric
        routes.sort((a, b) => {
          if (a.serviceType === 'SBS' && b.serviceType !== 'SBS') return -1;
          if (b.serviceType === 'SBS' && a.serviceType !== 'SBS') return 1;
          return a.id.localeCompare(b.id, undefined, { numeric: true });
        });

        return { routes, routeMap, stops, stopMap };
      } catch (err) {
        console.warn('[Buses] Failed loading data/mta-bus.json:', err);
      }
    }
  }

  const stopMap = new Map<string, BusStop>();
  const stops: BusStop[] = [];
  for (const r of FALLBACK_BUS_LINES) {
    for (const s of r.stops) {
      stopMap.set(s.id, {
        id: s.id,
        name: s.name,
        busLines: [r.id],
        borough: 'Manhattan',
        latitude: s.latitude,
        longitude: s.longitude,
      });
      stops.push(stopMap.get(s.id)!);
    }
  }
  const routeMap = new Map(FALLBACK_BUS_LINES.map(r => [r.id, r]));
  return { routes: FALLBACK_BUS_LINES, routeMap, stops, stopMap };
}

const busDataset = loadBusDataset();

export const NYC_BUS_LINES: BusRouteSchedule[] = busDataset.routes;
export const busRouteMap: Map<string, BusRouteSchedule> = busDataset.routeMap;
export const busStopMap: Map<string, BusStop> = busDataset.stopMap;
const allBusStops: BusStop[] = busDataset.stops;

/**
 * Spatial Grid Index for all 13,161 MTA Bus Stops across 5 boroughs (O(1) cell lookup)
 */
export const busSpatialIndex = new SpatialGridIndex<BusStop>(allBusStops);

export function getAllBusStops(): BusStop[] {
  return allBusStops;
}

export function getBusStopById(id: string): BusStop | undefined {
  return busStopMap.get(id);
}

/**
 * Inverted token & route index over all 13,161 MTA bus stops for O(1) prefix/token search
 * (avoids scanning all bus stops on every keystroke).
 */
class BusStopSearchIndex {
  private byLinePrefix = new Map<string, BusStop[]>();
  private byToken = new Map<string, Set<BusStop>>();

  constructor(routes: BusRouteSchedule[], stops: BusStop[]) {
    for (const r of routes) {
      const key = r.id.toLowerCase();
      const base = key.replace(/-sbs$/i, '');
      const lineStops = r.stops
        .slice(0, 12)
        .map(s => busStopMap.get(s.id))
        .filter((s): s is BusStop => Boolean(s));
      this.byLinePrefix.set(key, lineStops);
      if (base !== key && !this.byLinePrefix.has(base)) {
        this.byLinePrefix.set(base, lineStops);
      }
    }

    for (const stop of stops) {
      const words = stop.name.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length >= 2);
      for (const w of words) {
        let bucket = this.byToken.get(w);
        if (!bucket) {
          bucket = new Set<BusStop>();
          this.byToken.set(w, bucket);
        }
        if (bucket.size < 40) {
          bucket.add(stop);
        }
      }
    }
  }

  public search(query: string, limit: number = 5): BusStop[] {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const results: BusStop[] = [];
    const seen = new Set<string>();

    // 1. Direct route match (e.g. "m15", "m34", "b44", "q32")
    const direct = this.byLinePrefix.get(q);
    if (direct) {
      for (const s of direct) {
        if (!seen.has(s.id)) {
          seen.add(s.id);
          results.push(s);
          if (results.length >= limit) return results;
        }
      }
    }

    // Also check route prefix among the 345 route keys (O(R), R = 345 << 13,161)
    if (q.length >= 2) {
      for (const [rKey, stops] of this.byLinePrefix.entries()) {
        if (rKey.startsWith(q)) {
          for (const s of stops) {
            if (!seen.has(s.id)) {
              seen.add(s.id);
              results.push(s);
              if (results.length >= limit) return results;
            }
          }
        }
      }
    }

    // 2. Inverted token lookup for street/intersection stop names
    const tokens = q.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length >= 2);
    if (tokens.length > 0) {
      let candidates: Set<BusStop> | null = null;
      for (const t of tokens) {
        const set = this.byToken.get(t);
        if (!set) {
          candidates = new Set();
          break;
        }
        if (candidates === null) {
          candidates = new Set(set);
        } else {
          const prevStops = Array.from(candidates) as BusStop[];
          candidates = new Set<BusStop>(prevStops.filter(x => set.has(x)));
        }
      }
      if (candidates) {
        for (const s of candidates) {
          if (!seen.has(s.id)) {
            seen.add(s.id);
            results.push(s);
            if (results.length >= limit) return results;
          }
        }
      }
    }

    return results.slice(0, limit);
  }
}

export const busStopSearchIndex = new BusStopSearchIndex(NYC_BUS_LINES, allBusStops);

export function searchBusStopsIndexed(query: string, limit: number = 5): BusStop[] {
  return busStopSearchIndex.search(query, limit);
}

/**
 * Uses the 2D Spatial Grid Index to retrieve nearby bus stops without scanning all 13,161 stops.
 */
export function findNearbyBusStops(
  lat: number,
  lon: number,
  maxDistanceKm: number = 0.65,
  limit: number = 8
): Array<{
  stop: BusStop;
  distanceMeters: number;
  walkMinutes: number;
}> {
  const matches = busSpatialIndex.findNearby(lat, lon, {
    maxRadiusMeters: Math.round(maxDistanceKm * 1000),
    expandMaxMeters: Math.round(maxDistanceKm * 1000),
    minResults: 0,
    limit,
  });

  return matches.map(m => ({
    stop: m.item,
    distanceMeters: m.distanceMeters,
    // Street-grid walk approximation (1.28x tortuosity at 80 m/min)
    walkMinutes: Math.max(1, Math.round((m.distanceMeters * 1.28) / 80)),
  }));
}
