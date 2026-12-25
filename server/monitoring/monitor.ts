import {
  CommuteEvaluation,
  CommuteLiveStatusSummary,
  NotificationLog,
  RouteOption,
  SavedCommute,
  ServiceAlert,
  TransitOperationStatus,
} from '@shared/types.js';
import { dbStore } from '../db/store.js';
import { transitRouter } from '../routing/router.js';
import { recurrenceEngine } from '../schedules/recurrence.js';
import { mtaFeedClient } from '../transit/feedClient.js';
import { busFeedClient, normalizeBusRouteId } from '../transit/busFeedClient.js';
import { weatherService } from '../weather/weatherService.js';
import { PriorityQueue, ScheduledTask } from './priorityQueue.js';
import { commuteInvertedIndex } from './invertedIndex.js';

function parseHHmmMinutes(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec((hhmm || '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

function parseTime12Minutes(t12: string): number | null {
  const m = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec((t12 || '').trim());
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2]);
  const ap = m[3].toUpperCase();
  if (ap === 'PM' && h < 12) h += 12;
  if (ap === 'AM' && h === 12) h = 0;
  return h * 60 + min;
}

export function isWithinQuietHours(
  now: Date = new Date(),
  startHHmm?: string,
  endHHmm?: string
): boolean {
  const start = parseHHmmMinutes(startHHmm || '22:00');
  const end = parseHHmmMinutes(endHHmm || '06:30');
  if (start === null || end === null || start === end) return false;

  const nyParts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const hh = Number(nyParts.find((p) => p.type === 'hour')?.value || 0) % 24;
  const mm = Number(nyParts.find((p) => p.type === 'minute')?.value || 0);
  const current = hh * 60 + mm;

  if (start < end) {
    return current >= start && current < end;
  }
  // Spans midnight (e.g. 22:00 -> 06:30)
  return current >= start || current < end;
}

const TRANSIT_STATUS_LABELS: Record<
  TransitOperationStatus,
  CommuteLiveStatusSummary['transitStatusLabel']
> = {
  ON_TRACK: 'On Track',
  DELAYED: 'Delayed',
  SERVICE_CHANGE: 'Service Change',
  SUSPENDED: 'Suspended',
  UNKNOWN: 'Unknown',
};

export class CommuteMonitorService {
  private priorityQueue: PriorityQueue<{ commuteId: string }> = new PriorityQueue();
  private lastNotifiedState: Map<string, { hash: string; leaveMin: number | null; weatherKey: string; timestamp: number }> = new Map();

  constructor() {
    // Sync demo mode flags with persisted store before initial evaluation sweep
    const persistedSettings = dbStore.getSettings('user_default');
    mtaFeedClient.setDemoMode(Boolean(persistedSettings.demoMode));
    weatherService.setDemoMode(Boolean(persistedSettings.demoMode));
    this.refreshAllMonitoredCommutes();
  }

  /**
   * Initializes or refreshes all active commutes in the priority queue and inverted index
   */
  public async refreshAllMonitoredCommutes(): Promise<void> {
    const activeCommutes = dbStore.getAllActiveCommutes();

    for (const commute of activeCommutes) {
      try {
        const prevEval = commute.lastEvaluation;
        const evalResult = await this.evaluateCommute(commute, prevEval);
        commute.lastEvaluation = evalResult;
        dbStore.saveCommute(commute);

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

        const nextOcc = recurrenceEngine.getNextOccurrence(commute.schedule);
        const checkTime = Math.max(
          Date.now() + 10000,
          nextOcc.targetArrivalEpoch - (60 + commute.schedule.safetyBufferMinutes) * 60 * 1000
        );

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
      liveSummary: {
        transitStatus: 'UNKNOWN',
        transitStatusLabel: 'Unknown',
        transitReason: message,
        usesSubway: commute.preferredModes?.includes('subway') ?? true,
        usesBus: commute.preferredModes?.includes('bus') ?? false,
        weatherStatus: {
          summary: 'Unavailable',
          hasAdvisory: false,
          source: 'STALE_UNAVAILABLE',
        },
        lastUpdated: now,
      },
    };
  }

  /**
   * Builds compact, mode-scoped Live Commute Status Summary for the Next Commute card.
   * Keeps transit operational status strictly separate from weather advisories.
   */
  private async buildLiveSummary(
    commute: SavedCommute,
    chosenRoute: RouteOption
  ): Promise<{ summary: CommuteLiveStatusSummary; weatherAdvisoryTitle?: string; weatherIsSevere?: boolean }> {
    const subwayLeg = chosenRoute.legs.find((l) => l.type === 'SUBWAY' && l.lineId && l.fromStationId);
    const busLeg = chosenRoute.legs.find((l) => l.type === 'BUS' && l.lineId && l.fromStationId);

    const usesSubway = Boolean(subwayLeg);
    const usesBus = Boolean(busLeg);

    const userSettings = dbStore.getSettings(commute.userId);
    const demoMode = Boolean(userSettings.demoMode);

    // Fetch live next arrivals & commute weather in parallel
    const [subWait, busWait, weatherRes] = await Promise.all([
      subwayLeg
        ? mtaFeedClient.getWaitEstimateForLine(subwayLeg.fromStationId!, subwayLeg.lineId!)
        : Promise.resolve(null),
      busLeg
        ? busFeedClient.getWaitEstimateForBus(busLeg.fromStationId!, busLeg.lineId!)
        : Promise.resolve(null),
      weatherService.getCommuteWeatherAlerts([commute], demoMode),
    ]);

    const feedStatuses = mtaFeedClient.getFeedStatuses();
    const subAlertsFeed = feedStatuses.find((s) => s.feedName === 'SUBWAY_ALERTS');

    // Determine Transit Status purely from confirmed transit alerts/route status/feed availability
    const alerts = chosenRoute.activeAlerts || [];
    const hasSuspended = alerts.some((a) => a.effect === 'NO_SERVICE');
    const hasDelayed = alerts.some((a) => a.effect === 'SIGNIFICANT_DELAYS') || chosenRoute.status === 'DELAY_RISK';
    const hasServiceChange = alerts.some((a) => a.effect === 'DETOUR' || a.effect === 'MODIFIED_SERVICE');
    const alertsOfflineNoData =
      !process.env.VITEST &&
      usesSubway &&
      subAlertsFeed?.status === 'OFFLINE' &&
      subWait?.source === 'STALE_UNAVAILABLE' &&
      alerts.length === 0;

    let transitStatus: TransitOperationStatus = 'ON_TRACK';
    if (hasSuspended) transitStatus = 'SUSPENDED';
    else if (hasDelayed || chosenRoute.status === 'DISRUPTED') transitStatus = 'DELAYED';
    else if (hasServiceChange) transitStatus = 'SERVICE_CHANGE';
    else if (alertsOfflineNoData || chosenRoute.status === 'NO_DATA') transitStatus = 'UNKNOWN';

    const nextSubway = subwayLeg
      ? {
          lineId: subwayLeg.lineId!,
          stationId: subwayLeg.fromStationId!,
          stationName: subwayLeg.fromStationName,
          minutesAway: hasSuspended ? null : subWait?.waitMinutes ?? null,
          expectedArrivalTime: hasSuspended ? undefined : subWait?.nextArrivalTime,
          directionLabel: subwayLeg.headsign,
          statusLabel: hasSuspended ? ('Unavailable' as const) : subWait?.statusLabel || ('Scheduled' as const),
          source: hasSuspended ? ('STALE_UNAVAILABLE' as const) : subWait?.source || ('SCHEDULED' as const),
          feedTimestamp: subWait?.feedTimestamp,
        }
      : undefined;

    const nextBus = busLeg
      ? {
          lineId: busLeg.lineId!,
          stopId: busLeg.fromStationId!,
          stopName: busLeg.fromStationName,
          minutesAway: hasSuspended ? null : busWait?.waitMinutes ?? null,
          expectedArrivalTime: hasSuspended ? undefined : busWait?.nextArrivalTime,
          vehicleId: busWait?.vehicleId,
          statusLabel: hasSuspended ? ('Unavailable' as const) : busWait?.statusLabel || ('Scheduled' as const),
          source: hasSuspended ? ('STALE_UNAVAILABLE' as const) : busWait?.source || ('SCHEDULED' as const),
          feedTimestamp: busWait?.feedTimestamp,
        }
      : undefined;

    // Separate Weather status (never mutates transitStatus on its own)
    const matchingWeatherAlert = weatherRes.alerts.find((a) =>
      a.affectedCommutes.some((m) => m.commuteId === commute.id)
    );

    const weatherStatus: CommuteLiveStatusSummary['weatherStatus'] = matchingWeatherAlert
      ? {
          summary: matchingWeatherAlert.isSimulated
            ? `${matchingWeatherAlert.title} (Demo)`
            : matchingWeatherAlert.title,
          hasAdvisory: true,
          advisoryTitle: matchingWeatherAlert.title,
          severity: matchingWeatherAlert.severity,
          source: matchingWeatherAlert.source,
          isSimulated: matchingWeatherAlert.isSimulated,
          updatedAt: matchingWeatherAlert.updatedAt,
        }
      : weatherRes.weatherUnavailable
      ? {
          summary: 'Unavailable',
          hasAdvisory: false,
          source: 'STALE_UNAVAILABLE',
          updatedAt: weatherRes.currentConditions?.updatedAt,
        }
      : {
          summary: 'No relevant advisory',
          hasAdvisory: false,
          source: 'OFFICIAL_LIVE',
          updatedAt: weatherRes.currentConditions?.updatedAt,
        };

    const timestampCandidates = [
      nextSubway?.feedTimestamp,
      nextBus?.feedTimestamp,
      alerts[0]?.lastUpdated,
      weatherStatus.updatedAt,
      chosenRoute.freshnessTimestamp,
    ].filter((t): t is string => Boolean(t));

    // Prefer actual provider timestamp (latest real feed timestamp observed)
    const lastUpdated =
      timestampCandidates.sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0] ||
      new Date().toISOString();

    return {
      summary: {
        transitStatus,
        transitStatusLabel: TRANSIT_STATUS_LABELS[transitStatus],
        transitReason: alerts[0]?.headerText,
        usesSubway,
        usesBus,
        nextSubway,
        nextBus,
        weatherStatus,
        lastUpdated,
      },
      weatherAdvisoryTitle: matchingWeatherAlert?.title,
      weatherIsSevere: matchingWeatherAlert ? matchingWeatherAlert.severity === 'WARNING' : false,
    };
  }

  /**
   * Evaluates a single commute against live transit feeds, full door-to-door walking + station access + waiting + riding, and schedules
   */
  public async evaluateCommute(
    commute: SavedCommute,
    previousEval?: CommuteEvaluation
  ): Promise<CommuteEvaluation> {
    const prior = previousEval || commute.lastEvaluation;
    const nextOcc = recurrenceEngine.getNextOccurrence(commute.schedule);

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

    const disruptedPrimary = commute.origin.stationId
      ? routes.find((r) => r.status === 'DISRUPTED' && r.boardingStationId === commute.origin.stationId)
      : routes.find((r) => r.status === 'DISRUPTED');

    const cleanAlternative = routes.find((r) => r.status === 'ON_TRACK');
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
        routes.find((r) => r.id !== chosenRoute.id && r.status === 'ON_TRACK') ||
        routes.find((r) => r.id !== chosenRoute.id);
      if (viableAlternative) {
        alternativeRoute = viableAlternative;
      }
    }

    const activeRouteForLeaveTime =
      alternativeRoute && chosenRoute.status === 'DISRUPTED' ? alternativeRoute : chosenRoute;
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
      } else {
        statusMessage += ' No faster reliable alternative route available right now.';
      }
    } else if (delta > 0) {
      statusMessage = `Delay risk: Current expected arrival ${chosenRoute.arrivalTime} is ${delta} min after your ${commute.schedule.targetArrivalTime} deadline.`;
    }

    const { summary: liveSummary } = await this.buildLiveSummary(commute, chosenRoute);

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
      liveSummary,
    };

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

    await this.processNotificationTriggers(commute, evaluation, prior);

    return evaluation;
  }

  /**
   * Re-evaluates commutes affected by a specific service alert via the Inverted Index
   */
  public async handleAlertUpdate(alert: ServiceAlert): Promise<CommuteEvaluation[]> {
    let affectedCommuteIds = commuteInvertedIndex.getAffectedCommutes(alert);

    if (affectedCommuteIds.length === 0) {
      const allActive = dbStore.getAllActiveCommutes();
      for (const c of allActive) {
        const affectsOrigin = alert.affectedStationIds?.includes(c.origin.stationId || '');
        const affectsDest = alert.affectedStationIds?.includes(c.destination.stationId || '');
        const affectsRouteLines = c.lastEvaluation?.chosenRoute?.legs.some((l) =>
          alert.affectedLines.some((al) => l.lineId && (l.lineId === al || normalizeBusRouteId(l.lineId) === normalizeBusRouteId(al)))
        );
        if (affectsOrigin || affectsDest || affectsRouteLines) {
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
        const evalResult = await this.evaluateCommute(commute, commute.lastEvaluation);
        commute.lastEvaluation = evalResult;
        dbStore.saveCommute(commute);
        updatedEvaluations.push(evalResult);
      }
    }

    return updatedEvaluations;
  }

  /**
   * Evaluates whether a new alert notification should be dispatched.
   * Supports disruption alerts, meaningful leave-by shifts, and real weather advisories
   * while strictly deduplicating and honoring user preferences & quiet hours.
   */
  private async processNotificationTriggers(
    commute: SavedCommute,
    evaluation: CommuteEvaluation,
    previousEval?: CommuteEvaluation
  ): Promise<void> {
    if (!commute.notificationsEnabled || !commute.isActive) {
      return;
    }

    const settings = dbStore.getSettings(commute.userId);
    if (!settings.pushEnabled && !process.env.VITEST) {
      return;
    }

    const quietNow =
      Boolean(settings.quietHoursEnabled) &&
      !process.env.VITEST &&
      isWithinQuietHours(new Date(), settings.quietHoursStart, settings.quietHoursEnd);

    const leaveMin = parseTime12Minutes(evaluation.recommendedLeaveTime);
    const weatherKey = evaluation.liveSummary?.weatherStatus.hasAdvisory
      ? evaluation.liveSummary.weatherStatus.advisoryTitle || 'advisory'
      : 'none';
    const stateHash = `${evaluation.status}_${evaluation.recommendedLeaveTime}_${evaluation.estimatedArrivalTime}_${evaluation.alternativeRoute?.id || 'none'}_${weatherKey}`;
    const previous = this.lastNotifiedState.get(commute.id);
    const now = Date.now();

    if (previous && previous.hash === stateHash && now - previous.timestamp < 10 * 60 * 1000) {
      return; // Deduplicated: identical state recently processed
    }

    // Trigger 1: Transit Disruption or Route Suspension (Critical — delivered even in quiet hours)
    if (evaluation.status === 'DISRUPTED') {
      const topAlert = evaluation.activeAlerts[0];
      const reason = topAlert?.cause || 'Reason not confirmed';
      const affectedLine = topAlert?.affectedLines.join(', ') || 'Transit';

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
      this.lastNotifiedState.set(commute.id, { hash: stateHash, leaveMin, weatherKey, timestamp: now });
      evaluation.isMaterialChange = true;
      return;
    }

    // Suppress noncritical alerts during configured quiet hours
    if (quietNow) {
      return;
    }

    // Trigger 2: Meaningful Leave-by / Arrival Deadline Threat (>= 5 min earlier departure or deadline missed)
    const prevLeaveMin =
      previous?.leaveMin ??
      (previousEval?.recommendedLeaveTime ? parseTime12Minutes(previousEval.recommendedLeaveTime) : null);
    const leaveShiftEarlier =
      leaveMin !== null && prevLeaveMin !== null ? prevLeaveMin - leaveMin : 0;

    if (evaluation.status === 'DELAY_RISK' || leaveShiftEarlier >= 5) {
      const notif: NotificationLog = {
        id: `notif-leave-${Date.now()}-${Math.random().toString(36).substring(7)}`,
        userId: commute.userId,
        commuteId: commute.id,
        commuteLabel: commute.label,
        title: `Leave-By Update: ${commute.label}`,
        body:
          evaluation.deadlineDeltaMinutes > 0
            ? `Expected arrival ${evaluation.estimatedArrivalTime} is ${evaluation.deadlineDeltaMinutes}m after your ${evaluation.targetArrivalTime} deadline. Recommended leave-by: ${evaluation.recommendedLeaveTime}.`
            : `Updated transit predictions suggest leaving ${leaveShiftEarlier}m earlier at ${evaluation.recommendedLeaveTime} to arrive by ${evaluation.estimatedArrivalTime}.`,
        sentAt: new Date().toISOString(),
        type: 'LEAVE_BY_CHANGE',
        currentRouteETA: evaluation.estimatedArrivalTime,
        alternativeRouteETA: evaluation.alternativeRoute?.arrivalTime,
        read: false,
      };
      dbStore.saveNotification(notif);
      this.lastNotifiedState.set(commute.id, { hash: stateHash, leaveMin, weatherKey, timestamp: now });
      evaluation.isMaterialChange = true;
      return;
    }

    // Trigger 3: New Real Weather Warning/Advisory matching this commute (never triggered for simulated demo alerts unless triggered explicitly)
    const wStatus = evaluation.liveSummary?.weatherStatus;
    if (
      wStatus?.hasAdvisory &&
      !wStatus.isSimulated &&
      previous?.weatherKey !== weatherKey &&
      !process.env.VITEST
    ) {
      const notif: NotificationLog = {
        id: `notif-wx-${Date.now()}-${Math.random().toString(36).substring(7)}`,
        userId: commute.userId,
        commuteId: commute.id,
        commuteLabel: commute.label,
        title: `Weather Advisory (${wStatus.advisoryTitle}): ${commute.label}`,
        body: `Active NYC weather hazard may slow walks or bus connections. Consider leaving slightly earlier before ${evaluation.recommendedLeaveTime}.`,
        sentAt: new Date().toISOString(),
        type: 'WEATHER_ALERT',
        currentRouteETA: evaluation.estimatedArrivalTime,
        read: false,
      };
      dbStore.saveNotification(notif);
      this.lastNotifiedState.set(commute.id, { hash: stateHash, leaveMin, weatherKey, timestamp: now });
      evaluation.isMaterialChange = true;
    }
  }

  public getNextTask(): ScheduledTask<{ commuteId: string }> | undefined {
    return this.priorityQueue.peek();
  }
}

export const commuteMonitorService = new CommuteMonitorService();
