import { SavedCommute, NotificationLog, PushSubscriptionRecord, SavedPlace } from '@shared/types.js';
import { normalizePlaceType } from '../../shared/placeCategories.js';
import fs from 'fs';
import os from 'os';
import path from 'path';

export interface UserSettings {
  userId: string;
  theme: 'light' | 'dark';
  units: 'miles' | 'km';
  bufferMinutesDefault: number;
  highContrast: boolean;
  reducedMotion: boolean;
  pushEnabled: boolean;
  quietHoursEnabled?: boolean;
  quietHoursStart?: string; // HH:mm in America/New_York
  quietHoursEnd?: string;   // HH:mm in America/New_York
  demoMode: boolean;
}

interface PersistedState {
  version: number;
  places: SavedPlace[];
  commutes: SavedCommute[];
  settings: Array<[string, UserSettings]>;
  notifications?: NotificationLog[];
  pushSubscriptions?: PushSubscriptionRecord[];
}

export class MemoryAndFileStore {
  private commutes: Map<string, SavedCommute> = new Map();
  private notifications: Map<string, NotificationLog> = new Map();
  private pushSubscriptions: Map<string, PushSubscriptionRecord> = new Map();
  private settings: Map<string, UserSettings> = new Map();
  private places: Map<string, SavedPlace> = new Map();
  private storagePath: string;
  private persistToFile: boolean;

  constructor(storageDir?: string) {
    const isVercel = Boolean(process.env.VERCEL || process.env.VERCEL_ENV);
    this.storagePath =
      storageDir ||
      (isVercel ? path.join(os.tmpdir(), 'way-finding-data') : path.resolve(process.cwd(), 'data'));
    this.persistToFile = Boolean(storageDir) || !process.env.VITEST;
    this.initStorage();
    this.seedDefaultData();
    if (this.persistToFile) {
      this.loadFromDisk();
    }
  }

  private getStateFilePath(): string {
    return path.join(this.storagePath, 'user-store.json');
  }

  private loadFromDisk(): void {
    const file = this.getStateFilePath();
    if (!fs.existsSync(file)) return;

    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf-8')) as Partial<PersistedState>;
      let migrated = false;

      if (Array.isArray(raw.places) && raw.places.length > 0) {
        this.places.clear();
        for (const p of raw.places) {
          const normalizedType = normalizePlaceType(p.type, p.name);
          if (p.type !== normalizedType) {
            migrated = true;
          }
          this.places.set(p.id, { ...p, type: normalizedType });
        }
      }

      if (Array.isArray(raw.commutes) && raw.commutes.length > 0) {
        this.commutes.clear();
        for (const c of raw.commutes) {
          this.commutes.set(c.id, c);
        }
      }

      if (Array.isArray(raw.settings)) {
        for (const [uid, s] of raw.settings) {
          this.settings.set(uid, s);
        }
      }

      if (Array.isArray(raw.notifications)) {
        for (const n of raw.notifications) {
          if (n?.id) this.notifications.set(n.id, n);
        }
      }

      if (Array.isArray(raw.pushSubscriptions)) {
        for (const sub of raw.pushSubscriptions) {
          if (sub?.endpoint) this.pushSubscriptions.set(sub.endpoint, sub);
        }
      }

      if (migrated) {
        this.saveToDisk();
      }
    } catch (err) {
      console.warn('[Store] Failed reading user-store.json, using defaults:', err);
    }
  }

  private saveToDisk(): void {
    if (!this.persistToFile) return;
    try {
      const sortedNotifs = Array.from(this.notifications.values())
        .sort((a, b) => new Date(b.sentAt).getTime() - new Date(a.sentAt).getTime())
        .slice(0, 100);
      const payload: PersistedState = {
        version: 3,
        places: Array.from(this.places.values()),
        commutes: Array.from(this.commutes.values()),
        settings: Array.from(this.settings.entries()),
        notifications: sortedNotifs,
        pushSubscriptions: Array.from(this.pushSubscriptions.values()),
      };
      const file = this.getStateFilePath();
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf-8');
      fs.renameSync(tmp, file);
    } catch {
      // Safe fallback in read-only test sandboxes
    }
  }

  public getPersistenceInfo(): {
    mode: 'local_disk' | 'ephemeral_tmp' | 'memory_only';
    isDurable: boolean;
    storagePath: string;
    note: string;
  } {
    const isVercel = Boolean(process.env.VERCEL || process.env.VERCEL_ENV);
    if (!this.persistToFile) {
      return {
        mode: 'memory_only',
        isDurable: false,
        storagePath: this.storagePath,
        note: 'Running in isolated test memory mode.',
      };
    }
    if (isVercel) {
      return {
        mode: 'ephemeral_tmp',
        isDurable: false,
        storagePath: this.storagePath,
        note: 'Vercel serverless environment uses /tmp storage; configure a durable external database (e.g. Postgres or Redis) for permanent cloud persistence.',
      };
    }
    return {
      mode: 'local_disk',
      isDurable: true,
      storagePath: this.storagePath,
      note: 'Persisted atomically to local JSON storage on disk.',
    };
  }

  private initStorage(): void {
    try {
      if (!fs.existsSync(this.storagePath)) {
        fs.mkdirSync(this.storagePath, { recursive: true });
      }
    } catch (e) {
      // Storage directory may be read-only in some sandboxes; memory fallback works
    }
  }

  private seedDefaultData(): void {
    const defaultUserId = 'user_default';

    // Seed default settings
    this.settings.set(defaultUserId, {
      userId: defaultUserId,
      theme: 'light',
      units: 'miles',
      bufferMinutesDefault: 15,
      highContrast: false,
      reducedMotion: false,
      pushEnabled: true,
      demoMode: Boolean(process.env.VITEST),
    });

    // Seed default Home & Work places
    const defaultHome: SavedPlace = {
      id: 'place_home_default',
      name: 'Home',
      address: '2960 Broadway, New York, NY 10027',
      type: 'home',
      latitude: 40.807722,
      longitude: -73.964110,
      stationId: '117', // 116 St - Columbia University
    };

    const defaultWork: SavedPlace = {
      id: 'place_work_default',
      name: 'Work',
      address: 'Grand Central Terminal, 89 E 42nd St, New York, NY 10017',
      type: 'work',
      latitude: 40.751776,
      longitude: -73.976848,
      stationId: '631', // Grand Central - 42 St
    };

    const defaultGym: SavedPlace = {
      id: 'place_gym_default',
      name: 'Gym',
      address: '160 Columbus Ave, New York, NY 10023',
      neighborhood: 'Lincoln Square',
      borough: 'Manhattan',
      type: 'gym',
      latitude: 40.7745,
      longitude: -73.9818,
      stationId: 'A24', // 59 St - Columbus Circle
    };

    const defaultEmpire: SavedPlace = {
      id: 'place_empire_default',
      name: 'Empire State Building',
      address: '350 5th Ave, New York, NY 10118',
      neighborhood: 'Midtown South',
      borough: 'Manhattan',
      type: 'other',
      latitude: 40.748441,
      longitude: -73.985664,
      stationId: 'D17', // Herald Sq / Penn Station
    };

    this.places.set(defaultHome.id, defaultHome);
    this.places.set(defaultWork.id, defaultWork);
    this.places.set(defaultGym.id, defaultGym);
    this.places.set(defaultEmpire.id, defaultEmpire);

    // Seed realistic NYC commute: Upper Manhattan (Home) -> Midtown (Work)
    const commute1: SavedCommute = {
      id: 'commute_work_1',
      userId: defaultUserId,
      label: 'Home to Work',
      origin: defaultHome,
      destination: defaultWork,
      schedule: {
        isRecurring: true,
        daysOfWeek: [1, 2, 3, 4, 5], // Mon - Fri
        targetArrivalTime: '09:00',
        safetyBufferMinutes: 15,
      },
      preferredModes: ['subway', 'bus', 'walk'],
      notificationsEnabled: true,
      isActive: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    // Seed realistic weekend commute: Downtown Brooklyn -> Times Sq - 42 St
    const commute2: SavedCommute = {
      id: 'commute_brooklyn_2',
      userId: defaultUserId,
      label: 'Weekend Midtown Trip',
      origin: {
        id: 'place_bk',
        name: 'Atlantic Av - Barclays Ctr',
        stationId: 'R31',
        latitude: 40.684359,
        longitude: -73.977666,
      },
      destination: {
        id: 'place_times_sq',
        name: 'Times Sq - 42 St',
        stationId: '127',
        latitude: 40.75529,
        longitude: -73.987495,
      },
      schedule: {
        isRecurring: true,
        daysOfWeek: [0, 6], // Sat, Sun
        targetArrivalTime: '12:30',
        safetyBufferMinutes: 10,
      },
      preferredModes: ['subway', 'walk'],
      notificationsEnabled: true,
      isActive: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    this.commutes.set(commute1.id, commute1);
    this.commutes.set(commute2.id, commute2);
  }

  // --- Commute Operations ---
  public getCommutes(userId: string): SavedCommute[] {
    return Array.from(this.commutes.values()).filter(c => c.userId === userId);
  }

  public getCommuteById(id: string, userId: string): SavedCommute | undefined {
    const commute = this.commutes.get(id);
    if (commute && commute.userId === userId) {
      return commute;
    }
    return undefined;
  }

  public getAllActiveCommutes(): SavedCommute[] {
    return Array.from(this.commutes.values()).filter(c => c.isActive);
  }

  public saveCommute(commute: SavedCommute): SavedCommute {
    commute.updatedAt = new Date().toISOString();
    this.commutes.set(commute.id, commute);
    this.saveToDisk();
    return commute;
  }

  public deleteCommute(id: string, userId: string): boolean {
    const commute = this.commutes.get(id);
    if (commute && commute.userId === userId) {
      this.commutes.delete(id);
      this.saveToDisk();
      return true;
    }
    return false;
  }

  // --- Notification Operations ---
  public getNotifications(userId: string): NotificationLog[] {
    return Array.from(this.notifications.values())
      .filter(n => n.userId === userId)
      .sort((a, b) => new Date(b.sentAt).getTime() - new Date(a.sentAt).getTime());
  }

  public saveNotification(notification: NotificationLog): void {
    this.notifications.set(notification.id, notification);
    this.saveToDisk();
  }

  public markNotificationRead(id: string, userId: string): boolean {
    const notif = this.notifications.get(id);
    if (notif && notif.userId === userId) {
      notif.read = true;
      this.saveToDisk();
      return true;
    }
    return false;
  }

  // --- Push Subscriptions ---
  public savePushSubscription(sub: PushSubscriptionRecord): void {
    this.pushSubscriptions.set(sub.endpoint, sub);
    this.saveToDisk();
  }

  public getPushSubscriptions(userId: string): PushSubscriptionRecord[] {
    return Array.from(this.pushSubscriptions.values()).filter(s => s.userId === userId);
  }

  // --- Settings ---
  public getSettings(userId: string): UserSettings {
    let userSettings = this.settings.get(userId);
    if (!userSettings) {
      userSettings = {
        userId,
        theme: 'light',
        units: 'miles',
        bufferMinutesDefault: 15,
        highContrast: false,
        reducedMotion: false,
        pushEnabled: true,
        quietHoursEnabled: false,
        quietHoursStart: '22:00',
        quietHoursEnd: '06:30',
        demoMode: Boolean(process.env.VITEST),
      };
      this.settings.set(userId, userSettings);
    }
    return userSettings;
  }

  public updateSettings(userId: string, updates: Partial<UserSettings>): UserSettings {
    const current = this.getSettings(userId);
    const updated = { ...current, ...updates };
    this.settings.set(userId, updated);
    this.saveToDisk();
    return updated;
  }

  // --- Saved Places (Home, Work, School, Gym, Airport, Hospital, Shopping, Other) ---
  public getSavedPlaces(_userId: string): SavedPlace[] {
    return Array.from(this.places.values());
  }

  public getPlaceById(id: string, _userId: string): SavedPlace | undefined {
    return this.places.get(id);
  }

  public savePlace(place: SavedPlace): SavedPlace {
    if (!place.id) {
      place.id = `place_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    }
    const normalized: SavedPlace = {
      ...place,
      type: normalizePlaceType(place.type, place.name),
    };
    this.places.set(normalized.id, normalized);
    this.saveToDisk();
    return normalized;
  }

  public deletePlace(id: string, _userId: string): boolean {
    const deleted = this.places.delete(id);
    if (deleted) this.saveToDisk();
    return deleted;
  }

  /**
   * Synchronizes any SavedCommute whose origin or destination references an updated SavedPlace.
   * Returns all updated commutes so dependent smart alarms & ETAs can be recalculated immediately.
   */
  public syncCommutesForUpdatedPlace(updated: SavedPlace, previous?: SavedPlace): SavedCommute[] {
    const affected: SavedCommute[] = [];
    for (const c of this.commutes.values()) {
      let touched = false;
      const matchesOrigin =
        c.origin.id === updated.id ||
        (previous && c.origin.name.toLowerCase() === previous.name.toLowerCase() &&
          Math.abs(c.origin.latitude - previous.latitude) < 0.0005);

      const matchesDest =
        c.destination.id === updated.id ||
        (previous && c.destination.name.toLowerCase() === previous.name.toLowerCase() &&
          Math.abs(c.destination.latitude - previous.latitude) < 0.0005);

      if (matchesOrigin) {
        c.origin = { ...updated };
        touched = true;
      }
      if (matchesDest) {
        c.destination = { ...updated };
        touched = true;
      }
      if (touched) {
        c.updatedAt = new Date().toISOString();
        this.commutes.set(c.id, c);
        affected.push(c);
      }
    }
    if (affected.length > 0) {
      this.saveToDisk();
    }
    return affected;
  }
}

export const dbStore = new MemoryAndFileStore();
