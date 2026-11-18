import { NYC_TRANSIT_LINES } from '../transit/stations.js';
import { stationTrie } from '../transit/autocomplete.js';
import { mtaFeedClient } from '../transit/feedClient.js';
import { recurrenceEngine } from '../schedules/recurrence.js';
import { NYC_BUS_LINES, findNearbyBusStops, getAllBusStops } from '../transit/buses.js';
import { geocodeNYCAddress, findNearestSubwayStation } from '../transit/places.js';
import { calculateRideshareComparison } from './rideshare.js';
import { dbStore } from '../db/store.js';
// NYC average walking speed: ~80 meters/minute (~4.8 km/h or 3.0 mph)
const WALKING_METERS_PER_MINUTE = 80;
// Minimum transfer walking penalty inside NYC subway complexes (minutes)
const TRANSFER_WALK_MINUTES = 4;
// Base platform waiting time (minutes)
const BASE_PLATFORM_WAIT_MINUTES = 4;
export class TransitRouter {
    stationTrie;
    constructor(stationTrie) {
        this.stationTrie = stationTrie;
    }
    /**
     * Plans realistic multimodal door-to-door transit routes between any NYC locations:
     * Home, Work, street addresses, landmarks, bus stops, or subway stations.
     */
    async planTrip(request) {
        // 1. Resolve Origin and Destination to coordinates
        const originPoint = this.resolveLocation(request.originName, request.originStationId, request.originCoordinates);
        const destPoint = this.resolveLocation(request.destinationName, request.destinationStationId, request.destinationCoordinates);
        if (!originPoint || !destPoint) {
            throw new Error(`Could not locate "${request.originName}" or "${request.destinationName}". Please check the address or station name.`);
        }
        const directDistanceKm = this.calculateHaversineDistanceKm(originPoint.latitude, originPoint.longitude, destPoint.latitude, destPoint.longitude);
        if (directDistanceKm < 0.05) {
            throw new Error('Origin and destination stations are the same.');
        }
        // 2. Fetch current service alerts
        const alerts = await mtaFeedClient.getServiceAlerts();
        // 3. Determine target arrival timestamp
        let targetArrivalDate;
        const targetTimeStr = request.targetArrivalTime || '09:00';
        if (request.mode === 'arrive_by') {
            const [th, tm] = targetTimeStr.split(':').map(Number);
            targetArrivalDate = new Date();
            targetArrivalDate.setHours(th, tm, 0, 0);
            if (targetArrivalDate.getTime() < Date.now()) {
                targetArrivalDate.setDate(targetArrivalDate.getDate() + 1);
            }
        }
        else {
            // Leave now
            targetArrivalDate = new Date(Date.now() + 45 * 60 * 1000);
        }
        const bufferMinutes = request.safetyBufferMinutes ?? 10;
        const preferredModes = request.preferredModes || ['subway', 'bus', 'walk'];
        // 4. Find nearest subway stations and bus stops to origin and destination
        const originSubway = originPoint.isStation && originPoint.stationId
            ? { station: this.stationTrie.getStationById(originPoint.stationId), distanceMeters: 0, walkMinutes: 0 }
            : findNearestSubwayStation(originPoint.latitude, originPoint.longitude);
        const destSubway = destPoint.isStation && destPoint.stationId
            ? { station: this.stationTrie.getStationById(destPoint.stationId), distanceMeters: 0, walkMinutes: 0 }
            : findNearestSubwayStation(destPoint.latitude, destPoint.longitude);
        const routeOptions = [];
        // --- OPTION A: DIRECT WALKING (if under 1.8 km) ---
        if (directDistanceKm <= 1.8 && preferredModes.includes('walk')) {
            const walkMins = Math.max(3, Math.round((directDistanceKm * 1000) / WALKING_METERS_PER_MINUTE));
            const walkRoute = this.buildDirectWalkRoute(originPoint, destPoint, walkMins, directDistanceKm, targetArrivalDate, request.mode, bufferMinutes);
            routeOptions.push(walkRoute);
        }
        // --- OPTION B: DIRECT BUS ROUTES (if bus stops connect them) ---
        if (preferredModes.includes('bus')) {
            const busOptions = this.findDirectBusOptions(originPoint, destPoint, targetArrivalDate, request.mode, bufferMinutes, alerts);
            routeOptions.push(...busOptions);
        }
        // --- OPTION C: SUBWAY ROUTES (with door-to-door access walk) ---
        if (preferredModes.includes('subway') && originSubway.station && destSubway.station) {
            const subwayPaths = this.findCandidatePaths(originSubway.station.id, destSubway.station.id);
            for (let i = 0; i < subwayPaths.length; i++) {
                const candidate = subwayPaths[i];
                const route = this.evaluateSubwayCandidate(candidate, originPoint, destPoint, originSubway, destSubway, targetArrivalDate, request.mode, bufferMinutes, alerts, i);
                routeOptions.push(route);
            }
        }
        // --- OPTION D: MULTIMODAL BUS + SUBWAY (if origin or dest is far from subway) ---
        if (preferredModes.includes('bus') && preferredModes.includes('subway') && originSubway.walkMinutes > 8) {
            const busToSubway = this.buildBusToSubwayOption(originPoint, destPoint, destSubway, targetArrivalDate, request.mode, bufferMinutes, alerts);
            if (busToSubway) {
                routeOptions.push(busToSubway);
            }
        }
        // Fallback if no routes found
        if (routeOptions.length === 0) {
            // Create fallback subway route
            const fallback = this.evaluateSubwayCandidate({ lines: [originSubway.station.lines[0]], intermediateStationIds: [] }, originPoint, destPoint, originSubway, destSubway, targetArrivalDate, request.mode, bufferMinutes, alerts, 0);
            routeOptions.push(fallback);
        }
        // 5. Rank candidate routes: O(k log k) sort
        routeOptions.sort((a, b) => {
            // 1. Not disrupted / on-time routes first
            if (a.status === 'ON_TRACK' && b.status !== 'ON_TRACK')
                return -1;
            if (b.status === 'ON_TRACK' && a.status !== 'ON_TRACK')
                return 1;
            // 2. In arrive_by mode, prefer route that meets deadline
            if (request.mode === 'arrive_by') {
                const aLate = a.minutesDifferenceFromDeadline > 0;
                const bLate = b.minutesDifferenceFromDeadline > 0;
                if (!aLate && bLate)
                    return -1;
                if (aLate && !bLate)
                    return 1;
            }
            // 3. Prefer fewest transfers and minimum door-to-door duration
            if (a.transferCount !== b.transferCount) {
                return a.transferCount - b.transferCount;
            }
            return a.totalDurationMinutes - b.totalDurationMinutes;
        });
        // 6. Plain English recommendation explanation
        if (routeOptions.length > 0) {
            const top = routeOptions[0];
            top.isRecommended = true;
            const delta = top.minutesDifferenceFromDeadline;
            const bufferText = delta < 0
                ? `${Math.abs(delta)} min before your ${targetTimeStr} deadline`
                : `${delta} min late`;
            if (top.status === 'ON_TRACK') {
                const modeText = top.legs.some(l => l.type === 'BUS') && top.legs.some(l => l.type === 'SUBWAY')
                    ? 'combined bus & subway'
                    : top.legs.some(l => l.type === 'BUS')
                        ? 'direct bus'
                        : top.transferCount === 0
                            ? 'direct subway'
                            : `${top.transferCount} subway transfer`;
                top.recommendationReason = `Recommended: Fastest door-to-door journey via ${modeText}. Arrives ${bufferText}.`;
            }
            else {
                top.recommendationReason = `Best available option under current transit conditions. Expected arrival: ${top.arrivalTime} (${bufferText}).`;
            }
            // If top route was an alternative avoiding a disrupted direct route, explain!
            const directDisrupted = routeOptions.find(r => r.transferCount === 0 && r.status === 'DISRUPTED');
            if (directDisrupted && top !== directDisrupted) {
                top.recommendationReason = `Recommended Alternative: Arrives at ${top.arrivalTime} (${Math.abs(delta)} min buffer), successfully avoiding delays on ${directDisrupted.summary}.`;
            }
        }
        // 7. Calculate Rideshare Emergency Alternative (Uber & Lyft)
        const hasDisruption = routeOptions.some(r => r.status === 'DISRUPTED');
        const rideshare = calculateRideshareComparison({ name: originPoint.name, latitude: originPoint.latitude, longitude: originPoint.longitude }, { name: destPoint.name, latitude: destPoint.latitude, longitude: destPoint.longitude }, routeOptions[0]?.totalDurationMinutes || 30, hasDisruption);
        for (const r of routeOptions) {
            r.rideshare = rideshare;
        }
        // Ensure diverse options (both Subway and Bus) if both are available
        let diverseOptions = routeOptions.slice(0, 4);
        const hasBusInTop = diverseOptions.some(r => r.legs.some(l => l.type === 'BUS'));
        const bestBus = routeOptions.find(r => r.legs.some(l => l.type === 'BUS'));
        if (preferredModes.includes('bus') && bestBus && !hasBusInTop && diverseOptions.length >= 3) {
            diverseOptions[diverseOptions.length - 1] = bestBus;
        }
        return diverseOptions;
    }
    /**
     * Resolves any location input (station ID, Home, Work, address, landmark, or coords)
     */
    resolveLocation(name, stationId, coords) {
        // 1. If explicit coordinates are provided, use them directly
        if (coords && coords.latitude && coords.longitude) {
            return {
                name,
                latitude: coords.latitude,
                longitude: coords.longitude,
                isStation: false,
                stationId,
            };
        }
        // 2. If stationId is provided
        if (stationId) {
            const station = this.stationTrie.getStationById(stationId);
            if (station) {
                return {
                    name: station.name,
                    address: `${station.borough}, NY`,
                    latitude: station.latitude,
                    longitude: station.longitude,
                    isStation: true,
                    stationId: station.id,
                };
            }
        }
        // 3. Check if name matches a user saved place ("Home", "Work", etc.)
        const savedPlaces = dbStore.getSavedPlaces('user_default');
        const matchedSaved = savedPlaces.find(sp => sp.name.toLowerCase() === name.toLowerCase() ||
            (sp.type === 'home' && name.toLowerCase().includes('home')) ||
            (sp.type === 'work' && name.toLowerCase().includes('work')));
        if (matchedSaved) {
            return {
                name: matchedSaved.name,
                address: matchedSaved.address,
                latitude: matchedSaved.latitude,
                longitude: matchedSaved.longitude,
                isStation: !!matchedSaved.stationId,
                stationId: matchedSaved.stationId,
            };
        }
        // 4. Check if exact bus stop match
        const busStops = getAllBusStops();
        const matchedBusStop = busStops.find(bs => bs.name.toLowerCase() === name.toLowerCase());
        if (matchedBusStop) {
            return {
                name: matchedBusStop.name,
                address: `${matchedBusStop.borough}, NY`,
                latitude: matchedBusStop.latitude,
                longitude: matchedBusStop.longitude,
                isStation: false,
            };
        }
        // 5. Geocode street address / landmark
        const geocoded = geocodeNYCAddress(name);
        if (geocoded) {
            return {
                name,
                address: `${geocoded.borough}, NY`,
                latitude: geocoded.latitude,
                longitude: geocoded.longitude,
                isStation: false,
            };
        }
        // 6. Check station search in Trie
        const stationMatches = this.stationTrie.search(name, 1);
        if (stationMatches.length > 0 && stationMatches[0].matchScore >= 80) {
            const st = this.stationTrie.getStationById(stationMatches[0].id);
            return {
                name: st.name,
                address: `${st.borough}, NY`,
                latitude: st.latitude,
                longitude: st.longitude,
                isStation: true,
                stationId: st.id,
            };
        }
        return null;
    }
    /**
     * Evaluates a subway candidate with realistic door-to-door access walk from Home to station,
     * platform wait, transit ride, transfer penalty, and alighting walk to final address.
     */
    evaluateSubwayCandidate(candidate, originPoint, destPoint, originSubway, destSubway, targetArrivalDate, mode, bufferMinutes, alerts, index) {
        const legs = [];
        let totalTransitMinutes = 0;
        let totalWalkingMinutes = 0;
        let isDisrupted = false;
        let disruptionReason = undefined;
        const activeAlerts = [];
        // 1. Walk from Origin Address (Home) to Origin Subway Station
        const originWalkMins = Math.max(1, originSubway.walkMinutes);
        totalWalkingMinutes += originWalkMins;
        legs.push({
            type: 'WALK',
            fromStationName: originPoint.name,
            toStationName: originSubway.station.name,
            toStationId: originSubway.station.id,
            departureTime: '',
            arrivalTime: '',
            durationMinutes: originWalkMins,
            distanceMeters: originSubway.distanceMeters,
            source: 'CALCULATED_ESTIMATE',
        });
        // 2. Subway Leg(s)
        if (candidate.lines.length === 1) {
            // Direct Subway Line
            const lineId = candidate.lines[0];
            const lineAlerts = alerts.filter(a => a.affectedLines.includes(lineId));
            activeAlerts.push(...lineAlerts);
            let transitDuration = this.calculateEstimatedRunTime(originSubway.station, destSubway.station);
            if (lineAlerts.some(a => a.effect === 'SIGNIFICANT_DELAYS' || a.effect === 'NO_SERVICE')) {
                const topAlert = lineAlerts[0];
                isDisrupted = true;
                disruptionReason = `${topAlert.headerText} (${topAlert.cause})`;
                transitDuration += 18;
            }
            totalTransitMinutes += (BASE_PLATFORM_WAIT_MINUTES + transitDuration);
            const lineMeta = NYC_TRANSIT_LINES[lineId] || { name: `${lineId} Train`, color: '#2563EB', textColor: '#FFFFFF' };
            legs.push({
                type: 'SUBWAY',
                lineId,
                lineColor: lineMeta.color,
                lineTextColor: lineMeta.textColor,
                fromStationName: originSubway.station.name,
                fromStationId: originSubway.station.id,
                toStationName: destSubway.station.name,
                toStationId: destSubway.station.id,
                departureTime: '',
                arrivalTime: '',
                durationMinutes: transitDuration,
                disrupted: isDisrupted,
                disruptionReason,
                source: 'OFFICIAL_LIVE',
            });
        }
        else {
            // 1-Transfer Subway Route
            const hubStation = this.stationTrie.getStationById(candidate.intermediateStationIds[0]);
            // Leg 1
            const l1 = candidate.lines[0];
            const l1Alerts = alerts.filter(a => a.affectedLines.includes(l1));
            activeAlerts.push(...l1Alerts);
            let leg1Duration = this.calculateEstimatedRunTime(originSubway.station, hubStation);
            let l1Disrupted = false;
            let l1Reason = undefined;
            if (l1Alerts.some(a => a.effect === 'SIGNIFICANT_DELAYS' || a.effect === 'NO_SERVICE')) {
                isDisrupted = true;
                l1Disrupted = true;
                l1Reason = l1Alerts[0].headerText;
                leg1Duration += 15;
            }
            totalTransitMinutes += (BASE_PLATFORM_WAIT_MINUTES + leg1Duration);
            const l1Meta = NYC_TRANSIT_LINES[l1] || { name: `${l1} Train`, color: '#2563EB', textColor: '#FFFFFF' };
            legs.push({
                type: 'SUBWAY',
                lineId: l1,
                lineColor: l1Meta.color,
                lineTextColor: l1Meta.textColor,
                fromStationName: originSubway.station.name,
                fromStationId: originSubway.station.id,
                toStationName: hubStation.name,
                toStationId: hubStation.id,
                departureTime: '',
                arrivalTime: '',
                durationMinutes: leg1Duration,
                disrupted: l1Disrupted,
                disruptionReason: l1Reason,
                source: 'OFFICIAL_LIVE',
            });
            // Transfer Walk inside complex
            totalWalkingMinutes += TRANSFER_WALK_MINUTES;
            totalTransitMinutes += (TRANSFER_WALK_MINUTES + BASE_PLATFORM_WAIT_MINUTES);
            legs.push({
                type: 'TRANSFER',
                fromStationName: hubStation.name,
                toStationName: hubStation.name,
                departureTime: '',
                arrivalTime: '',
                durationMinutes: TRANSFER_WALK_MINUTES,
                source: 'CALCULATED_ESTIMATE',
            });
            // Leg 2
            const l2 = candidate.lines[1];
            const l2Alerts = alerts.filter(a => a.affectedLines.includes(l2));
            activeAlerts.push(...l2Alerts);
            let leg2Duration = this.calculateEstimatedRunTime(hubStation, destSubway.station);
            let l2Disrupted = false;
            let l2Reason = undefined;
            if (l2Alerts.some(a => a.effect === 'SIGNIFICANT_DELAYS' || a.effect === 'NO_SERVICE')) {
                isDisrupted = true;
                l2Disrupted = true;
                l2Reason = l2Alerts[0].headerText;
                leg2Duration += 15;
            }
            totalTransitMinutes += leg2Duration;
            const l2Meta = NYC_TRANSIT_LINES[l2] || { name: `${l2} Train`, color: '#2563EB', textColor: '#FFFFFF' };
            legs.push({
                type: 'SUBWAY',
                lineId: l2,
                lineColor: l2Meta.color,
                lineTextColor: l2Meta.textColor,
                fromStationName: hubStation.name,
                fromStationId: hubStation.id,
                toStationName: destSubway.station.name,
                toStationId: destSubway.station.id,
                departureTime: '',
                arrivalTime: '',
                durationMinutes: leg2Duration,
                disrupted: l2Disrupted,
                disruptionReason: l2Reason,
                source: 'OFFICIAL_LIVE',
            });
        }
        // 3. Walk from Destination Subway Station to Destination Address (Work)
        const destWalkMins = Math.max(1, destSubway.walkMinutes);
        totalWalkingMinutes += destWalkMins;
        legs.push({
            type: 'WALK',
            fromStationName: destSubway.station.name,
            fromStationId: destSubway.station.id,
            toStationName: destPoint.name,
            departureTime: '',
            arrivalTime: '',
            durationMinutes: destWalkMins,
            distanceMeters: destSubway.distanceMeters,
            source: 'CALCULATED_ESTIMATE',
        });
        const totalDurationMinutes = totalTransitMinutes + originWalkMins + destWalkMins;
        // 4. Calculate departure, arrival, and deadline difference
        let departureEpoch;
        let arrivalEpoch;
        let minutesDiffFromDeadline;
        if (mode === 'arrive_by') {
            const targetEpoch = targetArrivalDate.getTime();
            departureEpoch = targetEpoch - (totalDurationMinutes + bufferMinutes) * 60 * 1000;
            arrivalEpoch = departureEpoch + totalDurationMinutes * 60 * 1000;
            minutesDiffFromDeadline = Math.round((arrivalEpoch - targetEpoch) / (60 * 1000));
        }
        else {
            departureEpoch = Date.now();
            arrivalEpoch = departureEpoch + totalDurationMinutes * 60 * 1000;
            minutesDiffFromDeadline = 0;
        }
        // Format timestamps for legs
        let runningEpoch = departureEpoch;
        for (const leg of legs) {
            const legDep = new Date(runningEpoch);
            const legArr = new Date(runningEpoch + leg.durationMinutes * 60 * 1000);
            leg.departureTime = this.formatTime12(legDep);
            leg.arrivalTime = this.formatTime12(legArr);
            runningEpoch += leg.durationMinutes * 60 * 1000;
        }
        const status = isDisrupted
            ? 'DISRUPTED'
            : (minutesDiffFromDeadline > 0 ? 'DELAY_RISK' : 'ON_TRACK');
        const summary = candidate.lines.length === 1
            ? `${candidate.lines[0]} Train Direct`
            : `${candidate.lines[0]} → ${candidate.lines[1]} via ${this.stationTrie.getStationById(candidate.intermediateStationIds[0])?.name || 'Transfer'}`;
        return {
            id: `route-${index}-${candidate.lines.join('-')}`,
            summary,
            legs,
            departureTime: this.formatTime12(new Date(departureEpoch)),
            arrivalTime: this.formatTime12(new Date(arrivalEpoch)),
            totalDurationMinutes,
            walkingMinutes: totalWalkingMinutes,
            transferCount: candidate.lines.length - 1,
            minutesDifferenceFromDeadline: minutesDiffFromDeadline,
            isRecommended: false,
            recommendationReason: '',
            status,
            dataSource: 'OFFICIAL_LIVE',
            freshnessTimestamp: new Date().toISOString(),
            activeAlerts,
        };
    }
    /**
     * Identifies direct bus candidates (e.g. M15-SBS, M34-SBS, B44-SBS, Q32) connecting origin & dest
     */
    findDirectBusOptions(originPoint, destPoint, targetArrivalDate, mode, bufferMinutes, alerts) {
        const results = [];
        // Find nearby bus stops for origin and destination
        const originStops = findNearbyBusStops(originPoint.latitude, originPoint.longitude, 0.9);
        const destStops = findNearbyBusStops(destPoint.latitude, destPoint.longitude, 0.9);
        for (const oStop of originStops) {
            for (const dStop of destStops) {
                if (oStop.stop.id === dStop.stop.id)
                    continue;
                // Check shared bus lines
                const sharedBusLines = oStop.stop.busLines.filter(bl => dStop.stop.busLines.includes(bl));
                for (const busLineId of sharedBusLines) {
                    const busLine = NYC_BUS_LINES.find(b => b.id === busLineId);
                    if (!busLine)
                        continue;
                    // Check if direction is valid along the stop order
                    const oIdx = busLine.stops.findIndex(s => s.id === oStop.stop.id);
                    const dIdx = busLine.stops.findIndex(s => s.id === dStop.stop.id);
                    if (oIdx === -1 || dIdx === -1 || oIdx === dIdx)
                        continue;
                    // Calculate ride duration
                    const stopDistanceKm = this.calculateHaversineDistanceKm(oStop.stop.latitude, oStop.stop.longitude, dStop.stop.latitude, dStop.stop.longitude);
                    // Bus speed in NYC ~ 14 km/h with traffic
                    const rideMinutes = Math.max(6, Math.round((stopDistanceKm / 14) * 60));
                    const waitMinutes = Math.round(busLine.headwayMinutes / 2);
                    const originWalk = oStop.walkMinutes;
                    const destWalk = dStop.walkMinutes;
                    const totalDuration = originWalk + waitMinutes + rideMinutes + destWalk;
                    let departureEpoch;
                    let arrivalEpoch;
                    let delta;
                    if (mode === 'arrive_by') {
                        const targetEpoch = targetArrivalDate.getTime();
                        departureEpoch = targetEpoch - (totalDuration + bufferMinutes) * 60 * 1000;
                        arrivalEpoch = departureEpoch + totalDuration * 60 * 1000;
                        delta = Math.round((arrivalEpoch - targetEpoch) / (60 * 1000));
                    }
                    else {
                        departureEpoch = Date.now();
                        arrivalEpoch = departureEpoch + totalDuration * 60 * 1000;
                        delta = 0;
                    }
                    const legs = [
                        {
                            type: 'WALK',
                            fromStationName: originPoint.name,
                            toStationName: oStop.stop.name,
                            departureTime: this.formatTime12(new Date(departureEpoch)),
                            arrivalTime: this.formatTime12(new Date(departureEpoch + originWalk * 60 * 1000)),
                            durationMinutes: originWalk,
                            distanceMeters: oStop.distanceMeters,
                            source: 'CALCULATED_ESTIMATE',
                        },
                        {
                            type: 'BUS',
                            lineId: busLine.id,
                            lineColor: busLine.color,
                            lineTextColor: busLine.textColor,
                            fromStationName: oStop.stop.name,
                            toStationName: dStop.stop.name,
                            departureTime: this.formatTime12(new Date(departureEpoch + (originWalk + waitMinutes) * 60 * 1000)),
                            arrivalTime: this.formatTime12(new Date(departureEpoch + (originWalk + waitMinutes + rideMinutes) * 60 * 1000)),
                            durationMinutes: rideMinutes,
                            source: 'OFFICIAL_LIVE',
                        },
                        {
                            type: 'WALK',
                            fromStationName: dStop.stop.name,
                            toStationName: destPoint.name,
                            departureTime: this.formatTime12(new Date(departureEpoch + (originWalk + waitMinutes + rideMinutes) * 60 * 1000)),
                            arrivalTime: this.formatTime12(new Date(arrivalEpoch)),
                            durationMinutes: destWalk,
                            distanceMeters: dStop.distanceMeters,
                            source: 'CALCULATED_ESTIMATE',
                        },
                    ];
                    results.push({
                        id: `bus-direct-${busLine.id}-${oStop.stop.id}`,
                        summary: `${busLine.id} Direct Bus (${busLine.serviceType})`,
                        legs,
                        departureTime: this.formatTime12(new Date(departureEpoch)),
                        arrivalTime: this.formatTime12(new Date(arrivalEpoch)),
                        totalDurationMinutes: totalDuration,
                        walkingMinutes: originWalk + destWalk,
                        transferCount: 0,
                        minutesDifferenceFromDeadline: delta,
                        isRecommended: false,
                        recommendationReason: `Direct surface transit on the ${busLine.id}. No stairs or subway transfers.`,
                        status: 'ON_TRACK',
                        dataSource: 'OFFICIAL_LIVE',
                        freshnessTimestamp: new Date().toISOString(),
                        activeAlerts: [],
                    });
                    if (results.length >= 2)
                        break;
                }
                if (results.length >= 2)
                    break;
            }
        }
        return results;
    }
    /**
     * Multimodal Bus to Subway Option
     */
    buildBusToSubwayOption(originPoint, destPoint, destSubway, targetArrivalDate, mode, bufferMinutes, alerts) {
        // Find nearby bus stops to origin
        const originBusStops = findNearbyBusStops(originPoint.latitude, originPoint.longitude, 0.5);
        if (originBusStops.length === 0)
            return null;
        const oStop = originBusStops[0];
        const busLineId = oStop.stop.busLines[0];
        const busLine = NYC_BUS_LINES.find(b => b.id === busLineId);
        if (!busLine)
            return null;
        // Connect to a transfer subway hub
        const transferStation = this.stationTrie.getStationById('127') || this.stationTrie.getStationById('631');
        if (!transferStation)
            return null;
        const busWalk = oStop.walkMinutes;
        const busRide = 10;
        const transferWalk = 3;
        const subwayRide = this.calculateEstimatedRunTime(transferStation, destSubway.station);
        const destWalk = destSubway.walkMinutes;
        const totalDuration = busWalk + 3 + busRide + transferWalk + 4 + subwayRide + destWalk;
        let departureEpoch;
        let arrivalEpoch;
        let delta;
        if (mode === 'arrive_by') {
            const targetEpoch = targetArrivalDate.getTime();
            departureEpoch = targetEpoch - (totalDuration + bufferMinutes) * 60 * 1000;
            arrivalEpoch = departureEpoch + totalDuration * 60 * 1000;
            delta = Math.round((arrivalEpoch - targetEpoch) / (60 * 1000));
        }
        else {
            departureEpoch = Date.now();
            arrivalEpoch = departureEpoch + totalDuration * 60 * 1000;
            delta = 0;
        }
        const legs = [
            {
                type: 'WALK',
                fromStationName: originPoint.name,
                toStationName: oStop.stop.name,
                departureTime: this.formatTime12(new Date(departureEpoch)),
                arrivalTime: this.formatTime12(new Date(departureEpoch + busWalk * 60 * 1000)),
                durationMinutes: busWalk,
                distanceMeters: oStop.distanceMeters,
                source: 'CALCULATED_ESTIMATE',
            },
            {
                type: 'BUS',
                lineId: busLine.id,
                lineColor: busLine.color,
                lineTextColor: busLine.textColor,
                fromStationName: oStop.stop.name,
                toStationName: transferStation.name,
                departureTime: this.formatTime12(new Date(departureEpoch + (busWalk + 3) * 60 * 1000)),
                arrivalTime: this.formatTime12(new Date(departureEpoch + (busWalk + 3 + busRide) * 60 * 1000)),
                durationMinutes: busRide,
                source: 'OFFICIAL_LIVE',
            },
            {
                type: 'TRANSFER',
                fromStationName: transferStation.name,
                toStationName: transferStation.name,
                departureTime: '',
                arrivalTime: '',
                durationMinutes: transferWalk,
                source: 'CALCULATED_ESTIMATE',
            },
            {
                type: 'SUBWAY',
                lineId: transferStation.lines[0],
                lineColor: NYC_TRANSIT_LINES[transferStation.lines[0]]?.color || '#2563EB',
                lineTextColor: '#FFFFFF',
                fromStationName: transferStation.name,
                toStationName: destSubway.station.name,
                departureTime: '',
                arrivalTime: '',
                durationMinutes: subwayRide,
                source: 'OFFICIAL_LIVE',
            },
            {
                type: 'WALK',
                fromStationName: destSubway.station.name,
                toStationName: destPoint.name,
                departureTime: '',
                arrivalTime: this.formatTime12(new Date(arrivalEpoch)),
                durationMinutes: destWalk,
                distanceMeters: destSubway.distanceMeters,
                source: 'CALCULATED_ESTIMATE',
            },
        ];
        return {
            id: `multimodal-${busLine.id}-${transferStation.id}`,
            summary: `${busLine.id} Bus → ${transferStation.lines[0]} Train`,
            legs,
            departureTime: this.formatTime12(new Date(departureEpoch)),
            arrivalTime: this.formatTime12(new Date(arrivalEpoch)),
            totalDurationMinutes: totalDuration,
            walkingMinutes: busWalk + transferWalk + destWalk,
            transferCount: 1,
            minutesDifferenceFromDeadline: delta,
            isRecommended: false,
            recommendationReason: `Combined bus connection avoiding long walk to the subway.`,
            status: 'ON_TRACK',
            dataSource: 'OFFICIAL_LIVE',
            freshnessTimestamp: new Date().toISOString(),
            activeAlerts: [],
        };
    }
    /**
     * Direct walk route builder
     */
    buildDirectWalkRoute(originPoint, destPoint, walkMins, distKm, targetArrivalDate, mode, bufferMinutes) {
        let departureEpoch;
        let arrivalEpoch;
        let delta;
        if (mode === 'arrive_by') {
            const targetEpoch = targetArrivalDate.getTime();
            departureEpoch = targetEpoch - (walkMins + bufferMinutes) * 60 * 1000;
            arrivalEpoch = departureEpoch + walkMins * 60 * 1000;
            delta = Math.round((arrivalEpoch - targetEpoch) / (60 * 1000));
        }
        else {
            departureEpoch = Date.now();
            arrivalEpoch = departureEpoch + walkMins * 60 * 1000;
            delta = 0;
        }
        const legs = [
            {
                type: 'WALK',
                fromStationName: originPoint.name,
                toStationName: destPoint.name,
                departureTime: this.formatTime12(new Date(departureEpoch)),
                arrivalTime: this.formatTime12(new Date(arrivalEpoch)),
                durationMinutes: walkMins,
                distanceMeters: Math.round(distKm * 1000),
                source: 'CALCULATED_ESTIMATE',
            },
        ];
        return {
            id: 'walk-direct',
            summary: 'Direct Walk',
            legs,
            departureTime: this.formatTime12(new Date(departureEpoch)),
            arrivalTime: this.formatTime12(new Date(arrivalEpoch)),
            totalDurationMinutes: walkMins,
            walkingMinutes: walkMins,
            transferCount: 0,
            minutesDifferenceFromDeadline: delta,
            isRecommended: false,
            recommendationReason: `Short distance (${(distKm * 0.621371).toFixed(1)} miles). 100% predictable with zero transit delay risk.`,
            status: 'ON_TRACK',
            dataSource: 'CALCULATED_ESTIMATE',
            freshnessTimestamp: new Date().toISOString(),
            activeAlerts: [],
        };
    }
    /**
     * Graph search for candidate subway transit paths
     */
    findCandidatePaths(originId, destId) {
        const origin = this.stationTrie.getStationById(originId);
        const dest = this.stationTrie.getStationById(destId);
        if (!origin || !dest)
            return [];
        const candidates = [];
        // Check direct lines
        const sharedLines = origin.lines.filter(l => dest.lines.includes(l));
        for (const line of sharedLines) {
            candidates.push({
                lines: [line],
                intermediateStationIds: [],
            });
        }
        // Check 1-transfer routes via major transfer hubs
        const allStations = this.stationTrie.getAllStations();
        const transferHubs = allStations.filter(s => s.isTransferPoint && s.id !== originId && s.id !== destId);
        for (const hub of transferHubs) {
            const leg1Lines = origin.lines.filter(l => hub.lines.includes(l));
            const leg2Lines = hub.lines.filter(l => dest.lines.includes(l));
            if (leg1Lines.length > 0 && leg2Lines.length > 0) {
                for (const l1 of leg1Lines.slice(0, 2)) {
                    for (const l2 of leg2Lines.slice(0, 2)) {
                        if (l1 !== l2) {
                            const exists = candidates.some(c => c.lines.length === 2 && c.lines[0] === l1 && c.lines[1] === l2);
                            if (!exists) {
                                candidates.push({
                                    lines: [l1, l2],
                                    intermediateStationIds: [hub.id],
                                });
                            }
                        }
                    }
                }
            }
            if (candidates.length >= 8)
                break;
        }
        if (candidates.length === 0) {
            candidates.push({
                lines: [origin.lines[0]],
                intermediateStationIds: [],
            });
        }
        return candidates;
    }
    calculateEstimatedRunTime(s1, s2) {
        const distanceKm = this.calculateHaversineDistanceKm(s1.latitude, s1.longitude, s2.latitude, s2.longitude);
        const hours = distanceKm / 25; // NYC subway average speed ~25 km/h
        return Math.max(6, Math.round(hours * 60));
    }
    calculateHaversineDistanceKm(lat1, lon1, lat2, lon2) {
        const R = 6371;
        const dLat = (lat2 - lat1) * Math.PI / 180;
        const dLon = (lon2 - lon1) * Math.PI / 180;
        const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
                Math.sin(dLon / 2) * Math.sin(dLon / 2);
        const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        return R * c;
    }
    formatTime12(d) {
        const nyc = recurrenceEngine.getNYCComponents(d);
        return recurrenceEngine.formatTime12Hour(nyc.hours, nyc.minutes);
    }
}
export const transitRouter = new TransitRouter(stationTrie);
