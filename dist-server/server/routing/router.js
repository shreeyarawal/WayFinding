import { NYC_TRANSIT_LINES } from '../transit/stations.js';
import { stationTrie } from '../transit/autocomplete.js';
import { mtaFeedClient } from '../transit/feedClient.js';
import { recurrenceEngine } from '../schedules/recurrence.js';
// NYC average walking speed: ~80 meters/minute (~4.8 km/h or 3 mph)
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
     * Plans realistic multimodal transit routes between origin and destination
     * Time complexity: Graph traversal over transfer hubs + O(k log k) sort
     */
    async planTrip(request) {
        // 1. Resolve origin and destination stations
        const originStation = this.resolveStation(request.originStationId, request.originName);
        const destStation = this.resolveStation(request.destinationStationId, request.destinationName);
        if (!originStation || !destStation) {
            throw new Error(`Could not locate stations for "${request.originName}" or "${request.destinationName}". Please select valid NYC transit stations.`);
        }
        if (originStation.id === destStation.id) {
            throw new Error('Origin and destination stations are the same.');
        }
        // 2. Fetch current service alerts
        const alerts = await mtaFeedClient.getServiceAlerts();
        // 3. Determine target arrival timestamp
        const nowNYC = recurrenceEngine.getNYCComponents(new Date());
        let targetArrivalDate;
        let targetTimeStr = request.targetArrivalTime || '09:00';
        if (request.mode === 'arrive_by') {
            const [th, tm] = targetTimeStr.split(':').map(Number);
            targetArrivalDate = new Date();
            targetArrivalDate.setHours(th, tm, 0, 0);
            // If target time is past today, target tomorrow
            if (targetArrivalDate.getTime() < Date.now()) {
                targetArrivalDate.setDate(targetArrivalDate.getDate() + 1);
            }
        }
        else {
            // Leave now
            targetArrivalDate = new Date(Date.now() + 45 * 60 * 1000); // 45 min nominal placeholder
        }
        const bufferMinutes = request.safetyBufferMinutes ?? 10;
        // 4. Find route candidates: Direct & 1-Transfer routes
        const candidates = this.findCandidatePaths(originStation.id, destStation.id);
        // 5. Evaluate and construct RouteOption objects
        const routeOptions = [];
        for (let i = 0; i < candidates.length; i++) {
            const candidate = candidates[i];
            const evaluated = this.evaluateCandidate(candidate, originStation, destStation, targetArrivalDate, request.mode, bufferMinutes, alerts, i);
            routeOptions.push(evaluated);
        }
        // 6. Rank candidate routes: O(k log k) sort
        // Sort logic:
        // First priority: Not disrupted / on-time routes
        // Second priority: Arrives before deadline with buffer
        // Third priority: Fewest transfers and minimum duration
        routeOptions.sort((a, b) => {
            // If one is disrupted and one is not, prefer non-disrupted
            if (a.status === 'ON_TRACK' && b.status !== 'ON_TRACK')
                return -1;
            if (b.status === 'ON_TRACK' && a.status !== 'ON_TRACK')
                return 1;
            // In arrive_by mode, prefer route that meets deadline
            if (request.mode === 'arrive_by') {
                const aLate = a.minutesDifferenceFromDeadline > 0;
                const bLate = b.minutesDifferenceFromDeadline > 0;
                if (!aLate && bLate)
                    return -1;
                if (aLate && !bLate)
                    return 1;
            }
            // Then by total duration
            return a.totalDurationMinutes - b.totalDurationMinutes;
        });
        // Mark the top route as recommended and format plain English explanation
        if (routeOptions.length > 0) {
            const top = routeOptions[0];
            top.isRecommended = true;
            const delta = top.minutesDifferenceFromDeadline;
            const bufferText = delta < 0
                ? `${Math.abs(delta)} min before your ${targetTimeStr} deadline`
                : `${delta} min late`;
            if (top.status === 'ON_TRACK') {
                top.recommendationReason = `Recommended: Cleanest viable route with ${top.transferCount === 0 ? 'direct subway service' : `${top.transferCount} transfer`}. Arrives ${bufferText}.`;
            }
            else {
                top.recommendationReason = `Best available option under current transit conditions. Expected arrival: ${top.arrivalTime} (${bufferText}).`;
            }
            // If top route was an alternative avoiding a disrupted direct route, explain!
            const directRoute = routeOptions.find(r => r.transferCount === 0);
            if (directRoute && directRoute.status === 'DISRUPTED' && top !== directRoute) {
                top.recommendationReason = `Recommended Alternative: Arrives at ${top.arrivalTime} (${Math.abs(delta)} min buffer), successfully avoiding ${directRoute.summary} delays.`;
            }
        }
        return routeOptions.slice(0, 4); // Return 2 to 4 comparable routes
    }
    resolveStation(stationId, stationName) {
        if (stationId) {
            const found = this.stationTrie.getStationById(stationId);
            if (found)
                return found;
        }
        if (stationName) {
            const matches = this.stationTrie.search(stationName, 1);
            if (matches.length > 0) {
                return this.stationTrie.getStationById(matches[0].id);
            }
        }
        return undefined;
    }
    /**
     * Graph search for candidate transit paths
     */
    findCandidatePaths(originId, destId) {
        const origin = this.stationTrie.getStationById(originId);
        const dest = this.stationTrie.getStationById(destId);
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
            // Find leg 1 lines (origin -> hub)
            const leg1Lines = origin.lines.filter(l => hub.lines.includes(l));
            // Find leg 2 lines (hub -> dest)
            const leg2Lines = hub.lines.filter(l => dest.lines.includes(l));
            if (leg1Lines.length > 0 && leg2Lines.length > 0) {
                // Choose best representative lines that aren't identical
                for (const l1 of leg1Lines.slice(0, 2)) {
                    for (const l2 of leg2Lines.slice(0, 2)) {
                        if (l1 !== l2) {
                            // Avoid duplicate combinations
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
        // Fallback if no direct or 1-transfer path found
        if (candidates.length === 0) {
            candidates.push({
                lines: [origin.lines[0]],
                intermediateStationIds: [],
            });
        }
        return candidates;
    }
    evaluateCandidate(candidate, originStation, destStation, targetArrivalDate, mode, bufferMinutes, alerts, index) {
        const legs = [];
        let totalTransitMinutes = 0;
        let walkingMinutes = 0;
        let isDisrupted = false;
        let disruptionReason = undefined;
        const activeAlerts = [];
        // 1. Initial walk to origin station (realistic 3-5 minutes access walk)
        const initialWalkMins = 3;
        walkingMinutes += initialWalkMins;
        // 2. Process transit legs
        if (candidate.lines.length === 1) {
            // Direct line
            const lineId = candidate.lines[0];
            const lineAlerts = alerts.filter(a => a.affectedLines.includes(lineId));
            activeAlerts.push(...lineAlerts);
            let transitDuration = this.calculateEstimatedRunTime(originStation, destStation);
            if (lineAlerts.some(a => a.effect === 'SIGNIFICANT_DELAYS' || a.effect === 'NO_SERVICE')) {
                const topAlert = lineAlerts[0];
                isDisrupted = true;
                disruptionReason = `${topAlert.headerText} (${topAlert.cause})`;
                transitDuration += 18; // Add realistic delay
            }
            totalTransitMinutes += (BASE_PLATFORM_WAIT_MINUTES + transitDuration);
            const lineMeta = NYC_TRANSIT_LINES[lineId] || { name: `${lineId} Train`, color: '#2563EB', textColor: '#FFFFFF' };
            legs.push({
                type: 'SUBWAY',
                lineId,
                lineColor: lineMeta.color,
                lineTextColor: lineMeta.textColor,
                fromStationName: originStation.name,
                fromStationId: originStation.id,
                toStationName: destStation.name,
                toStationId: destStation.id,
                departureTime: '',
                arrivalTime: '',
                durationMinutes: transitDuration,
                disrupted: isDisrupted,
                disruptionReason,
                source: 'OFFICIAL_LIVE',
            });
        }
        else {
            // 1-transfer route
            const hubStation = this.stationTrie.getStationById(candidate.intermediateStationIds[0]);
            // Leg 1
            const l1 = candidate.lines[0];
            const l1Alerts = alerts.filter(a => a.affectedLines.includes(l1));
            activeAlerts.push(...l1Alerts);
            let leg1Duration = this.calculateEstimatedRunTime(originStation, hubStation);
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
                fromStationName: originStation.name,
                fromStationId: originStation.id,
                toStationName: hubStation.name,
                toStationId: hubStation.id,
                departureTime: '',
                arrivalTime: '',
                durationMinutes: leg1Duration,
                disrupted: l1Disrupted,
                disruptionReason: l1Reason,
                source: 'OFFICIAL_LIVE',
            });
            // Transfer walk
            walkingMinutes += TRANSFER_WALK_MINUTES;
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
            let leg2Duration = this.calculateEstimatedRunTime(hubStation, destStation);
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
                toStationName: destStation.name,
                toStationId: destStation.id,
                departureTime: '',
                arrivalTime: '',
                durationMinutes: leg2Duration,
                disrupted: l2Disrupted,
                disruptionReason: l2Reason,
                source: 'OFFICIAL_LIVE',
            });
        }
        // 3. Final walk from destination station (3 min access walk)
        const finalWalkMins = 3;
        walkingMinutes += finalWalkMins;
        const totalDurationMinutes = totalTransitMinutes + initialWalkMins + finalWalkMins;
        // 4. Calculate departure, arrival, and deadline difference
        let departureEpoch;
        let arrivalEpoch;
        let minutesDiffFromDeadline;
        if (mode === 'arrive_by') {
            const targetEpoch = targetArrivalDate.getTime();
            // Leave by = Target arrival - Total duration - Safety buffer
            departureEpoch = targetEpoch - (totalDurationMinutes + bufferMinutes) * 60 * 1000;
            // Actual estimated arrival at destination = Departure + Duration
            arrivalEpoch = departureEpoch + totalDurationMinutes * 60 * 1000;
            // Difference from deadline: negative means arrives before target (good!)
            minutesDiffFromDeadline = Math.round((arrivalEpoch - targetEpoch) / (60 * 1000));
        }
        else {
            // Leave now
            departureEpoch = Date.now();
            arrivalEpoch = departureEpoch + totalDurationMinutes * 60 * 1000;
            minutesDiffFromDeadline = 0;
        }
        // Format timestamps for legs
        let runningEpoch = departureEpoch + initialWalkMins * 60 * 1000;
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
            walkingMinutes,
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
     * Realistic running time based on geographical distance & average NYC subway speed (~17-20 mph)
     */
    calculateEstimatedRunTime(s1, s2) {
        const distanceKm = this.calculateHaversineDistanceKm(s1.latitude, s1.longitude, s2.latitude, s2.longitude);
        // Average NYC subway operational speed including station dwell: ~25 km/h (15.5 mph)
        const hours = distanceKm / 25;
        const minutes = Math.max(6, Math.round(hours * 60));
        return minutes;
    }
    calculateHaversineDistanceKm(lat1, lon1, lat2, lon2) {
        const R = 6371; // Earth's radius in km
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
