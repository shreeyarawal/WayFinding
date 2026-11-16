import { SavedCommute, NotificationLog, PushSubscriptionRecord, SavedPlace } from '@shared/types.js';
import fs from 'fs';
import path from 'path';

export interface UserSettings {
  userId: string;
  theme: 'light' | 'dark';
  units: 'miles' | 'km';
  bufferMinutesDefault: number;
  highContrast: boolean;
  reducedMotion: boolean;
  pushEnabled: boolean;
  demoMode: boolean;
}

export class MemoryAndFileStore {
  private commutes: Map<string, SavedCommute> = new Map();
  private notifications: Map<string, NotificationLog> = new Map();
  private pushSubscriptions: Map<string, PushSubscriptionRecord> = new Map();
  private settings: Map<string, UserSettings> = new Map();
  private places: Map<string, SavedPlace> = new Map();
  private storagePath: string;

  constructor(storageDir?: string) {
    this.storagePath = storageDir || path.resolve(process.cwd(), 'data');
    this.initStorage();
    this.seedDefaultData();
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
      demoMode: true,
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
      type: 'custom',
      latitude: 40.7745,
      longitude: -73.9818,
      stationId: 'A24', // 59 St - Columbus Circle
    };

    const defaultEmpire: SavedPlace = {
      id: 'place_empire_default',
      name: 'Empire State Building',
      address: '350 5th Ave, New York, NY 10118',
      type: 'custom',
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
    return commute;
  }

  public deleteCommute(id: string, userId: string): boolean {
    const commute = this.commutes.get(id);
    if (commute && commute.userId === userId) {
      this.commutes.delete(id);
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
  }

  public markNotificationRead(id: string, userId: string): boolean {
    const notif = this.notifications.get(id);
    if (notif && notif.userId === userId) {
      notif.read = true;
      return true;
    }
    return false;
  }

  // --- Push Subscriptions ---
  public savePushSubscription(sub: PushSubscriptionRecord): void {
    this.pushSubscriptions.set(sub.endpoint, sub);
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
        demoMode: true,
      };
      this.settings.set(userId, userSettings);
    }
    return userSettings;
  }

  public updateSettings(userId: string, updates: Partial<UserSettings>): UserSettings {
    const current = this.getSettings(userId);
    const updated = { ...current, ...updates };
    this.settings.set(userId, updated);
    return updated;
  }

  // --- Saved Places (Home, Work, Custom) ---
  public getSavedPlaces(userId: string): SavedPlace[] {
    return Array.from(this.places.values());
  }

  public getPlaceById(id: string, userId: string): SavedPlace | undefined {
    return this.places.get(id);
  }

  public savePlace(place: SavedPlace): SavedPlace {
    if (!place.id) {
      place.id = `place_${Date.now()}`;
    }
    this.places.set(place.id, place);
    return place;
  }

  public deletePlace(id: string, userId: string): boolean {
    return this.places.delete(id);
  }
}

export const dbStore = new MemoryAndFileStore();
