import { dbStore } from '../db/store.js';
import { transitRouter } from '../routing/router.js';
import { recurrenceEngine } from '../schedules/recurrence.js';
import { PriorityQueue } from './priorityQueue.js';
import { commuteInvertedIndex } from './invertedIndex.js';
export class CommuteMonitorService {
    priorityQueue = new PriorityQueue();
    lastNotifiedState = new Map();
    checkIntervalTimer = null;
    constructor() {
        this.refreshAllMonitoredCommutes();
    }
    /**
     * Initializes or refreshes all active commutes in the priority queue and inverted index
     */
    async refreshAllMonitoredCommutes() {
        const activeCommutes = dbStore.getAllActiveCommutes();
        for (const commute of activeCommutes) {
            try {
                const evalResult = await this.evaluateCommute(commute);
                commute.lastEvaluation = evalResult;
                dbStore.saveCommute(commute);
                // Index the lines and stations in this commute's route for inverted index matching
                const lines = [];
                const stations = [];
                if (evalResult.chosenRoute) {
                    for (const leg of evalResult.chosenRoute.legs) {
                        if (leg.lineId)
                            lines.push(leg.lineId);
                        if (leg.fromStationId)
                            stations.push(leg.fromStationId);
                        if (leg.toStationId)
                            stations.push(leg.toStationId);
                    }
                }
                commuteInvertedIndex.indexCommute(commute.id, lines, stations);
                // Schedule next monitoring check in the priority queue
                const nextOcc = recurrenceEngine.getNextOccurrence(commute.schedule);
                // We schedule check 60 minutes before recommended leave time
                const checkTime = Math.max(Date.now() + 10000, nextOcc.targetArrivalEpoch - (60 + commute.schedule.safetyBufferMinutes) * 60 * 1000);
                this.priorityQueue.push({
                    id: commute.id,
                    triggerTime: checkTime,
                    data: { commuteId: commute.id },
                });
            }
            catch (err) {
                console.error(`Error monitoring commute ${commute.id}:`, err);
            }
        }
    }
    /**
     * Evaluates a single commute against live transit feeds and schedules
     */
    async evaluateCommute(commute) {
        const nextOcc = recurrenceEngine.getNextOccurrence(commute.schedule);
        // Run router for origin -> destination with target arrival time
        const routes = await transitRouter.planTrip({
            originStationId: commute.origin.stationId,
            originName: commute.origin.name,
            destinationStationId: commute.destination.stationId,
            destinationName: commute.destination.name,
            targetArrivalTime: commute.schedule.targetArrivalTime,
            targetDate: nextOcc.dateString,
            safetyBufferMinutes: commute.schedule.safetyBufferMinutes,
            mode: 'arrive_by',
        });
        const chosenRoute = routes[0];
        let alternativeRoute = undefined;
        // If the top route is disrupted or direct route is disrupted, pick best clean alternative
        if (chosenRoute.status === 'DISRUPTED' || chosenRoute.status === 'DELAY_RISK') {
            const viableAlternative = routes.find(r => r.id !== chosenRoute.id && r.status === 'ON_TRACK')
                || routes.find(r => r.id !== chosenRoute.id);
            if (viableAlternative) {
                alternativeRoute = viableAlternative;
            }
        }
        const { leaveByEpoch, recommendedLeaveTime } = recurrenceEngine.calculateLeaveBy(nextOcc.targetArrivalEpoch, chosenRoute.totalDurationMinutes, commute.schedule.safetyBufferMinutes);
        const delta = chosenRoute.minutesDifferenceFromDeadline;
        let statusMessage = `On track. Leave at ${recommendedLeaveTime} to reach destination at ${chosenRoute.arrivalTime}.`;
        if (chosenRoute.status === 'DISRUPTED') {
            statusMessage = `Route disrupted: ${chosenRoute.summary}. Delays reported.`;
            if (alternativeRoute) {
                statusMessage += ` Alternative via ${alternativeRoute.summary} arrives at ${alternativeRoute.arrivalTime}.`;
            }
        }
        else if (delta > 0) {
            statusMessage = `Delay risk: Current expected arrival ${chosenRoute.arrivalTime} is ${delta} min after your ${commute.schedule.targetArrivalTime} deadline.`;
        }
        const evaluation = {
            commuteId: commute.id,
            evaluatedAt: new Date().toISOString(),
            nextScheduledDate: nextOcc.dateString,
            targetArrivalTime: commute.schedule.targetArrivalTime,
            recommendedLeaveTime,
            estimatedArrivalTime: chosenRoute.arrivalTime,
            deadlineDeltaMinutes: delta,
            status: chosenRoute.status,
            statusMessage,
            chosenRoute,
            alternativeRoute,
            activeAlerts: chosenRoute.activeAlerts,
            isMaterialChange: false,
            dataSource: chosenRoute.dataSource,
        };
        // Index the lines and stations in this commute's route for inverted index matching
        const lines = [];
        const stations = [];
        if (chosenRoute) {
            for (const leg of chosenRoute.legs) {
                if (leg.lineId)
                    lines.push(leg.lineId);
                if (leg.fromStationId)
                    stations.push(leg.fromStationId);
                if (leg.toStationId)
                    stations.push(leg.toStationId);
            }
        }
        commuteInvertedIndex.indexCommute(commute.id, lines, stations);
        // Check if notification is warranted
        await this.processNotificationTriggers(commute, evaluation);
        return evaluation;
    }
    /**
     * Re-evaluates commutes affected by a specific service alert via the Inverted Index
     */
    async handleAlertUpdate(alert) {
        let affectedCommuteIds = commuteInvertedIndex.getAffectedCommutes(alert);
        // Proactively check all active commutes in dbStore if not yet indexed
        if (affectedCommuteIds.length === 0) {
            const allActive = dbStore.getAllActiveCommutes();
            for (const c of allActive) {
                const affectsOrigin = alert.affectedStationIds?.includes(c.origin.stationId || '');
                const affectsDest = alert.affectedStationIds?.includes(c.destination.stationId || '');
                if (affectsOrigin || affectsDest) {
                    if (!affectedCommuteIds.includes(c.id)) {
                        affectedCommuteIds.push(c.id);
                    }
                }
            }
        }
        const updatedEvaluations = [];
        for (const cid of affectedCommuteIds) {
            const commute = dbStore.getCommuteById(cid, 'user_default');
            if (commute && commute.isActive) {
                const evalResult = await this.evaluateCommute(commute);
                commute.lastEvaluation = evalResult;
                dbStore.saveCommute(commute);
                updatedEvaluations.push(evalResult);
            }
        }
        return updatedEvaluations;
    }
    /**
     * Evaluates whether a new alert notification should be dispatched (Idempotency and deduplication)
     */
    async processNotificationTriggers(commute, evaluation) {
        if (!commute.notificationsEnabled || !commute.isActive) {
            return;
        }
        // Hash current evaluation state to prevent duplicate notifications
        const stateHash = `${evaluation.status}_${evaluation.recommendedLeaveTime}_${evaluation.estimatedArrivalTime}_${evaluation.alternativeRoute?.id || 'none'}`;
        const previous = this.lastNotifiedState.get(commute.id);
        const now = Date.now();
        // Throttling: do not notify more often than once every 10 minutes unless status worsened to DISRUPTED
        if (previous && previous.hash === stateHash && now - previous.timestamp < 10 * 60 * 1000) {
            return; // Duplicate / not materially changed
        }
        // Trigger 1: Disruption alert
        if (evaluation.status === 'DISRUPTED') {
            const topAlert = evaluation.activeAlerts[0];
            const reason = topAlert?.cause || 'Reason not confirmed';
            const affectedLine = topAlert?.affectedLines.join(', ') || 'subway';
            let body = `${affectedLine} affected: ${topAlert?.headerText || 'Service disruption'}.`;
            if (evaluation.alternativeRoute) {
                body += ` Best alternative: ${evaluation.alternativeRoute.summary} (ETA ${evaluation.alternativeRoute.arrivalTime} vs regular ${evaluation.estimatedArrivalTime}).`;
            }
            else {
                body += ` No faster alternative found. Expected arrival: ${evaluation.estimatedArrivalTime}.`;
            }
            const notif = {
                id: `notif-${Date.now()}-${Math.random().toString(36).substring(7)}`,
                userId: commute.userId,
                commuteId: commute.id,
                commuteLabel: commute.label,
                title: `Transit Disruption: ${commute.label}`,
                body,
                sentAt: new Date().toISOString(),
                type: 'DISRUPTION_ALERT',
                currentRouteETA: evaluation.estimatedArrivalTime,
                alternativeRouteETA: evaluation.alternativeRoute?.arrivalTime,
                disruptionReason: reason,
                read: false,
            };
            dbStore.saveNotification(notif);
            this.lastNotifiedState.set(commute.id, { hash: stateHash, timestamp: now });
            evaluation.isMaterialChange = true;
        }
    }
    getNextTask() {
        return this.priorityQueue.peek();
    }
}
export const commuteMonitorService = new CommuteMonitorService();
