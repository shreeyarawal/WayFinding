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

    // Seed realistic NYC commute: Upper Manhattan (116 St Columbia) -> Grand Central - 42 St
    const commute1: SavedCommute = {
      id: 'commute_work_1',
      userId: defaultUserId,
      label: 'Work (Grand Central)',
      origin: {
        id: 'place_home',
        name: 'Upper West Side / Columbia (116 St)',
        stationId: '117',
        latitude: 40.807722,
        longitude: -73.964110,
      },
      destination: {
        id: 'place_work',
        name: 'Grand Central - 42 St',
        stationId: '631',
        latitude: 40.751776,
        longitude: -73.976848,
      },
      schedule: {
        isRecurring: true,
        daysOfWeek: [1, 2, 3, 4, 5], // Mon - Fri
        targetArrivalTime: '09:00',
        safetyBufferMinutes: 15,
      },
      preferredModes: ['subway', 'walk'],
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
}

export const dbStore = new MemoryAndFileStore();
