import { Router } from 'express';
import { stationTrie } from '../transit/autocomplete.js';
import { transitRouter } from '../routing/router.js';
import { dbStore } from '../db/store.js';
import { mtaFeedClient } from '../transit/feedClient.js';
import { commuteMonitorService } from '../monitoring/monitor.js';
import { searchAllPlaces } from '../transit/places.js';
import { NYC_BUS_LINES } from '../transit/buses.js';
export const apiRouter = Router();
const CURRENT_USER_ID = 'user_default';
// --- PLACES & UNIFIED AUTOCOMPLETE (Home, Work, Addresses, Landmarks, Stations, Buses) ---
apiRouter.get('/places/search', (req, res) => {
    const query = req.query.q || '';
    const limit = parseInt(req.query.limit) || 10;
    const userPlaces = dbStore.getSavedPlaces(CURRENT_USER_ID);
    const results = searchAllPlaces(query, userPlaces, limit);
    res.json({ results });
});
apiRouter.get('/places', (_req, res) => {
    const places = dbStore.getSavedPlaces(CURRENT_USER_ID);
    res.json({ places });
});
apiRouter.post('/places', (req, res) => {
    try {
        const { name, address, type = 'custom', latitude, longitude, stationId } = req.body;
        if (!name) {
            return res.status(400).json({ error: 'Place name is required.' });
        }
        const newPlace = {
            id: `place_${Date.now()}`,
            name,
            address: address || name,
            type,
            latitude: Number(latitude) || 40.7580,
            longitude: Number(longitude) || -73.9855,
            stationId,
        };
        const saved = dbStore.savePlace(newPlace);
        res.status(201).json({ place: saved });
    }
    catch (err) {
        res.status(400).json({ error: err.message });
    }
});
apiRouter.put('/places/:id', (req, res) => {
    try {
        const existing = dbStore.getPlaceById(req.params.id, CURRENT_USER_ID);
        if (!existing) {
            return res.status(404).json({ error: 'Place not found' });
        }
        const updated = {
            ...existing,
            ...req.body,
            id: existing.id,
        };
        dbStore.savePlace(updated);
        res.json({ place: updated });
    }
    catch (err) {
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
apiRouter.get('/stations/search', (req, res) => {
    const query = req.query.q || '';
    const limit = parseInt(req.query.limit) || 8;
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
        const arrivals = await mtaFeedClient.getStationArrivals(req.params.id);
        res.json({ arrivals });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// --- TRIP PLANNING ---
apiRouter.post('/trips/plan', async (req, res) => {
    try {
        const { originStationId, originName, destinationStationId, destinationName, targetArrivalTime, departureTime, safetyBufferMinutes, mode, } = req.body;
        if (!originName || !destinationName) {
            return res.status(400).json({ error: 'Origin and destination are required.' });
        }
        const routes = await transitRouter.planTrip({
            originStationId,
            originName,
            originCoordinates: req.body.originCoordinates,
            destinationStationId,
            destinationName,
            destinationCoordinates: req.body.destinationCoordinates,
            targetArrivalTime,
            departureTime,
            safetyBufferMinutes: Number(safetyBufferMinutes) || 10,
            mode: mode || 'arrive_by',
            preferredModes: req.body.preferredModes,
        });
        res.json({ routes });
    }
    catch (err) {
        res.status(400).json({ error: err.message });
    }
});
// --- BUSES ---
apiRouter.get('/transit/buses', (_req, res) => {
    res.json({ busLines: NYC_BUS_LINES });
});
// --- SAVED COMMUTES ---
apiRouter.get('/commutes', async (_req, res) => {
    try {
        const commutes = dbStore.getCommutes(CURRENT_USER_ID);
        // Ensure all active commutes have fresh evaluations
        for (const c of commutes) {
            if (!c.lastEvaluation) {
                c.lastEvaluation = await commuteMonitorService.evaluateCommute(c);
                dbStore.saveCommute(c);
            }
        }
        res.json({ commutes });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
apiRouter.get('/commutes/next', async (_req, res) => {
    try {
        const commutes = dbStore.getCommutes(CURRENT_USER_ID).filter(c => c.isActive);
        if (commutes.length === 0) {
            return res.json({ nextCommute: null });
        }
        // Pick earliest next occurrence
        let bestCommute = commutes[0];
        if (!bestCommute.lastEvaluation) {
            bestCommute.lastEvaluation = await commuteMonitorService.evaluateCommute(bestCommute);
            dbStore.saveCommute(bestCommute);
        }
        res.json({ nextCommute: bestCommute });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
apiRouter.post('/commutes', async (req, res) => {
    try {
        const body = req.body;
        const newCommute = {
            id: `commute_${Date.now()}`,
            userId: CURRENT_USER_ID,
            label: body.label || 'Commute',
            origin: body.origin,
            destination: body.destination,
            schedule: body.schedule,
            preferredModes: body.preferredModes || ['subway', 'walk'],
            notificationsEnabled: body.notificationsEnabled ?? true,
            isActive: true,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
        };
        // Calculate initial evaluation
        newCommute.lastEvaluation = await commuteMonitorService.evaluateCommute(newCommute);
        dbStore.saveCommute(newCommute);
        await commuteMonitorService.refreshAllMonitoredCommutes();
        res.status(201).json({ commute: newCommute });
    }
    catch (err) {
        res.status(400).json({ error: err.message });
    }
});
apiRouter.put('/commutes/:id', async (req, res) => {
    try {
        const existing = dbStore.getCommuteById(req.params.id, CURRENT_USER_ID);
        if (!existing) {
            return res.status(404).json({ error: 'Commute not found' });
        }
        const updated = {
            ...existing,
            ...req.body,
            id: existing.id,
            userId: CURRENT_USER_ID,
            updatedAt: new Date().toISOString(),
        };
        updated.lastEvaluation = await commuteMonitorService.evaluateCommute(updated);
        dbStore.saveCommute(updated);
        await commuteMonitorService.refreshAllMonitoredCommutes();
        res.json({ commute: updated });
    }
    catch (err) {
        res.status(400).json({ error: err.message });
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
    }
    catch (err) {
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
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
apiRouter.get('/transit/alerts', async (_req, res) => {
    try {
        const alerts = await mtaFeedClient.getServiceAlerts();
        res.json({ alerts });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
apiRouter.get('/transit/feed-status', (_req, res) => {
    const statuses = mtaFeedClient.getFeedStatuses();
    res.json({ statuses });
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
// --- SETTINGS ---
apiRouter.get('/settings', (_req, res) => {
    const settings = dbStore.getSettings(CURRENT_USER_ID);
    res.json({ settings });
});
apiRouter.put('/settings', (req, res) => {
    const settings = dbStore.updateSettings(CURRENT_USER_ID, req.body);
    mtaFeedClient.setDemoMode(settings.demoMode);
    res.json({ settings });
});
// --- SIMULATION / TESTING HOOKS ---
apiRouter.post('/simulate/disruption', async (req, res) => {
    try {
        const { lineId = '1', reason = 'Track inspection at 96 St', delayMinutes = 15 } = req.body;
        const alert = {
            id: `sim-alert-${Date.now()}`,
            source: 'MTA_GTFS_RT',
            affectedLines: [lineId],
            affectedStationIds: ['120', '117', '116', '127'],
            headerText: `${lineId} Train experiencing major delays`,
            descriptionText: `Southbound ${lineId} trains are delayed approximately ${delayMinutes} minutes due to ${reason}.`,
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
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
apiRouter.post('/simulate/resolve', async (_req, res) => {
    mtaFeedClient.clearSyntheticDisruptions();
    await commuteMonitorService.refreshAllMonitoredCommutes();
    res.json({ success: true, message: 'All disruptions resolved.' });
});
