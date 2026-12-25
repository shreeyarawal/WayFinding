import { 
  StationSearchResult, 
  PlaceSearchResult,
  PlaceSearchResponse,
  Station, 
  RouteOption, 
  SavedCommute, 
  SavedPlace,
  TransitLine, 
  BusLine,
  ServiceAlert, 
  FeedStatus, 
  NotificationLog,
  NearbyTransitCandidate,
  TripPlanDetailedResponse,
  WeatherAlertsResponse,
  BusArrivalPrediction,
  BusVehiclePosition,
  DataSourceType,
  SubwayPredictionStatusLabel
} from '@shared/types.js';

const API_BASE = '/api';

export interface ApiValidationDetail {
  field?: string;
  message: string;
}

export class ApiError extends Error {
  status: number;
  details?: ApiValidationDetail[];

  constructor(message: string, status: number = 500, details?: ApiValidationDetail[]) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

/**
 * Safely executes a fetch request and parses JSON without crashing on
 * undefined responses, non-JSON error pages, HTTP 400/500 errors, or offline failures.
 */
async function requestJson<T = any>(
  url: string,
  init?: RequestInit,
  fallbackError: string = 'Request failed'
): Promise<T> {
  let res: Response | undefined;
  try {
    res = await fetch(url, init);
  } catch (err: any) {
    if (err?.name === 'AbortError') throw err;
    throw new ApiError(
      'Unable to reach the Way Finding transit server. Please ensure the server is running and try again.',
      0
    );
  }

  if (!res) {
    throw new ApiError('No response received from server.', 500);
  }

  let data: any = null;
  let rawText = '';
  try {
    rawText = await res.text();
    if (rawText && rawText.trim().length > 0) {
      data = JSON.parse(rawText);
    } else {
      data = {};
    }
  } catch {
    data = null;
  }

  if (!res.ok) {
    const details: ApiValidationDetail[] | undefined = Array.isArray(data?.details)
      ? data.details
      : undefined;
    const detailMsg = details
      ? details.map((d) => d?.message).filter(Boolean).join(' ')
      : '';
    const msg =
      (data && typeof data.error === 'string' && data.error.trim()) ||
      detailMsg ||
      (data && typeof data.message === 'string' && data.message.trim()) ||
      (res.status >= 500
        ? `Server error (HTTP ${res.status}). Please try again in a moment.`
        : `${fallbackError} (HTTP ${res.status})`);
    throw new ApiError(msg, res.status, details);
  }

  if (data === null || typeof data !== 'object') {
    throw new ApiError('Received an invalid response format from the server.', res.status);
  }

  return data as T;
}

export const api = {
  // Places & Unified Geocoder (Home, Work, Addresses, Landmarks, Stations, Buses)
  searchPlacesDetailed: async (
    query: string,
    limit: number = 8,
    signal?: AbortSignal,
    options?: { focusLat?: number; focusLon?: number; borough?: string }
  ): Promise<PlaceSearchResponse> => {
    const params = new URLSearchParams({
      q: query,
      limit: String(limit),
    });
    if (options?.focusLat !== undefined && options?.focusLon !== undefined) {
      params.set('focusLat', String(options.focusLat));
      params.set('focusLon', String(options.focusLon));
    }
    if (options?.borough) {
      params.set('borough', options.borough);
    }
    const data = await requestJson<PlaceSearchResponse>(
      `${API_BASE}/places/search?${params.toString()}`,
      { signal },
      'Failed to search places'
    );
    return {
      results: Array.isArray(data.results) ? data.results : [],
      providerError: data.providerError,
    };
  },

  searchPlaces: async (
    query: string,
    limit: number = 8,
    signal?: AbortSignal,
    options?: { focusLat?: number; focusLon?: number; borough?: string }
  ): Promise<PlaceSearchResult[]> => {
    const params = new URLSearchParams({
      q: query,
      limit: String(limit),
    });
    if (options?.focusLat !== undefined && options?.focusLon !== undefined) {
      params.set('focusLat', String(options.focusLat));
      params.set('focusLon', String(options.focusLon));
    }
    if (options?.borough) {
      params.set('borough', options.borough);
    }
    const data = await requestJson<PlaceSearchResponse>(
      `${API_BASE}/places/search?${params.toString()}`,
      { signal },
      'Failed to search places'
    );
    return Array.isArray(data.results) ? data.results : [];
  },

  reverseGeocode: async (lat: number, lon: number): Promise<PlaceSearchResult> => {
    const data = await requestJson<{ place: PlaceSearchResult }>(
      `${API_BASE}/places/reverse?lat=${lat}&lon=${lon}`,
      undefined,
      'Failed to resolve current location'
    );
    return data.place;
  },

  getNearbyTransit: async (
    lat: number,
    lon: number,
    accessibleOnly: boolean = false
  ): Promise<{ stations: NearbyTransitCandidate[]; busStops: NearbyTransitCandidate[] }> => {
    return await requestJson<{ stations: NearbyTransitCandidate[]; busStops: NearbyTransitCandidate[] }>(
      `${API_BASE}/stations/nearby?lat=${lat}&lon=${lon}&accessibleOnly=${accessibleOnly}`,
      undefined,
      'Failed to find nearby stations'
    );
  },

  getSavedPlaces: async (): Promise<SavedPlace[]> => {
    const data = await requestJson<{ places: SavedPlace[] }>(
      `${API_BASE}/places`,
      undefined,
      'Failed to fetch saved places'
    );
    return Array.isArray(data.places) ? data.places : [];
  },

  createSavedPlace: async (place: Partial<SavedPlace>): Promise<SavedPlace> => {
    const data = await requestJson<{ place: SavedPlace }>(
      `${API_BASE}/places`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(place),
      },
      'Failed to create place'
    );
    return data.place;
  },

  updateSavedPlace: async (id: string, place: Partial<SavedPlace>): Promise<SavedPlace> => {
    const data = await requestJson<{ place: SavedPlace }>(
      `${API_BASE}/places/${id}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(place),
      },
      'Failed to update place'
    );
    return data.place;
  },

  deleteSavedPlace: async (id: string): Promise<void> => {
    await requestJson(`${API_BASE}/places/${id}`, { method: 'DELETE' }, 'Failed to delete place');
  },

  // Stations & Autocomplete
  searchStations: async (query: string): Promise<StationSearchResult[]> => {
    const data = await requestJson<{ results: StationSearchResult[] }>(
      `${API_BASE}/stations/search?q=${encodeURIComponent(query)}`,
      undefined,
      'Failed to search stations'
    );
    return Array.isArray(data.results) ? data.results : [];
  },

  getAllStations: async (): Promise<Station[]> => {
    const data = await requestJson<{ stations: Station[] }>(
      `${API_BASE}/stations`,
      undefined,
      'Failed to fetch stations'
    );
    return Array.isArray(data.stations) ? data.stations : [];
  },

  getStationArrivalsDetailed: async (stationId: string): Promise<{
    stationId: string;
    arrivals: any[];
    statusLabel: SubwayPredictionStatusLabel;
    dataSource: DataSourceType;
    feedTimestamp?: string;
    lastChecked: string;
    feedErrors?: string[];
  }> => {
    return await requestJson(
      `${API_BASE}/stations/${encodeURIComponent(stationId)}/arrivals`,
      undefined,
      'Failed to fetch station arrivals'
    );
  },

  getStationArrivals: async (stationId: string) => {
    const data = await requestJson<{ arrivals: any[] }>(
      `${API_BASE}/stations/${encodeURIComponent(stationId)}/arrivals`,
      undefined,
      'Failed to fetch station arrivals'
    );
    return Array.isArray(data.arrivals) ? data.arrivals : [];
  },

  getBusStopArrivals: async (stopId: string, lineId?: string): Promise<{
    arrivals: BusArrivalPrediction[];
    statusLabel: SubwayPredictionStatusLabel;
    dataSource: DataSourceType;
    feedTimestamp?: string;
    lastChecked: string;
  }> => {
    const params = lineId ? `?lineId=${encodeURIComponent(lineId)}` : '';
    return await requestJson(
      `${API_BASE}/transit/stops/${encodeURIComponent(stopId)}/arrivals${params}`,
      undefined,
      'Failed to fetch bus stop arrivals'
    );
  },

  getBusVehicles: async (lineId: string): Promise<{
    vehicles: BusVehiclePosition[];
    feedTimestamp?: string;
    isStale: boolean;
  }> => {
    return await requestJson(
      `${API_BASE}/transit/buses/${encodeURIComponent(lineId)}/vehicles`,
      undefined,
      'Failed to fetch bus vehicle positions'
    );
  },

  // Trip Planning
  planTrip: async (payload: {
    originStationId?: string;
    originCoordinates?: { latitude: number; longitude: number };
    originName: string;
    destinationStationId?: string;
    destinationCoordinates?: { latitude: number; longitude: number };
    destinationName: string;
    preferredOriginStationId?: string;
    preferredDestinationStationId?: string;
    accessibleOnly?: boolean;
    targetArrivalTime?: string;
    departureTime?: string;
    safetyBufferMinutes?: number;
    mode: 'arrive_by' | 'leave_now';
    preferredModes?: ('subway' | 'bus' | 'walk')[];
  }): Promise<RouteOption[]> => {
    const data = await requestJson<{ routes: RouteOption[] }>(
      `${API_BASE}/trips/plan`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      'Failed to plan trip'
    );
    return Array.isArray(data.routes) ? data.routes : [];
  },

  planTripDetailed: async (payload: {
    originStationId?: string;
    originCoordinates?: { latitude: number; longitude: number };
    originName: string;
    destinationStationId?: string;
    destinationCoordinates?: { latitude: number; longitude: number };
    destinationName: string;
    preferredOriginStationId?: string;
    preferredDestinationStationId?: string;
    accessibleOnly?: boolean;
    targetArrivalTime?: string;
    departureTime?: string;
    safetyBufferMinutes?: number;
    mode: 'arrive_by' | 'leave_now';
    preferredModes?: ('subway' | 'bus' | 'walk')[];
  }): Promise<TripPlanDetailedResponse> => {
    return await requestJson<TripPlanDetailedResponse>(
      `${API_BASE}/trips/plan`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      'Failed to plan trip'
    );
  },

  // Saved Commutes
  getCommutes: async (): Promise<SavedCommute[]> => {
    const data = await requestJson<{ commutes: SavedCommute[] }>(
      `${API_BASE}/commutes`,
      undefined,
      'Failed to fetch commutes'
    );
    return Array.isArray(data.commutes) ? data.commutes : [];
  },

  getNextCommute: async (): Promise<SavedCommute | null> => {
    const data = await requestJson<{ nextCommute: SavedCommute | null }>(
      `${API_BASE}/commutes/next`,
      undefined,
      'Failed to fetch next commute'
    );
    return data.nextCommute ?? null;
  },

  createCommute: async (commute: Partial<SavedCommute>): Promise<SavedCommute> => {
    const data = await requestJson<{ commute: SavedCommute }>(
      `${API_BASE}/commutes`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(commute),
      },
      'Failed to create commute'
    );
    if (!data?.commute) {
      throw new ApiError('Commute saved without valid commute details returned.', 500);
    }
    return data.commute;
  },

  updateCommute: async (id: string, commute: Partial<SavedCommute>): Promise<SavedCommute> => {
    const data = await requestJson<{ commute: SavedCommute }>(
      `${API_BASE}/commutes/${encodeURIComponent(id)}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(commute),
      },
      'Failed to update commute'
    );
    if (!data?.commute) {
      throw new ApiError('Commute updated without valid commute details returned.', 500);
    }
    return data.commute;
  },

  toggleCommute: async (id: string): Promise<SavedCommute> => {
    const data = await requestJson<{ commute: SavedCommute }>(
      `${API_BASE}/commutes/${encodeURIComponent(id)}/toggle`,
      {
        method: 'POST',
      },
      'Failed to toggle commute'
    );
    return data.commute;
  },

  deleteCommute: async (id: string): Promise<void> => {
    await requestJson(
      `${API_BASE}/commutes/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      'Failed to delete commute'
    );
  },

  // Transit Feeds & Alerts
  getTransitLines: async (): Promise<TransitLine[]> => {
    const data = await requestJson<{ lines: TransitLine[] }>(
      `${API_BASE}/transit/lines`,
      undefined,
      'Failed to fetch transit lines'
    );
    return Array.isArray(data.lines) ? data.lines : [];
  },

  getBusLines: async (): Promise<BusLine[]> => {
    const data = await requestJson<{ busLines: BusLine[] }>(
      `${API_BASE}/transit/buses`,
      undefined,
      'Failed to fetch bus lines'
    );
    return Array.isArray(data.busLines) ? data.busLines : [];
  },

  getAlerts: async (): Promise<ServiceAlert[]> => {
    const data = await requestJson<{ alerts: ServiceAlert[] }>(
      `${API_BASE}/transit/alerts`,
      undefined,
      'Failed to fetch service alerts'
    );
    return Array.isArray(data.alerts) ? data.alerts : [];
  },

  getFeedStatus: async (): Promise<FeedStatus[]> => {
    const data = await requestJson<{ statuses: FeedStatus[] }>(
      `${API_BASE}/transit/feed-status`,
      undefined,
      'Failed to fetch feed status'
    );
    return Array.isArray(data.statuses) ? data.statuses : [];
  },

  // Notifications
  getNotifications: async (): Promise<NotificationLog[]> => {
    const data = await requestJson<{ notifications: NotificationLog[] }>(
      `${API_BASE}/notifications`,
      undefined,
      'Failed to fetch notifications'
    );
    return Array.isArray(data.notifications) ? data.notifications : [];
  },

  markNotificationRead: async (id: string): Promise<void> => {
    await requestJson(`${API_BASE}/notifications/${encodeURIComponent(id)}/read`, { method: 'POST' });
  },

  // Settings & Simulation
  getSettings: async () => {
    const data = await requestJson<{ settings: any }>(
      `${API_BASE}/settings`,
      undefined,
      'Failed to fetch settings'
    );
    return data.settings;
  },

  updateSettings: async (settings: any) => {
    const data = await requestJson<{ settings: any }>(
      `${API_BASE}/settings`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      },
      'Failed to update settings'
    );
    return data.settings;
  },

  simulateDisruption: async (payload: { lineId: string; reason: string; delayMinutes: number }) => {
    return await requestJson(
      `${API_BASE}/simulate/disruption`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      'Failed to simulate disruption'
    );
  },

  simulateResolve: async () => {
    return await requestJson(
      `${API_BASE}/simulate/resolve`,
      { method: 'POST' },
      'Failed to resolve disruption'
    );
  },

  // Weather & Commute Alerts
  getWeatherAlerts: async (): Promise<WeatherAlertsResponse> => {
    return await requestJson<WeatherAlertsResponse>(
      `${API_BASE}/weather`,
      undefined,
      'Failed to fetch weather conditions'
    );
  },

  simulateSnowAdvisory: async (): Promise<{ success: boolean; weather: WeatherAlertsResponse }> => {
    return await requestJson<{ success: boolean; weather: WeatherAlertsResponse }>(
      `${API_BASE}/simulate/weather`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'SNOW_ADVISORY' }),
      },
      'Failed to simulate weather advisory'
    );
  },

  clearSimulatedWeather: async (): Promise<void> => {
    await requestJson(
      `${API_BASE}/simulate/weather/resolve`,
      { method: 'POST' },
      'Failed to clear simulated weather'
    );
  },
};
