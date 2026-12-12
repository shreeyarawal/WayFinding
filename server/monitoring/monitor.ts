import { SavedCommute, CommuteEvaluation, NotificationLog, RouteOption, ServiceAlert } from '@shared/types.js';
import { dbStore } from '../db/store.js';
import { transitRouter } from '../routing/router.js';
import { recurrenceEngine } from '../schedules/recurrence.js';
import { mtaFeedClient } from '../transit/feedClient.js';
import { PriorityQueue, ScheduledTask } from './priorityQueue.js';
import { commuteInvertedIndex } from './invertedIndex.js';

export class CommuteMonitorService {
  private priorityQueue: PriorityQueue<{ commuteId: string }> = new PriorityQueue();
  private lastNotifiedState: Map<string, { hash: string; timestamp: number }> = new Map();
  private checkIntervalTimer: any = null;

  constructor() {
    this.refreshAllMonitoredCommutes();
  }

  /**
   * Initializes or refreshes all active commutes in the priority queue and inverted index
   */
  public async refreshAllMonitoredCommutes(): Promise<void> {
    const activeCommutes = dbStore.getAllActiveCommutes();

    for (const commute of activeCommutes) {
      try {
        const evalResult = await this.evaluateCommute(commute);
        commute.lastEvaluation = evalResult;
        dbStore.saveCommute(commute);

        // Index the lines and stations in this commute's route for inverted index matching
        const lines: string[] = [];
        const stations: string[] = [];
        if (evalResult.chosenRoute) {
          for (const leg of evalResult.chosenRoute.legs) {
            if (leg.lineId) lines.push(leg.lineId);
            if (leg.fromStationId) stations.push(leg.fromStationId);
            if (leg.toStationId) stations.push(leg.toStationId);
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
      } catch (err) {
        console.error(`Error monitoring commute ${commute.id}:`, err);
      }
    }
  }

  public buildNoDataEvaluation(commute: SavedCommute, message: string): CommuteEvaluation {
    const now = new Date().toISOString();
    return {
      commuteId: commute.id,
      evaluatedAt: now,
      nextScheduledDate: now.split('T')[0],
      targetArrivalTime: commute.schedule.targetArrivalTime,
      recommendedLeaveTime: commute.schedule.targetArrivalTime,
      estimatedArrivalTime: commute.schedule.targetArrivalTime,
      deadlineDeltaMinutes: 0,
      status: 'NO_DATA',
      statusMessage: message,
      activeAlerts: [],
      isMaterialChange: false,
      dataSource: 'STALE_UNAVAILABLE',
    };
  }

  /**
   * Evaluates a single commute against live transit feeds, full door-to-door walking + station access + waiting + riding, and schedules
   */
  public async evaluateCommute(commute: SavedCommute): Promise<CommuteEvaluation> {
    const nextOcc = recurrenceEngine.getNextOccurrence(commute.schedule);

    // Run full door-to-door multimodal router using exact origin/destination coordinates & preferred modes
    const routes = await transitRouter.planTrip({
      originStationId: commute.origin.stationId,
      originCoordinates:
        commute.origin.latitude && commute.origin.longitude
          ? { latitude: commute.origin.latitude, longitude: commute.origin.longitude }
          : undefined,
      originName: commute.origin.name,
      destinationStationId: commute.destination.stationId,
      destinationCoordinates:
        commute.destination.latitude && commute.destination.longitude
          ? { latitude: commute.destination.latitude, longitude: commute.destination.longitude }
          : undefined,
      destinationName: commute.destination.name,
      targetArrivalTime: commute.schedule.targetArrivalTime,
      targetDate: nextOcc.dateString,
      safetyBufferMinutes: commute.schedule.safetyBufferMinutes,
      mode: 'arrive_by',
      preferredModes: commute.preferredModes,
    });

    // If the user's primary pinned station/regular route is disrupted while an alternate station/line bypass exists,
    // surface the disruption clearly on chosenRoute and recommend the clean bypass in alternativeRoute.
    const disruptedPrimary = commute.origin.stationId
      ? routes.find(r => r.status === 'DISRUPTED' && r.boardingStationId === commute.origin.stationId)
      : routes.find(r => r.status === 'DISRUPTED');

    const cleanAlternative = routes.find(r => r.status === 'ON_TRACK');
    let chosenRoute = routes[0];
    if (!chosenRoute) {
      return this.buildNoDataEvaluation(
        commute,
        'Live transit route timing is temporarily unavailable for this trip.'
      );
    }

    let alternativeRoute: RouteOption | undefined = undefined;

    if (disruptedPrimary && cleanAlternative && disruptedPrimary.id !== cleanAlternative.id) {
      chosenRoute = disruptedPrimary;
      alternativeRoute = cleanAlternative;
    } else if (chosenRoute.status === 'DISRUPTED' || chosenRoute.status === 'DELAY_RISK') {
      const viableAlternative =
        routes.find(r => r.id !== chosenRoute.id && r.status === 'ON_TRACK') ||
        routes.find(r => r.id !== chosenRoute.id);
      if (viableAlternative) {
        alternativeRoute = viableAlternative;
      }
    }

    const activeRouteForLeaveTime = alternativeRoute && chosenRoute.status === 'DISRUPTED' ? alternativeRoute : chosenRoute;
    const { recommendedLeaveTime } = recurrenceEngine.calculateLeaveBy(
      nextOcc.targetArrivalEpoch,
      activeRouteForLeaveTime.totalDurationMinutes,
      commute.schedule.safetyBufferMinutes
    );

    const delta = chosenRoute.minutesDifferenceFromDeadline;
    let statusMessage = `On track (${chosenRoute.totalDurationMinutes}m door-to-door incl. ${chosenRoute.walkingMinutes}m walk). Leave at ${recommendedLeaveTime} to reach destination at ${chosenRoute.arrivalTime}.`;

    if (chosenRoute.status === 'DISRUPTED') {
      statusMessage = `Route disrupted: ${chosenRoute.summary}. Delays reported.`;
      if (alternativeRoute) {
        statusMessage += ` Alternative via ${alternativeRoute.summary} arrives at ${alternativeRoute.arrivalTime} (leave by ${recommendedLeaveTime}).`;
      }
    } else if (delta > 0) {
      statusMessage = `Delay risk: Current expected arrival ${chosenRoute.arrivalTime} is ${delta} min after your ${commute.schedule.targetArrivalTime} deadline.`;
    }

    const evaluation: CommuteEvaluation = {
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
    const lines: string[] = [];
    const stations: string[] = [];
    if (chosenRoute) {
      for (const leg of chosenRoute.legs) {
        if (leg.lineId) lines.push(leg.lineId);
        if (leg.fromStationId) stations.push(leg.fromStationId);
        if (leg.toStationId) stations.push(leg.toStationId);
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
  public async handleAlertUpdate(alert: ServiceAlert): Promise<CommuteEvaluation[]> {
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

    const updatedEvaluations: CommuteEvaluation[] = [];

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
  private async processNotificationTriggers(commute: SavedCommute, evaluation: CommuteEvaluation): Promise<void> {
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
      } else {
        body += ` No faster alternative found. Expected arrival: ${evaluation.estimatedArrivalTime}.`;
      }

      const notif: NotificationLog = {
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

  public getNextTask(): ScheduledTask<{ commuteId: string }> | undefined {
    return this.priorityQueue.peek();
  }
}

export const commuteMonitorService = new CommuteMonitorService();
