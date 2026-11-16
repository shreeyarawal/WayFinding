import fs from 'fs';
import path from 'path';
export class MemoryAndFileStore {
    commutes = new Map();
    notifications = new Map();
    pushSubscriptions = new Map();
    settings = new Map();
    places = new Map();
    storagePath;
    constructor(storageDir) {
        this.storagePath = storageDir || path.resolve(process.cwd(), 'data');
        this.initStorage();
        this.seedDefaultData();
    }
    initStorage() {
        try {
            if (!fs.existsSync(this.storagePath)) {
                fs.mkdirSync(this.storagePath, { recursive: true });
            }
        }
        catch (e) {
            // Storage directory may be read-only in some sandboxes; memory fallback works
        }
    }
    seedDefaultData() {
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
        const defaultHome = {
            id: 'place_home_default',
            name: 'Home',
            address: '2960 Broadway, New York, NY 10027',
            type: 'home',
            latitude: 40.807722,
            longitude: -73.964110,
            stationId: '117', // 116 St - Columbia University
        };
        const defaultWork = {
            id: 'place_work_default',
            name: 'Work',
            address: 'Grand Central Terminal, 89 E 42nd St, New York, NY 10017',
            type: 'work',
            latitude: 40.751776,
            longitude: -73.976848,
            stationId: '631', // Grand Central - 42 St
        };
        const defaultGym = {
            id: 'place_gym_default',
            name: 'Gym',
            address: '160 Columbus Ave, New York, NY 10023',
            type: 'custom',
            latitude: 40.7745,
            longitude: -73.9818,
            stationId: 'A24', // 59 St - Columbus Circle
        };
        const defaultEmpire = {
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
        const commute1 = {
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
        const commute2 = {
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
    getCommutes(userId) {
        return Array.from(this.commutes.values()).filter(c => c.userId === userId);
    }
    getCommuteById(id, userId) {
        const commute = this.commutes.get(id);
        if (commute && commute.userId === userId) {
            return commute;
        }
        return undefined;
    }
    getAllActiveCommutes() {
        return Array.from(this.commutes.values()).filter(c => c.isActive);
    }
    saveCommute(commute) {
        commute.updatedAt = new Date().toISOString();
        this.commutes.set(commute.id, commute);
        return commute;
    }
    deleteCommute(id, userId) {
        const commute = this.commutes.get(id);
        if (commute && commute.userId === userId) {
            this.commutes.delete(id);
            return true;
        }
        return false;
    }
    // --- Notification Operations ---
    getNotifications(userId) {
        return Array.from(this.notifications.values())
            .filter(n => n.userId === userId)
            .sort((a, b) => new Date(b.sentAt).getTime() - new Date(a.sentAt).getTime());
    }
    saveNotification(notification) {
        this.notifications.set(notification.id, notification);
    }
    markNotificationRead(id, userId) {
        const notif = this.notifications.get(id);
        if (notif && notif.userId === userId) {
            notif.read = true;
            return true;
        }
        return false;
    }
    // --- Push Subscriptions ---
    savePushSubscription(sub) {
        this.pushSubscriptions.set(sub.endpoint, sub);
    }
    getPushSubscriptions(userId) {
        return Array.from(this.pushSubscriptions.values()).filter(s => s.userId === userId);
    }
    // --- Settings ---
    getSettings(userId) {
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
    updateSettings(userId, updates) {
        const current = this.getSettings(userId);
        const updated = { ...current, ...updates };
        this.settings.set(userId, updated);
        return updated;
    }
    // --- Saved Places (Home, Work, Custom) ---
    getSavedPlaces(userId) {
        return Array.from(this.places.values());
    }
    getPlaceById(id, userId) {
        return this.places.get(id);
    }
    savePlace(place) {
        if (!place.id) {
            place.id = `place_${Date.now()}`;
        }
        this.places.set(place.id, place);
        return place;
    }
    deletePlace(id, userId) {
        return this.places.delete(id);
    }
}
export const dbStore = new MemoryAndFileStore();
