import { Router } from 'express';
import { z } from 'zod';
import { stationTrie } from '../transit/autocomplete.js';
import { transitRouter } from '../routing/router.js';
import { dbStore } from '../db/store.js';
import { mtaFeedClient } from '../transit/feedClient.js';
import { busFeedClient } from '../transit/busFeedClient.js';
import { weatherService } from '../weather/weatherService.js';
import { commuteMonitorService } from '../monitoring/monitor.js';
import { recurrenceEngine } from '../schedules/recurrence.js';
import { SavedCommute, ServiceAlert, SavedPlace } from '@shared/types.js';
import { normalizePlaceType } from '../../shared/placeCategories.js';
import {
  searchAllPlaces,
  searchAllPlacesDetailed,
  reverseGeocodeCoords,
  findNearbyTransitOptions,
} from '../transit/places.js';
import { NYC_BUS_LINES } from '../transit/buses.js';

export const apiRouter = Router();
const CURRENT_USER_ID = 'user_default';

// Align feed & weather demo flags with persisted settings immediately on startup
const initialSettings = dbStore.getSettings(CURRENT_USER_ID);
mtaFeedClient.setDemoMode(Boolean(initialSettings.demoMode));
weatherService.setDemoMode(Boolean(initialSettings.demoMode));

const NYC_LAT_MIN = 40.4;
const NYC_LAT_MAX = 41.0;
const NYC_LON_MIN = -74.35;
const NYC_LON_MAX = -73.65;

function isValidNycCoordinate(lat: unknown, lon: unknown): lat is number {
  return (
    typeof lat === 'number' &&
    typeof lon === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= NYC_LAT_MIN &&
    lat <= NYC_LAT_MAX &&
    lon >= NYC_LON_MIN &&
    lon <= NYC_LON_MAX
  );
}

function approxDistanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

const CommuteEndpointSchema = z.object({
  id: z.string().trim().optional(),
  placeId: z.string().trim().optional(),
  name: z.string().trim().optional(),
  address: z.string().trim().optional(),
  neighborhood: z.string().trim().optional(),
  borough: z.string().trim().optional(),
  stationId: z.string().trim().optional(),
  type: z.string().trim().optional(),
  icon: z.string().trim().optional(),
  latitude: z.coerce.number().optional(),
  longitude: z.coerce.number().optional(),
});

const CommuteScheduleSchema = z
  .object({
    isRecurring: z.boolean(),
    daysOfWeek: z.array(z.number().int().min(0).max(6)).default([]),
    oneTimeDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'One-time date must use YYYY-MM-DD format.')
      .optional(),
    targetArrivalTime: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Arrival time must be in 24-hour HH:mm format (e.g., 09:00).'),
    safetyBufferMinutes: z.coerce
      .number()
      .int('Safety buffer must be a whole number of minutes.')
      .min(0, 'Safety buffer cannot be negative.')
      .max(120, 'Safety buffer cannot exceed 120 minutes.'),
  })
  .superRefine((sched, ctx) => {
    if (sched.isRecurring && sched.daysOfWeek.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['daysOfWeek'],
        message: 'Select at least one recurring day of the week.',
      });
    }
  });

const CommutePayloadSchema = z.object({
  label: z.string().trim().min(1, 'Commute name is required.').max(100, 'Commute name is too long.').optional(),
  originPlaceId: z.string().trim().optional(),
  destinationPlaceId: z.string().trim().optional(),
  origin: CommuteEndpointSchema,
  destination: CommuteEndpointSchema,
  schedule: CommuteScheduleSchema,
  preferredModes: z
    .array(z.enum(['subway', 'bus', 'walk']))
    .min(1, 'Select at least one allowed transportation mode.')
    .default(['subway', 'walk']),
  notificationsEnabled: z.boolean().default(true),
  isActive: z.boolean().optional(),
});

async function resolveCommuteEndpoint(
  rawEndpoint: z.infer<typeof CommuteEndpointSchema>,
  explicitPlaceId: string | undefined,
  savedPlaces: SavedPlace[],
  roleLabel: 'Origin' | 'Destination'
): Promise<{ place?: SavedPlace; error?: string }> {
  const candidateId = explicitPlaceId || rawEndpoint.placeId || rawEndpoint.id;

  // 1. Direct match by persisted saved-place ID (use stored coordinates without re-geocoding)
  if (candidateId) {
    const storedById = savedPlaces.find((p) => p.id === candidateId);
    if (storedById && isValidNycCoordinate(storedById.latitude, storedById.longitude)) {
      return { place: { ...storedById } };
    }
  }

  const rawLat = rawEndpoint.latitude;
  const rawLon = rawEndpoint.longitude;
  const hasExplicitCoords =
    typeof rawLat === 'number' &&
    typeof rawLon === 'number' &&
    isValidNycCoordinate(rawLat, rawLon);

  // 2. Match saved place by display name or address when coordinates were omitted or match stored place
  const trimmedName = (rawEndpoint.name || '').trim();
  const normalizedName = trimmedName.toLowerCase();
  if (normalizedName) {
    const storedByName = savedPlaces.find(
      (p) =>
        p.name.trim().toLowerCase() === normalizedName ||
        (p.address && p.address.trim().toLowerCase() === normalizedName)
    );
    if (
      storedByName &&
      isValidNycCoordinate(storedByName.latitude, storedByName.longitude) &&
      (!hasExplicitCoords ||
        approxDistanceMeters(rawLat, rawLon, storedByName.latitude, storedByName.longitude) < 100)
    ) {
      return { place: { ...storedByName } };
    }
  }

  if (!trimmedName) {
    return { error: `${roleLabel} location is required.` };
  }

  // 3. Explicit coordinates already validated (from autocomplete or station picker)
  if (hasExplicitCoords) {
    return {
      place: {
        id: candidateId || `${roleLabel.toLowerCase()}_${Date.now()}`,
        name: trimmedName,
        address: rawEndpoint.address,
        neighborhood: rawEndpoint.neighborhood,
        borough: rawEndpoint.borough,
        stationId: rawEndpoint.stationId,
        latitude: rawLat,
        longitude: rawLon,
        type: normalizePlaceType(rawEndpoint.type, trimmedName),
      },
    };
  }

  // 4. Fallback server lookup only when coordinates were not provided
  const candidates = await searchAllPlaces(trimmedName, savedPlaces, 1);
  const top = candidates[0];
  if (top && isValidNycCoordinate(top.latitude, top.longitude)) {
    return {
      place: {
        id: candidateId || top.id || `${roleLabel.toLowerCase()}_${Date.now()}`,
        name: rawEndpoint.name || top.name,
        address: rawEndpoint.address || top.address,
        neighborhood: top.neighborhood,
        borough: top.borough,
        stationId: rawEndpoint.stationId || top.stationId,
        latitude: top.latitude,
        longitude: top.longitude,
        type: normalizePlaceType(rawEndpoint.type || top.suggestedPlaceType || top.type, trimmedName),
      },
    };
  }

  return {
    error: `${roleLabel} "${trimmedName}" is missing valid NYC coordinates. Please select a location from suggestions.`,
  };
}

// --- PLACES & UNIFIED AUTOCOMPLETE (Home, Work, Addresses, Landmarks, Stations, Buses) ---
apiRouter.get('/places/search', async (req, res) => {
  const query = (req.query.q as string) || '';
  const limit = Math.min(20, Math.max(1, parseInt(req.query.limit as string) || 8));
  const focusLatRaw = parseFloat(req.query.focusLat as string);
  const focusLonRaw = parseFloat(req.query.focusLon as string);
  const borough = typeof req.query.borough === 'string' && req.query.borough.trim()
    ? req.query.borough.trim()
    : undefined;

  const hasValidFocus = isValidNycCoordinate(focusLatRaw, focusLonRaw);
  const searchOptions =
    hasValidFocus || borough
      ? {
          ...(hasValidFocus ? { focusLat: focusLatRaw, focusLon: focusLonRaw } : {}),
          ...(borough ? { borough } : {}),
        }
      : undefined;

  const userPlaces = dbStore.getSavedPlaces(CURRENT_USER_ID);
  try {
    const detailed = await searchAllPlacesDetailed(query, userPlaces, limit, searchOptions);
    res.json(detailed);
  } catch (err: any) {
    console.error('[API] Places search error:', err);
    res.status(503).json({
      results: [],
      providerError: 'Location search service is temporarily unavailable. Please try again.',
    });
  }
});

apiRouter.get('/places/reverse', async (req, res) => {
  const lat = parseFloat(req.query.lat as string);
  const lon = parseFloat(req.query.lon as string);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return res.status(400).json({ error: 'Valid lat and lon coordinates are required.' });
  }
  try {
    const place = await reverseGeocodeCoords(lat, lon);
    res.json({ place });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

apiRouter.get('/places', (_req, res) => {
  const places = dbStore.getSavedPlaces(CURRENT_USER_ID);
  res.json({ places });
});

apiRouter.post('/places', async (req, res) => {
  try {
    const { name, address, type = 'other', latitude, longitude, stationId, neighborhood, borough } = req.body;
    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'Place name is required.' });
    }
    if (!address || !String(address).trim()) {
      return res.status(400).json({ error: 'Please search and select a valid address or landmark.' });
    }

    let lat = Number(latitude);
    let lon = Number(longitude);
    let resolvedAddress = String(address).trim();
    let resolvedNeighborhood = neighborhood;
    let resolvedBorough = borough;
    let resolvedStationId = stationId;

    // Never silently accept missing/fake coordinates — resolve explicitly or reject 400
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      const matches = await searchAllPlaces(resolvedAddress, [], 3);
      const best = matches.find(m => m.type !== 'saved_place');
      if (!best) {
        return res.status(400).json({
          error: `Could not verify location "${resolvedAddress}". Please choose an option from autocomplete.`,
        });
      }
      lat = best.latitude;
      lon = best.longitude;
      resolvedAddress = best.address ? best.address.split(' · ~')[0].trim() : best.name;
      resolvedNeighborhood = resolvedNeighborhood || best.neighborhood;
      resolvedBorough = resolvedBorough || best.borough;
      resolvedStationId = resolvedStationId || best.stationId;
    }

    if (lat < 40.4 || lat > 41.0 || lon < -74.35 || lon > -73.65) {
      return res.status(400).json({ error: 'Saved location coordinates must be within the NYC metro area.' });
    }

    const newPlace: SavedPlace = {
      id: `place_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: String(name).trim(),
      address: resolvedAddress,
      neighborhood: resolvedNeighborhood,
      borough: resolvedBorough,
      type: normalizePlaceType(type, name),
      latitude: lat,
      longitude: lon,
      stationId: resolvedStationId,
    };

    const saved = dbStore.savePlace(newPlace);
    res.status(201).json({ place: saved });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

apiRouter.put('/places/:id', async (req, res) => {
  try {
    const existing = dbStore.getPlaceById(req.params.id, CURRENT_USER_ID);
    if (!existing) {
      return res.status(404).json({ error: 'Place not found' });
    }

    const incoming = req.body || {};
    const nextName = incoming.name !== undefined ? String(incoming.name).trim() : existing.name;
    const nextAddress = incoming.address !== undefined ? String(incoming.address).trim() : existing.address;
    if (!nextName) {
      return res.status(400).json({ error: 'Place name is required.' });
    }
    if (!nextAddress) {
      return res.status(400).json({ error: 'Place address is required.' });
    }

    let lat = incoming.latitude !== undefined ? Number(incoming.latitude) : existing.latitude;
    let lon = incoming.longitude !== undefined ? Number(incoming.longitude) : existing.longitude;
    let nextStationId = incoming.stationId !== undefined ? incoming.stationId : existing.stationId;
    let nextNeighborhood = incoming.neighborhood !== undefined ? incoming.neighborhood : existing.neighborhood;
    let nextBorough = incoming.borough !== undefined ? incoming.borough : existing.borough;

    // If address changed without explicit new coordinates, verify via search or reject
    const addressChanged = nextAddress !== existing.address;
    if (addressChanged && (incoming.latitude === undefined || incoming.longitude === undefined)) {
      const matches = await searchAllPlaces(nextAddress, [], 3);
      const best = matches.find(m => m.type !== 'saved_place');
      if (!best) {
        return res.status(400).json({
          error: `Could not verify updated address "${nextAddress}". Please select a location from suggestions.`,
        });
      }
      lat = best.latitude;
      lon = best.longitude;
      nextStationId = best.stationId;
      nextNeighborhood = best.neighborhood;
      nextBorough = best.borough;
    }

    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < 40.4 || lat > 41.0 || lon < -74.35 || lon > -73.65) {
      return res.status(400).json({ error: 'Valid NYC coordinates are required.' });
    }

    const coordsChanged =
      Math.abs(lat - existing.latitude) > 0.0001 || Math.abs(lon - existing.longitude) > 0.0001;

    // Clear stale default stationId if user moved the place to new coordinates without explicit station selection
    if (coordsChanged && incoming.stationId === undefined && nextStationId === existing.stationId) {
      nextStationId = undefined;
    }

    const updated: SavedPlace = {
      ...existing,
      name: nextName,
      address: nextAddress,
      neighborhood: nextNeighborhood,
      borough: nextBorough,
      latitude: lat,
      longitude: lon,
      stationId: nextStationId,
      type: normalizePlaceType(incoming.type || existing.type, nextName),
      id: existing.id,
    };

    dbStore.savePlace(updated);

    // Recalculate any dependent saved commutes / smart alarms when coordinates or location changed
    const dependentCommutes = dbStore.syncCommutesForUpdatedPlace(updated, existing);
    for (const commute of dependentCommutes) {
      commute.lastEvaluation = await commuteMonitorService.evaluateCommute(commute);
      dbStore.saveCommute(commute);
    }
    if (dependentCommutes.length > 0) {
      await commuteMonitorService.refreshAllMonitoredCommutes();
    }

    res.json({ place: updated, updatedCommutesCount: dependentCommutes.length });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

apiRouter.delete('/places/:id', (req, res) => {
  const success = dbStore.deletePlace(req.params.id, CURRENT_USER_ID);
  if (!success) {
    return res.status(404).json({ error: 'Place not found' });
  }
  res.json({ success: true });
});

// --- STATIONS & AUTOCOMPLETE ---
apiRouter.get('/stations/nearby', async (req, res) => {
  const lat = parseFloat(req.query.lat as string);
  const lon = parseFloat(req.query.lon as string);
  const accessibleOnly = req.query.accessibleOnly === 'true';
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return res.status(400).json({ error: 'Valid lat and lon query parameters are required.' });
  }
  try {
    const nearby = await findNearbyTransitOptions(lat, lon, {
      stationLimit: 4,
      busLimit: 4,
      accessibleOnly,
    });
    res.json(nearby);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

apiRouter.get('/stations/search', (req, res) => {
  const query = (req.query.q as string) || '';
  const limit = parseInt(req.query.limit as string) || 8;
  const results = stationTrie.search(query, limit);
  res.json({ results });
});

apiRouter.get('/stations', (_req, res) => {
  const stations = stationTrie.getAllStations();
  res.json({ stations });
});

apiRouter.get('/stations/:id', (req, res) => {
  const station = stationTrie.getStationById(req.params.id);
  if (!station) {
    return res.status(404).json({ error: 'Station not found' });
  }
  res.json({ station });
});

apiRouter.get('/stations/:id/arrivals', async (req, res) => {
  try {
    const detailed = await mtaFeedClient.getStationArrivalsDetailed(req.params.id);
    res.json(detailed);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// --- TRIP PLANNING ---
apiRouter.post('/trips/plan', async (req, res) => {
  try {
    const {
      originStationId,
      originName,
      destinationStationId,
      destinationName,
      preferredOriginStationId,
      preferredDestinationStationId,
      accessibleOnly,
      targetArrivalTime,
      departureTime,
      safetyBufferMinutes,
      mode,
    } = req.body;

    if (!originName || !destinationName) {
      return res.status(400).json({ error: 'Origin and destination are required.' });
    }

    const detailed = await transitRouter.planTripDetailed({
      originStationId,
      originName,
      originCoordinates: req.body.originCoordinates,
      destinationStationId,
      destinationName,
      destinationCoordinates: req.body.destinationCoordinates,
      preferredOriginStationId,
      preferredDestinationStationId,
      accessibleOnly: Boolean(accessibleOnly),
      targetArrivalTime,
      departureTime,
      safetyBufferMinutes: Number(safetyBufferMinutes) || 10,
      mode: mode || 'arrive_by',
      preferredModes: req.body.preferredModes,
    });

    res.json(detailed);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// --- BUSES (STATIC + LIVE GTFS-RT) ---
apiRouter.get('/transit/buses', async (_req, res) => {
  try {
    const baseBusLines = NYC_BUS_LINES.map(({ directions: _dirs, ...rest }) => ({
      ...rest,
      stops: rest.stops.slice(0, 30),
    }));
    const busLines = await busFeedClient.getBusLinesWithLiveStatus(baseBusLines);
    res.json({ busLines });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

apiRouter.get('/transit/stops/:stopId/arrivals', async (req, res) => {
  try {
    const lineId = typeof req.query.lineId === 'string' ? req.query.lineId : undefined;
    const detailed = await busFeedClient.getStopArrivals(req.params.stopId, lineId);
    res.json(detailed);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

apiRouter.get('/transit/buses/:lineId/vehicles', async (req, res) => {
  try {
    const data = await busFeedClient.getVehiclesForRoute(req.params.lineId);
    res.json(data);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// --- SAVED COMMUTES ---
apiRouter.get('/commutes', async (_req, res) => {
  try {
    const commutes = dbStore.getCommutes(CURRENT_USER_ID);
    const staleThreshold = process.env.VITEST ? Infinity : 60_000;
    for (const c of commutes) {
      const ageMs = c.lastEvaluation?.evaluatedAt
        ? Date.now() - new Date(c.lastEvaluation.evaluatedAt).getTime()
        : Infinity;
      if (!c.lastEvaluation || (!c.isActive ? false : ageMs > staleThreshold)) {
        c.lastEvaluation = await commuteMonitorService.evaluateCommute(c, c.lastEvaluation);
        dbStore.saveCommute(c);
      }
    }
    res.json({ commutes });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

apiRouter.get('/commutes/next', async (_req, res) => {
  try {
    const commutes = dbStore.getCommutes(CURRENT_USER_ID).filter(c => c.isActive);
    if (commutes.length === 0) {
      return res.json({ nextCommute: null });
    }

    // Pick commute with earliest upcoming scheduled occurrence
    commutes.sort(
      (a, b) =>
        recurrenceEngine.getNextOccurrence(a.schedule).targetArrivalEpoch -
        recurrenceEngine.getNextOccurrence(b.schedule).targetArrivalEpoch
    );
    const bestCommute = commutes[0];
    const ageMs = bestCommute.lastEvaluation?.evaluatedAt
      ? Date.now() - new Date(bestCommute.lastEvaluation.evaluatedAt).getTime()
      : Infinity;
    const missingWeatherSummary =
      !process.env.VITEST && bestCommute.lastEvaluation?.liveSummary?.weatherStatus?.source === 'STALE_UNAVAILABLE';

    if (!bestCommute.lastEvaluation || missingWeatherSummary || (!process.env.VITEST && ageMs > 45_000)) {
      bestCommute.lastEvaluation = await commuteMonitorService.evaluateCommute(
        bestCommute,
        bestCommute.lastEvaluation
      );
      dbStore.saveCommute(bestCommute);
    }

    res.json({ nextCommute: bestCommute });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

async function validateAndNormalizeCommutePayload(
  rawBody: unknown
): Promise<{
  data?: {
    label: string;
    origin: SavedPlace;
    destination: SavedPlace;
    schedule: SavedCommute['schedule'];
    preferredModes: ('subway' | 'bus' | 'walk')[];
    notificationsEnabled: boolean;
    isActive?: boolean;
  };
  validationError?: {
    error: string;
    details?: Array<{ field: string; message: string }>;
  };
}> {
  if (!rawBody || typeof rawBody !== 'object') {
    return { validationError: { error: 'Request body must be a JSON object.' } };
  }

  const parsed = CommutePayloadSchema.safeParse(rawBody);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => ({
      field: issue.path.join('.') || 'body',
      message: issue.message,
    }));
    return {
      validationError: {
        error: details[0]?.message || 'Invalid commute configuration.',
        details,
      },
    };
  }

  const body = parsed.data;
  const savedPlaces = dbStore.getSavedPlaces(CURRENT_USER_ID);

  const originResolved = await resolveCommuteEndpoint(
    body.origin,
    body.originPlaceId,
    savedPlaces,
    'Origin'
  );
  if (originResolved.error || !originResolved.place) {
    return {
      validationError: {
        error: originResolved.error || 'Valid origin location is required.',
        details: [{ field: 'origin', message: originResolved.error || 'Valid origin location is required.' }],
      },
    };
  }

  const destResolved = await resolveCommuteEndpoint(
    body.destination,
    body.destinationPlaceId,
    savedPlaces,
    'Destination'
  );
  if (destResolved.error || !destResolved.place) {
    return {
      validationError: {
        error: destResolved.error || 'Valid destination location is required.',
        details: [{ field: 'destination', message: destResolved.error || 'Valid destination location is required.' }],
      },
    };
  }

  const origin = originResolved.place;
  const destination = destResolved.place;

  const separationMeters = approxDistanceMeters(
    origin.latitude,
    origin.longitude,
    destination.latitude,
    destination.longitude
  );
  if (separationMeters < 50) {
    return {
      validationError: {
        error: 'Origin and destination cannot be the same location. Please choose a different destination.',
        details: [{ field: 'destination', message: 'Choose a destination at least 50 meters from your origin.' }],
      },
    };
  }

  const uniqueDays = Array.from(new Set(body.schedule.daysOfWeek)).sort((a, b) => a - b) as SavedCommute['schedule']['daysOfWeek'];
  const uniqueModes = Array.from(new Set(body.preferredModes)) as ('subway' | 'bus' | 'walk')[];
  const label = body.label || `${origin.name} → ${destination.name}`;

  return {
    data: {
      label,
      origin,
      destination,
      schedule: {
        isRecurring: body.schedule.isRecurring,
        daysOfWeek: uniqueDays,
        ...(body.schedule.oneTimeDate ? { oneTimeDate: body.schedule.oneTimeDate } : {}),
        targetArrivalTime: body.schedule.targetArrivalTime,
        safetyBufferMinutes: body.schedule.safetyBufferMinutes,
      },
      preferredModes: uniqueModes,
      notificationsEnabled: body.notificationsEnabled,
      isActive: body.isActive,
    },
  };
}

apiRouter.post('/commutes', async (req, res) => {
  try {
    const validated = await validateAndNormalizeCommutePayload(req.body);
    if (validated.validationError || !validated.data) {
      return res.status(400).json(validated.validationError);
    }

    const { label, origin, destination, schedule, preferredModes, notificationsEnabled, isActive } = validated.data;
    const now = new Date().toISOString();
    const newCommute: SavedCommute = {
      id: `commute_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      userId: CURRENT_USER_ID,
      label,
      origin,
      destination,
      schedule,
      preferredModes,
      notificationsEnabled,
      isActive: isActive ?? true,
      createdAt: now,
      updatedAt: now,
    };

    try {
      newCommute.lastEvaluation = await commuteMonitorService.evaluateCommute(newCommute);
    } catch (evalErr: any) {
      const msg = evalErr?.message || '';
      if (msg.includes('Origin and destination') && msg.includes('same')) {
        return res.status(400).json({ error: msg });
      }
      console.warn('[API] Initial commute evaluation fallback to NO_DATA:', msg);
      newCommute.lastEvaluation = commuteMonitorService.buildNoDataEvaluation(
        newCommute,
        'Saved commute. Live route calculation will refresh shortly.'
      );
    }

    dbStore.saveCommute(newCommute);
    await commuteMonitorService.refreshAllMonitoredCommutes();

    res.status(201).json({ commute: newCommute });
  } catch (err: any) {
    console.error('[API] POST /commutes failed:', err);
    res.status(500).json({ error: 'Unable to save commute due to a server error. Please try again.' });
  }
});

apiRouter.put('/commutes/:id', async (req, res) => {
  try {
    const existing = dbStore.getCommuteById(req.params.id, CURRENT_USER_ID);
    if (!existing) {
      return res.status(404).json({ error: 'Commute not found' });
    }

    const mergedBody = {
      label: req.body?.label ?? existing.label,
      originPlaceId: req.body?.originPlaceId ?? req.body?.origin?.placeId ?? req.body?.origin?.id,
      destinationPlaceId: req.body?.destinationPlaceId ?? req.body?.destination?.placeId ?? req.body?.destination?.id,
      origin: req.body?.origin ?? existing.origin,
      destination: req.body?.destination ?? existing.destination,
      schedule: req.body?.schedule ?? existing.schedule,
      preferredModes: req.body?.preferredModes ?? existing.preferredModes,
      notificationsEnabled: req.body?.notificationsEnabled ?? existing.notificationsEnabled,
      isActive: req.body?.isActive ?? existing.isActive,
    };

    const validated = await validateAndNormalizeCommutePayload(mergedBody);
    if (validated.validationError || !validated.data) {
      return res.status(400).json(validated.validationError);
    }

    const updated: SavedCommute = {
      ...existing,
      ...validated.data,
      id: existing.id,
      userId: CURRENT_USER_ID,
      updatedAt: new Date().toISOString(),
    };

    try {
      updated.lastEvaluation = await commuteMonitorService.evaluateCommute(updated);
    } catch (evalErr: any) {
      const msg = evalErr?.message || '';
      if (msg.includes('Origin and destination') && msg.includes('same')) {
        return res.status(400).json({ error: msg });
      }
      console.warn('[API] Commute update evaluation fallback to NO_DATA:', msg);
      updated.lastEvaluation = commuteMonitorService.buildNoDataEvaluation(
        updated,
        'Updated commute. Live route calculation will refresh shortly.'
      );
    }

    dbStore.saveCommute(updated);
    await commuteMonitorService.refreshAllMonitoredCommutes();

    res.json({ commute: updated });
  } catch (err: any) {
    console.error('[API] PUT /commutes/:id failed:', err);
    res.status(500).json({ error: 'Unable to update commute due to a server error. Please try again.' });
  }
});

apiRouter.post('/commutes/:id/toggle', async (req, res) => {
  try {
    const commute = dbStore.getCommuteById(req.params.id, CURRENT_USER_ID);
    if (!commute) {
      return res.status(404).json({ error: 'Commute not found' });
    }

    commute.isActive = !commute.isActive;
    dbStore.saveCommute(commute);
    await commuteMonitorService.refreshAllMonitoredCommutes();

    res.json({ commute });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

apiRouter.delete('/commutes/:id', (req, res) => {
  const success = dbStore.deleteCommute(req.params.id, CURRENT_USER_ID);
  if (!success) {
    return res.status(404).json({ error: 'Commute not found' });
  }
  commuteMonitorService.refreshAllMonitoredCommutes();
  res.json({ success: true });
});

// --- TRANSIT & LIVE FEEDS ---
apiRouter.get('/transit/lines', async (_req, res) => {
  try {
    const lines = await mtaFeedClient.getTransitLinesStatus();
    res.json({ lines });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

apiRouter.get('/transit/alerts', async (req, res) => {
  try {
    const rawMode = String(req.query.mode || 'ALL').toUpperCase();
    const modeFilter = rawMode === 'SUBWAY' || rawMode === 'BUS' ? rawMode : 'ALL';
    const alerts = await mtaFeedClient.getServiceAlerts(modeFilter);
    res.json({ alerts });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

apiRouter.get('/transit/feed-status', async (_req, res) => {
  try {
    await Promise.all([
      mtaFeedClient.refreshAllSubwayFeedStatuses(),
      busFeedClient.fetchBusFeedWithMeta('BUS_TRIP_UPDATES'),
      busFeedClient.fetchBusFeedWithMeta('BUS_VEHICLE_POSITIONS'),
    ]);
    const statuses = mtaFeedClient.getFeedStatuses();
    res.json({ statuses });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

apiRouter.get('/system/status', (_req, res) => {
  const isVercel = Boolean(process.env.VERCEL || process.env.VERCEL_ENV);
  res.json({
    persistence: dbStore.getPersistenceInfo(),
    backgroundMonitoring: {
      supported: !isVercel,
      mode: isVercel ? 'on_demand_or_cron' : 'in_process_60s_interval',
      note: isVercel
        ? 'Vercel serverless functions do not keep 24/7 background timers running; use Vercel Cron (/api/cron/monitor) or a persistent Node host for push scheduling.'
        : '60-second background monitoring sweep active in local Node process.',
    },
    busAdapter: mtaFeedClient.getBusAdapterStatus(),
    demoModeEnabled: Boolean(dbStore.getSettings(CURRENT_USER_ID).demoMode),
  });
});

apiRouter.get('/cron/monitor', async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.authorization !== `Bearer ${secret}`) {
    return res.status(401).json({ error: 'Unauthorized cron trigger.' });
  }
  await commuteMonitorService.refreshAllMonitoredCommutes();
  res.json({ success: true, refreshedAt: new Date().toISOString() });
});

apiRouter.get('/transit/bus-status', (_req, res) => {
  const status = mtaFeedClient.getBusAdapterStatus();
  res.json(status);
});

// --- NOTIFICATIONS ---
apiRouter.get('/notifications', (_req, res) => {
  const notifications = dbStore.getNotifications(CURRENT_USER_ID);
  res.json({ notifications });
});

apiRouter.post('/notifications/:id/read', (req, res) => {
  const success = dbStore.markNotificationRead(req.params.id, CURRENT_USER_ID);
  res.json({ success });
});

// --- WEATHER & COMMUTE ALERTS ---
apiRouter.get('/weather', async (_req, res) => {
  try {
    const settings = dbStore.getSettings(CURRENT_USER_ID);
    const commutes = dbStore.getCommutes(CURRENT_USER_ID);
    const weather = await weatherService.getCommuteWeatherAlerts(commutes, Boolean(settings.demoMode));
    res.json(weather);
  } catch (err: any) {
    console.error('[API] GET /weather failed:', err);
    res.status(500).json({ error: 'Unable to fetch weather conditions right now.' });
  }
});

// --- SETTINGS ---
apiRouter.get('/settings', (_req, res) => {
  const settings = dbStore.getSettings(CURRENT_USER_ID);
  res.json({ settings });
});

apiRouter.put('/settings', async (req, res) => {
  const prevDemo = Boolean(dbStore.getSettings(CURRENT_USER_ID).demoMode);
  const settings = dbStore.updateSettings(CURRENT_USER_ID, req.body);
  mtaFeedClient.setDemoMode(Boolean(settings.demoMode));
  weatherService.setDemoMode(Boolean(settings.demoMode));
  if (prevDemo && !settings.demoMode) {
    mtaFeedClient.clearSyntheticDisruptions();
    weatherService.clearSimulatedWeather();
    if (!process.env.VITEST) {
      await commuteMonitorService.refreshAllMonitoredCommutes();
    }
  }
  res.json({ settings });
});

// --- SIMULATION / TESTING HOOKS ---
apiRouter.post('/simulate/weather', (req, res) => {
  try {
    const settings = dbStore.getSettings(CURRENT_USER_ID);
    if (!settings.demoMode) {
      return res.status(400).json({
        error: 'Enable Demo Mode in Settings before simulating a snow advisory.',
      });
    }
    const commutes = dbStore.getCommutes(CURRENT_USER_ID);
    const result = weatherService.simulateSnowAdvisory(commutes, true);
    res.json({ success: true, weather: result });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Unable to simulate weather alert.' });
  }
});

apiRouter.post('/simulate/weather/resolve', (_req, res) => {
  weatherService.clearSimulatedWeather();
  res.json({ success: true });
});

// --- SIMULATION / TESTING HOOKS ---
apiRouter.post('/simulate/disruption', async (req, res) => {
  try {
    const settings = dbStore.getSettings(CURRENT_USER_ID);
    if (!settings.demoMode) {
      return res.status(400).json({
        error: 'Enable Demo Mode in Settings before simulating a transit disruption.',
      });
    }
    const { lineId = '1', reason = 'Track inspection at 96 St', delayMinutes = 15 } = req.body;

    const alert: ServiceAlert = {
      id: `sim-alert-${Date.now()}`,
      source: 'SYNTHETIC_DEMO',
      mode: 'SUBWAY',
      isSimulated: true,
      affectedLines: [lineId],
      affectedStationIds: ['120', '117', '116', '127'],
      headerText: `${lineId} Train experiencing major delays (Demo Simulation)`,
      descriptionText: `Simulated scenario: Southbound ${lineId} trains delayed approximately ${delayMinutes} minutes due to ${reason}.`,
      cause: reason,
      effect: 'SIGNIFICANT_DELAYS',
      activePeriod: {
        start: new Date().toISOString(),
      },
      lastUpdated: new Date().toISOString(),
    };

    mtaFeedClient.injectDisruption(alert);
    const affectedEvaluations = await commuteMonitorService.handleAlertUpdate(alert);

    res.json({
      success: true,
      alert,
      affectedCommutesCount: affectedEvaluations.length,
      affectedEvaluations,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

apiRouter.post('/simulate/resolve', async (_req, res) => {
  mtaFeedClient.clearSyntheticDisruptions();
  weatherService.clearSimulatedWeather();
  await commuteMonitorService.refreshAllMonitoredCommutes();
  res.json({ success: true, message: 'All disruptions and simulated alerts resolved.' });
});
