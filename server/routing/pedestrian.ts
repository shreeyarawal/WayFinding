import { Station, StationEntrance, WalkDataSource, WalkInstruction } from '@shared/types.js';
import { haversineMeters } from '../transit/spatialIndex.js';

export interface PedestrianRouteResult {
  distanceMeters: number;
  durationMinutes: number;
  pathCoordinates: Array<[number, number]>; // [lat, lon]
  instructions: WalkInstruction[];
  walkSource: WalkDataSource;
  walkUnavailableReason?: string;
}

const WALK_SPEED_METERS_PER_MIN = 80; // ~4.8 km/h average urban pedestrian pace
const WALK_CACHE_MAX = 1000;
const WALK_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes

const walkCache = new Map<string, { result: PedestrianRouteResult; timestamp: number }>();

function cacheKey(lat1: number, lon1: number, lat2: number, lon2: number): string {
  return `${lat1.toFixed(5)},${lon1.toFixed(5)}->${lat2.toFixed(5)},${lon2.toFixed(5)}`;
}

function getFromCache(key: string): PedestrianRouteResult | null {
  const entry = walkCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > WALK_CACHE_TTL_MS) {
    walkCache.delete(key);
    return null;
  }
  return entry.result;
}

function setInCache(key: string, result: PedestrianRouteResult): void {
  if (walkCache.size >= WALK_CACHE_MAX) {
    const oldestKey = walkCache.keys().next().value;
    if (oldestKey) walkCache.delete(oldestKey);
  }
  walkCache.set(key, { result, timestamp: Date.now() });
}

/**
 * Decodes Valhalla polyline6 (precision = 1e6) into [lat, lon] tuples.
 * Complexity: O(P) where P is number of shape points.
 */
export function decodePolyline6(encoded: string): Array<[number, number]> {
  const coordinates: Array<[number, number]> = [];
  let index = 0;
  let lat = 0;
  let lon = 0;

  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte: number;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dLat = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lat += dLat;

    shift = 0;
    result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dLon = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lon += dLon;

    coordinates.push([lat / 1e6, lon / 1e6]);
  }

  return coordinates;
}

/**
 * Picks the optimal real MTA station entrance (entry or exit) relative to a point.
 * Uses official MTA entrance coordinates when present.
 */
export function pickBestStationEntrance(
  station: Station,
  nearLat: number,
  nearLon: number,
  mode: 'entry' | 'exit' = 'entry',
  accessibleOnly: boolean = false
): { latitude: number; longitude: number; entrance?: StationEntrance; label: string } {
  const entrances = station.entrances || [];
  if (entrances.length === 0) {
    return {
      latitude: station.latitude,
      longitude: station.longitude,
      label: `${station.name} (station centroid — exact entrance unavailable)`,
    };
  }

  let candidates = entrances.filter(e => (mode === 'entry' ? e.entry : e.exit));
  if (candidates.length === 0) candidates = entrances;

  if (accessibleOnly) {
    const adaEntrances = candidates.filter(e =>
      ['Elevator', 'Ramp', 'Easement - Street'].includes(e.type)
    );
    if (adaEntrances.length > 0) {
      candidates = adaEntrances;
    }
  }

  let best = candidates[0];
  let minDist = Infinity;
  for (const ent of candidates) {
    const dist = haversineMeters(nearLat, nearLon, ent.lat, ent.lon);
    if (dist < minDist) {
      minDist = dist;
      best = ent;
    }
  }

  return {
    latitude: best.lat,
    longitude: best.lon,
    entrance: best,
    label: `${station.name} (${best.type} Entrance)`,
  };
}

/**
 * Calculates Manhattan-rotated street-grid distance when pedestrian routing APIs are unavailable.
 * Manhattan's avenue grid is rotated ~29 degrees clockwise from true north.
 * Marked explicitly as APPROXIMATE_GRID and NEVER fabricates fake street turns or intermediate waypoints.
 */
export function calculateStreetGridFallback(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): PedestrianRouteResult {
  const straightMeters = haversineMeters(lat1, lon1, lat2, lon2);
  if (straightMeters < 25) {
    return {
      distanceMeters: Math.max(10, Math.round(straightMeters)),
      durationMinutes: 1,
      pathCoordinates: [[lat1, lon1], [lat2, lon2]],
      instructions: [],
      walkSource: 'APPROXIMATE_GRID',
      walkUnavailableReason:
        'Live pedestrian sidewalk routing is unavailable; distance and time are estimated without turn-by-turn street directions.',
    };
  }

  // Project onto Manhattan's ~29 degree street grid to estimate L1 block distance
  const rad = (29 * Math.PI) / 180;
  const dyMeters = (lat2 - lat1) * 111111;
  const dxMeters = (lon2 - lon1) * 111111 * Math.cos(((lat1 + lat2) / 2) * (Math.PI / 180));
  const u = dxMeters * Math.cos(rad) + dyMeters * Math.sin(rad);
  const v = -dxMeters * Math.sin(rad) + dyMeters * Math.cos(rad);
  const gridMeters = Math.round(Math.max(straightMeters * 1.15, Math.abs(u) + Math.abs(v)));
  const durationMinutes = Math.max(1, Math.round(gridMeters / WALK_SPEED_METERS_PER_MIN));

  return {
    distanceMeters: gridMeters,
    durationMinutes,
    pathCoordinates: [
      [lat1, lon1],
      [lat2, lon2],
    ],
    instructions: [],
    walkSource: 'APPROXIMATE_GRID',
    walkUnavailableReason:
      'Live pedestrian routing is unavailable; street-level walking path and turn-by-turn directions are unavailable (distance and time are street-grid estimates).',
  };
}

function formatOsrmInstruction(step: any): string {
  const m = step?.maneuver || {};
  const mType = (m.type || '').toLowerCase();
  const mod = (m.modifier || '').toLowerCase();
  const street = (step?.name || '').trim();
  const onto = street ? ` onto ${street}` : '';
  const on = street ? ` on ${street}` : '';

  if (mType === 'depart') {
    return mod ? `Head ${mod}${on}` : street ? `Walk along ${street}` : 'Start walking';
  }
  if (mType === 'arrive') {
    return street ? `Arrive at destination (${street})` : 'Arrive at stop or destination';
  }
  if (mType === 'turn' || mType === 'end of road' || mType === 'fork') {
    const dir = mod ? mod : 'ahead';
    if (dir === 'straight' || dir === 'uturn') {
      return dir === 'uturn' ? `Make a U-turn${onto}` : `Continue straight${onto}`;
    }
    return `Turn ${dir}${onto}`;
  }
  if (mType === 'new name' || mType === 'continue') {
    return street ? `Continue onto ${street}` : 'Continue walking';
  }
  if (mod && street) {
    return `${mod.charAt(0).toUpperCase() + mod.slice(1)} onto ${street}`;
  }
  return street ? `Walk along ${street}` : 'Continue along walkway';
}

async function queryValhallaPedestrian(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
  timeoutMs: number
): Promise<PedestrianRouteResult | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    const res = await fetch('https://valhalla1.openstreetmap.de/route', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'WayFinding-NYC-Transit/2.0',
      },
      body: JSON.stringify({
        locations: [
          { lat: lat1, lon: lon1 },
          { lat: lat2, lon: lon2 },
        ],
        costing: 'pedestrian',
        units: 'kilometers',
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) return null;
    const data = (await res.json()) as any;
    const leg = data?.trip?.legs?.[0];
    if (!leg || !leg.summary) return null;

    const distanceMeters = Math.max(15, Math.round((leg.summary.length || 0) * 1000));
    // Cap unrealistic speeds & compute realistic NYC walking pace
    const valhallaMinutes = Math.round((leg.summary.time || 0) / 60);
    const paceMinutes = Math.round(distanceMeters / WALK_SPEED_METERS_PER_MIN);
    const durationMinutes = Math.max(1, valhallaMinutes > 0 ? Math.round((valhallaMinutes + paceMinutes) / 2) : paceMinutes);

    const decoded = leg.shape ? decodePolyline6(leg.shape) : [[lat1, lon1] as [number, number], [lat2, lon2] as [number, number]];
    const rawManeuvers = Array.isArray(leg.maneuvers) ? leg.maneuvers : [];
    const instructions: WalkInstruction[] = rawManeuvers
      .filter((m: any, i: number) => Boolean(m.instruction) && ((m.length || 0) > 0 || i === rawManeuvers.length - 1))
      .map((m: any) => {
        const startIdx = typeof m.begin_shape_index === 'number' ? Math.max(0, m.begin_shape_index) : -1;
        const endIdx = typeof m.end_shape_index === 'number' ? Math.min(decoded.length - 1, m.end_shape_index) : -1;
        const stepPath =
          startIdx >= 0 && endIdx > startIdx ? decoded.slice(startIdx, endIdx + 1) : undefined;
        const streetName =
          Array.isArray(m.street_names) && m.street_names.length > 0
            ? m.street_names.join(' / ')
            : undefined;
        return {
          instruction: String(m.instruction).replace(/\.$/, ''),
          distanceMeters: Math.round((m.length || 0) * 1000),
          durationSeconds: Math.round(m.time || 0),
          ...(streetName ? { streetName } : {}),
          ...(m.type !== undefined ? { maneuverType: String(m.type) } : {}),
          ...(stepPath ? { pathCoordinates: stepPath } : {}),
        };
      });

    return {
      distanceMeters,
      durationMinutes,
      pathCoordinates: decoded,
      instructions,
      walkSource: 'OSM_PEDESTRIAN_LIVE',
      ...(instructions.length === 0
        ? { walkUnavailableReason: 'Pedestrian path loaded, but turn-by-turn step instructions were not returned by the routing provider.' }
        : {}),
    };
  } catch {
    return null;
  }
}

async function queryOSRMFoot(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
  timeoutMs: number
): Promise<PedestrianRouteResult | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    const url = `https://router.project-osrm.org/route/v1/foot/${lon1},${lat1};${lon2},${lat2}?overview=full&geometries=geojson&steps=true`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'WayFinding-NYC-Transit/2.0' },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) return null;
    const data = (await res.json()) as any;
    const route = data?.routes?.[0];
    if (!route || !route.geometry?.coordinates) return null;

    const distanceMeters = Math.max(15, Math.round(route.distance || 0));
    const durationMinutes = Math.max(1, Math.round(distanceMeters / WALK_SPEED_METERS_PER_MIN));
    const pathCoordinates: Array<[number, number]> = route.geometry.coordinates.map(
      (c: [number, number]) => [c[1], c[0]]
    );

    const steps = route.legs?.[0]?.steps || [];
    const instructions: WalkInstruction[] = steps
      .filter((s: any, idx: number) => (s.distance || 0) > 2 || idx === steps.length - 1)
      .map((s: any) => {
        const rawCoords = Array.isArray(s.geometry?.coordinates) ? s.geometry.coordinates : [];
        const stepPath: Array<[number, number]> | undefined =
          rawCoords.length >= 2
            ? rawCoords.map((c: [number, number]) => [c[1], c[0]] as [number, number])
            : undefined;
        const streetName = typeof s.name === 'string' && s.name.trim() ? s.name.trim() : undefined;
        const maneuverType = [s.maneuver?.type, s.maneuver?.modifier].filter(Boolean).join('-') || undefined;
        return {
          instruction: formatOsrmInstruction(s),
          distanceMeters: Math.round(s.distance || 0),
          durationSeconds: Math.round((s.distance || 0) / (WALK_SPEED_METERS_PER_MIN / 60)),
          ...(streetName ? { streetName } : {}),
          ...(maneuverType ? { maneuverType } : {}),
          ...(stepPath ? { pathCoordinates: stepPath } : {}),
        };
      });

    return {
      distanceMeters,
      durationMinutes,
      pathCoordinates,
      instructions,
      walkSource: 'OSRM_FOOT_LIVE',
      ...(instructions.length === 0
        ? { walkUnavailableReason: 'Pedestrian path loaded, but turn-by-turn step instructions were not returned by the routing provider.' }
        : {}),
    };
  } catch {
    return null;
  }
}

/**
 * Computes a real pedestrian street route with LRU caching.
 * Provider cascade: Valhalla OSM Pedestrian -> OSRM Foot -> Labeled Street-Grid Approximation.
 */
export async function getPedestrianWalkRoute(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
  options: { timeoutMs?: number; skipNetwork?: boolean } = {}
): Promise<PedestrianRouteResult> {
  const key = cacheKey(lat1, lon1, lat2, lon2);
  const cached = getFromCache(key);
  if (cached) return cached;

  const straightMeters = haversineMeters(lat1, lon1, lat2, lon2);
  if (straightMeters < 20) {
    const shortWalk: PedestrianRouteResult = {
      distanceMeters: Math.max(10, Math.round(straightMeters)),
      durationMinutes: 1,
      pathCoordinates: [[lat1, lon1], [lat2, lon2]],
      instructions: [{ instruction: 'Arrive directly at entrance', distanceMeters: Math.round(straightMeters), durationSeconds: 20 }],
      walkSource: 'OSM_PEDESTRIAN_LIVE',
    };
    setInCache(key, shortWalk);
    return shortWalk;
  }

  if (!options.skipNetwork) {
    const timeoutMs = options.timeoutMs ?? 2500;
    const valhalla = await queryValhallaPedestrian(lat1, lon1, lat2, lon2, timeoutMs);
    if (valhalla) {
      setInCache(key, valhalla);
      return valhalla;
    }

    const osrm = await queryOSRMFoot(lat1, lon1, lat2, lon2, timeoutMs);
    if (osrm) {
      setInCache(key, osrm);
      return osrm;
    }
  }

  const fallback = calculateStreetGridFallback(lat1, lon1, lat2, lon2);
  // Short-lived cache for fallback (don't lock offline approximation for 30 min if network recovers)
  walkCache.set(key, { result: fallback, timestamp: Date.now() - WALK_CACHE_TTL_MS + 60000 });
  return fallback;
}
