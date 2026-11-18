import { 
  StationSearchResult, 
  PlaceSearchResult,
  Station, 
  RouteOption, 
  SavedCommute, 
  SavedPlace,
  TransitLine, 
  BusLine,
  ServiceAlert, 
  FeedStatus, 
  NotificationLog 
} from '@shared/types.js';

const API_BASE = '/api';

export const api = {
  // Places & Unified Geocoder (Home, Work, Addresses, Landmarks, Stations, Buses)
  searchPlaces: async (query: string): Promise<PlaceSearchResult[]> => {
    const res = await fetch(`${API_BASE}/places/search?q=${encodeURIComponent(query)}`);
    if (!res.ok) throw new Error('Failed to search places');
    const data = await res.json();
    return data.results;
  },

  getSavedPlaces: async (): Promise<SavedPlace[]> => {
    const res = await fetch(`${API_BASE}/places`);
    if (!res.ok) throw new Error('Failed to fetch saved places');
    const data = await res.json();
    return data.places;
  },

  createSavedPlace: async (place: Partial<SavedPlace>): Promise<SavedPlace> => {
    const res = await fetch(`${API_BASE}/places`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(place),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to create place');
    return data.place;
  },

  updateSavedPlace: async (id: string, place: Partial<SavedPlace>): Promise<SavedPlace> => {
    const res = await fetch(`${API_BASE}/places/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(place),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to update place');
    return data.place;
  },

  deleteSavedPlace: async (id: string): Promise<void> => {
    const res = await fetch(`${API_BASE}/places/${id}`, { method: 'DELETE' });
    if (!res.ok) throw new Error('Failed to delete place');
  },

  // Stations & Autocomplete
  searchStations: async (query: string): Promise<StationSearchResult[]> => {
    const res = await fetch(`${API_BASE}/stations/search?q=${encodeURIComponent(query)}`);
    if (!res.ok) throw new Error('Failed to search stations');
    const data = await res.json();
    return data.results;
  },

  getAllStations: async (): Promise<Station[]> => {
    const res = await fetch(`${API_BASE}/stations`);
    if (!res.ok) throw new Error('Failed to fetch stations');
    const data = await res.json();
    return data.stations;
  },

  getStationArrivals: async (stationId: string) => {
    const res = await fetch(`${API_BASE}/stations/${stationId}/arrivals`);
    if (!res.ok) throw new Error('Failed to fetch station arrivals');
    const data = await res.json();
    return data.arrivals;
  },

  // Trip Planning
  planTrip: async (payload: {
    originStationId?: string;
    originCoordinates?: { latitude: number; longitude: number };
    originName: string;
    destinationStationId?: string;
    destinationCoordinates?: { latitude: number; longitude: number };
    destinationName: string;
    targetArrivalTime?: string;
    departureTime?: string;
    safetyBufferMinutes?: number;
    mode: 'arrive_by' | 'leave_now';
    preferredModes?: ('subway' | 'bus' | 'walk')[];
  }): Promise<RouteOption[]> => {
    const res = await fetch(`${API_BASE}/trips/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to plan trip');
    return data.routes;
  },

  // Saved Commutes
  getCommutes: async (): Promise<SavedCommute[]> => {
    const res = await fetch(`${API_BASE}/commutes`);
    if (!res.ok) throw new Error('Failed to fetch commutes');
    const data = await res.json();
    return data.commutes;
  },

  getNextCommute: async (): Promise<SavedCommute | null> => {
    const res = await fetch(`${API_BASE}/commutes/next`);
    if (!res.ok) throw new Error('Failed to fetch next commute');
    const data = await res.json();
    return data.nextCommute;
  },

  createCommute: async (commute: Partial<SavedCommute>): Promise<SavedCommute> => {
    const res = await fetch(`${API_BASE}/commutes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(commute),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to create commute');
    return data.commute;
  },

  updateCommute: async (id: string, commute: Partial<SavedCommute>): Promise<SavedCommute> => {
    const res = await fetch(`${API_BASE}/commutes/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(commute),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to update commute');
    return data.commute;
  },

  toggleCommute: async (id: string): Promise<SavedCommute> => {
    const res = await fetch(`${API_BASE}/commutes/${id}/toggle`, {
      method: 'POST',
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to toggle commute');
    return data.commute;
  },

  deleteCommute: async (id: string): Promise<void> => {
    const res = await fetch(`${API_BASE}/commutes/${id}`, {
      method: 'DELETE',
    });
    if (!res.ok) throw new Error('Failed to delete commute');
  },

  // Transit Feeds & Alerts
  getTransitLines: async (): Promise<TransitLine[]> => {
    const res = await fetch(`${API_BASE}/transit/lines`);
    if (!res.ok) throw new Error('Failed to fetch transit lines');
    const data = await res.json();
    return data.lines;
  },

  getBusLines: async (): Promise<BusLine[]> => {
    const res = await fetch(`${API_BASE}/transit/buses`);
    if (!res.ok) throw new Error('Failed to fetch bus lines');
    const data = await res.json();
    return data.busLines;
  },

  getAlerts: async (): Promise<ServiceAlert[]> => {
    const res = await fetch(`${API_BASE}/transit/alerts`);
    if (!res.ok) throw new Error('Failed to fetch service alerts');
    const data = await res.json();
    return data.alerts;
  },

  getFeedStatus: async (): Promise<FeedStatus[]> => {
    const res = await fetch(`${API_BASE}/transit/feed-status`);
    if (!res.ok) throw new Error('Failed to fetch feed status');
    const data = await res.json();
    return data.statuses;
  },

  // Notifications
  getNotifications: async (): Promise<NotificationLog[]> => {
    const res = await fetch(`${API_BASE}/notifications`);
    if (!res.ok) throw new Error('Failed to fetch notifications');
    const data = await res.json();
    return data.notifications;
  },

  markNotificationRead: async (id: string): Promise<void> => {
    await fetch(`${API_BASE}/notifications/${id}/read`, { method: 'POST' });
  },

  // Settings & Simulation
  getSettings: async () => {
    const res = await fetch(`${API_BASE}/settings`);
    if (!res.ok) throw new Error('Failed to fetch settings');
    return (await res.json()).settings;
  },

  updateSettings: async (settings: any) => {
    const res = await fetch(`${API_BASE}/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings),
    });
    return (await res.json()).settings;
  },

  simulateDisruption: async (payload: { lineId: string; reason: string; delayMinutes: number }) => {
    const res = await fetch(`${API_BASE}/simulate/disruption`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return await res.json();
  },

  simulateResolve: async () => {
    const res = await fetch(`${API_BASE}/simulate/resolve`, {
      method: 'POST',
    });
    return await res.json();
  },
};
