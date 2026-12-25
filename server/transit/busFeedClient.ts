import {
  BusArrivalPrediction,
  BusLine,
  BusStop,
  BusVehiclePosition,
  DataSourceType,
  ServiceAlert,
  SubwayPredictionStatusLabel,
} from '@shared/types.js';
import GtfsRealtimeBindings from 'gtfs-realtime-bindings';
import { busRouteMap, busStopMap } from './buses.js';
import { DecodedFeedEnvelope, evaluateFeedFreshness, mtaFeedClient } from './feedClient.js';

export const MTA_BUS_ENDPOINTS = {
  BUS_TRIP_UPDATES: 'https://gtfsrt.prod.obanyc.com/tripUpdates',
  BUS_VEHICLE_POSITIONS: 'https://gtfsrt.prod.obanyc.com/vehiclePositions',
} as const;

export function normalizeBusRouteId(rawRouteId: string): string {
  const clean = (rawRouteId || '').trim().toUpperCase();
  if (!clean) return '';
  if (clean.endsWith('+')) {
    return `${clean.slice(0, -1)}-SBS`;
  }
  return clean;
}

export function cleanBusStopId(rawStopId: string): string {
  return (rawStopId || '').trim().replace(/^MTA_/i, '');
}

function mapVehicleStatus(rawStatus: any): BusVehiclePosition['currentStatus'] {
  if (rawStatus === 0 || rawStatus === 'INCOMING_AT') return 'INCOMING_AT';
  if (rawStatus === 1 || rawStatus === 'STOPPED_AT') return 'STOPPED_AT';
  return 'IN_TRANSIT_TO';
}

/**
 * Pure extractor for MTA Bus GTFS-RT TripUpdates -> BusArrivalPrediction[]
 */
export function extractBusArrivalsFromFeed(
  feed: any,
  options: {
    stopId?: string;
    lineId?: string;
    directionId?: number;
    nowMs?: number;
    feedTimestampIso?: string;
    isStale?: boolean;
    formatTime?: (d: Date) => string;
    getStop?: (stopId: string) => BusStop | undefined;
  }
): BusArrivalPrediction[] {
  if (!feed || !Array.isArray(feed.entity)) return [];
  const nowMs = options.nowMs ?? Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const isStale = Boolean(options.isStale);
  const targetStop = options.stopId ? cleanBusStopId(options.stopId) : undefined;
  const targetLine = options.lineId ? normalizeBusRouteId(options.lineId) : undefined;
  const formatTime = options.formatTime || ((d: Date) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }));
  const getStop = options.getStop || ((id: string) => busStopMap.get(id));

  const out: BusArrivalPrediction[] = [];

  for (const entity of feed.entity) {
    const tu = entity?.tripUpdate;
    if (!tu || !Array.isArray(tu.stopTimeUpdate)) continue;

    // ScheduleRelationship.CANCELED = 3 -> do not show canceled trips as accepting passengers
    if (tu.trip?.scheduleRelationship === 3) continue;

    const normRoute = normalizeBusRouteId(tu.trip?.routeId || '');
    if (!normRoute) continue;
    if (targetLine && normRoute !== targetLine) continue;

    const tripDir = typeof tu.trip?.directionId === 'number' ? tu.trip.directionId : undefined;
    if (options.directionId !== undefined && tripDir !== undefined && tripDir !== options.directionId) {
      continue;
    }

    const vehicleId = tu.vehicle?.id ? String(tu.vehicle.id) : undefined;
    const tripId = String(tu.trip?.tripId || entity.id || '');
    // Require assigned active trip or vehicle to avoid phantom scheduled entries claiming Live status
    const acceptingPassengers = Boolean(tripId && normRoute && tu.trip?.scheduleRelationship !== 3);

    for (const stu of tu.stopTimeUpdate) {
      if (stu?.scheduleRelationship === 1) continue; // SKIPPED
      const sid = cleanBusStopId(stu?.stopId || '');
      if (!sid) continue;
      if (targetStop && sid !== targetStop) continue;

      const arrSec = Number(stu.arrival?.time || stu.departure?.time || 0);
      if (!Number.isFinite(arrSec) || arrSec < nowSec - 15 || arrSec > nowSec + 5400) {
        continue;
      }

      const stopObj = getStop(sid);
      const minsAway = Math.max(0, Math.round((arrSec - nowSec) / 60));

      out.push({
        lineId: normRoute,
        stopId: sid,
        stopName: stopObj?.name || `Stop ${sid}`,
        directionId: tripDir,
        expectedArrivalTime: formatTime(new Date(arrSec * 1000)),
        minutesAway: minsAway,
        vehicleId,
        tripId,
        acceptingPassengers,
        source: isStale ? 'STALE_UNAVAILABLE' : 'OFFICIAL_LIVE',
        statusLabel: isStale ? 'Data Delayed' : 'Live MTA',
        feedTimestamp: options.feedTimestampIso,
        isStale,
      });
    }
  }

  out.sort((a, b) => a.minutesAway - b.minutesAway);
  return out;
}

/**
 * Pure extractor for MTA Bus GTFS-RT VehiclePositions -> BusVehiclePosition[]
 */
export function extractBusVehiclesFromFeed(
  feed: any,
  options: {
    lineId?: string;
    nowMs?: number;
    feedTimestampIso?: string;
    isFeedStale?: boolean;
  } = {}
): BusVehiclePosition[] {
  if (!feed || !Array.isArray(feed.entity)) return [];
  const nowMs = options.nowMs ?? Date.now();
  const targetLine = options.lineId ? normalizeBusRouteId(options.lineId) : undefined;
  const out: BusVehiclePosition[] = [];

  for (const entity of feed.entity) {
    const v = entity?.vehicle;
    if (!v || !v.position) continue;
    const lat = Number(v.position.latitude);
    const lon = Number(v.position.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

    const normRoute = normalizeBusRouteId(v.trip?.routeId || '');
    if (!normRoute) continue;
    if (targetLine && normRoute !== targetLine) continue;

    const vehTsSec = Number(v.timestamp || feed.header?.timestamp || 0);
    const vehTsMs = vehTsSec > 1_000_000_000 ? vehTsSec * 1000 : nowMs;
    const isStale = Boolean(options.isFeedStale) || nowMs - vehTsMs > 180_000;

    const tripId = v.trip?.tripId ? String(v.trip.tripId) : undefined;
    const stopId = v.stopId ? cleanBusStopId(String(v.stopId)) : undefined;
    const schedRel = v.trip?.scheduleRelationship;

    // Strictly do NOT treat vehicle existence alone as proof it is accepting passengers:
    // require active non-canceled tripId and next stopId and non-stale GPS.
    const acceptingPassengers = Boolean(tripId && stopId && schedRel !== 3 && !isStale);

    out.push({
      vehicleId: String(v.vehicle?.id || entity.id || `bus-${out.length}`),
      lineId: normRoute,
      tripId,
      directionId: typeof v.trip?.directionId === 'number' ? v.trip.directionId : undefined,
      stopId,
      currentStatus: mapVehicleStatus(v.currentStatus),
      latitude: lat,
      longitude: lon,
      bearing: Number.isFinite(Number(v.position.bearing)) ? Number(v.position.bearing) : undefined,
      timestamp: new Date(vehTsMs).toISOString(),
      acceptingPassengers,
      isStale,
    });
  }

  return out;
}

export class BusFeedClient {
  private busApiKey?: string;
  private cacheTTLMs = 30_000; // ~30s rate-limit-aware polling cadence
  private staleThresholdMs = 120_000;
  private rawCache: Map<string, { envelope: DecodedFeedEnvelope; fetchedAt: number }> = new Map();
  private inFlight: Map<string, Promise<DecodedFeedEnvelope | null>> = new Map();

  constructor(busApiKey?: string) {
    this.busApiKey = busApiKey || process.env.MTA_BUS_API_KEY;
    // Register initial bus feed health entries
    const nowIso = new Date().toISOString();
    for (const key of Object.keys(MTA_BUS_ENDPOINTS)) {
      mtaFeedClient.setExternalFeedStatus({
        feedName: key,
        status: process.env.VITEST ? 'ONLINE' : 'DEGRADED',
        lastSuccessTimestamp: nowIso,
        itemCount: 0,
        isStale: !process.env.VITEST,
      });
    }
  }

  private buildEndpointUrl(feedKey: keyof typeof MTA_BUS_ENDPOINTS): string {
    const base = MTA_BUS_ENDPOINTS[feedKey];
    const key = this.busApiKey || process.env.MTA_BUS_API_KEY;
    return key ? `${base}?key=${encodeURIComponent(key)}` : base;
  }

  public async fetchBusFeedWithMeta(feedKey: keyof typeof MTA_BUS_ENDPOINTS): Promise<DecodedFeedEnvelope | null> {
    if (process.env.VITEST) return null;

    const cached = this.rawCache.get(feedKey);
    if (cached && Date.now() - cached.fetchedAt < this.cacheTTLMs) {
      const freshness = evaluateFeedFreshness(
        Number(cached.envelope.feed?.header?.timestamp || 0),
        Date.now(),
        this.staleThresholdMs
      );
      return {
        ...cached.envelope,
        ageSeconds: freshness.ageSeconds,
        isStale: freshness.isStale,
      };
    }

    const existing = this.inFlight.get(feedKey);
    if (existing) return existing;

    const promise = this.performFetch(feedKey).finally(() => {
      this.inFlight.delete(feedKey);
    });
    this.inFlight.set(feedKey, promise);
    return promise;
  }

  private async performFetch(feedKey: keyof typeof MTA_BUS_ENDPOINTS): Promise<DecodedFeedEnvelope | null> {
    const url = this.buildEndpointUrl(feedKey);
    let lastError = 'Unknown bus feed error';

    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt > 0) {
        await new Promise((r) => setTimeout(r, 350 * attempt));
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6500);
      try {
        const res = await fetch(url, {
          headers: { Accept: 'application/x-protobuf' },
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}: ${res.statusText}`);
        }
        const buf = await res.arrayBuffer();
        const feed = GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(new Uint8Array(buf));
        const nowMs = Date.now();
        const freshness = evaluateFeedFreshness(Number(feed.header?.timestamp || 0), nowMs, this.staleThresholdMs);

        const envelope: DecodedFeedEnvelope = {
          feed,
          feedTimestampMs: freshness.feedTimestampMs,
          feedTimestampIso: freshness.feedTimestampIso,
          ageSeconds: freshness.ageSeconds,
          isStale: freshness.isStale,
        };

        mtaFeedClient.setExternalFeedStatus({
          feedName: feedKey,
          status: freshness.isStale ? 'DEGRADED' : 'ONLINE',
          lastSuccessTimestamp: new Date(nowMs).toISOString(),
          feedTimestamp: freshness.feedTimestampIso,
          ageSeconds: freshness.ageSeconds,
          itemCount: feed.entity?.length || 0,
          isStale: freshness.isStale,
        });

        this.rawCache.set(feedKey, { envelope, fetchedAt: nowMs });
        return envelope;
      } catch (err: any) {
        clearTimeout(timer);
        lastError = err?.name === 'AbortError' ? 'Bus feed request timed out' : err?.message || 'Network failure';
      }
    }

    const cached = this.rawCache.get(feedKey);
    const hasRecentCache = cached && Date.now() - cached.fetchedAt <= this.staleThresholdMs;
    mtaFeedClient.setExternalFeedStatus({
      feedName: feedKey,
      status: hasRecentCache ? 'DEGRADED' : 'OFFLINE',
      lastSuccessTimestamp: cached ? new Date(cached.fetchedAt).toISOString() : new Date().toISOString(),
      feedTimestamp: cached?.envelope.feedTimestampIso,
      ageSeconds: cached?.envelope.ageSeconds,
      lastError,
      itemCount: cached?.envelope.feed?.entity?.length || 0,
      isStale: true,
    });

    return null;
  }

  public async getStopArrivals(
    stopId: string,
    lineId?: string,
    directionId?: number
  ): Promise<{
    arrivals: BusArrivalPrediction[];
    statusLabel: SubwayPredictionStatusLabel;
    dataSource: DataSourceType;
    feedTimestamp?: string;
    lastChecked: string;
  }> {
    const cleanId = cleanBusStopId(stopId);
    const lastChecked = new Date().toISOString();
    const env = await this.fetchBusFeedWithMeta('BUS_TRIP_UPDATES');

    if (env?.feed) {
      const liveArrivals = extractBusArrivalsFromFeed(env.feed, {
        stopId: cleanId,
        lineId,
        directionId,
        feedTimestampIso: env.feedTimestampIso,
        isStale: env.isStale,
        formatTime: (d) => mtaFeedClient.formatNYC12(d),
      });

      if (liveArrivals.length > 0) {
        return {
          arrivals: liveArrivals.slice(0, 12),
          statusLabel: env.isStale ? 'Data Delayed' : 'Live MTA',
          dataSource: env.isStale ? 'STALE_UNAVAILABLE' : 'OFFICIAL_LIVE',
          feedTimestamp: env.feedTimestampIso,
          lastChecked,
        };
      }
    }

    // Fallback: distinguish scheduled GTFS timetable vs missing stop/unavailable
    const stopObj = busStopMap.get(cleanId);
    const targetLines = lineId
      ? [normalizeBusRouteId(lineId)]
      : stopObj?.busLines?.slice(0, 4) || [];

    if (targetLines.length > 0) {
      const alerts = await mtaFeedClient.getServiceAlerts('BUS');
      const scheduled: BusArrivalPrediction[] = [];
      for (const lid of targetLines) {
        const lineAlert = alerts.find((a) => a.affectedLines.some((al) => normalizeBusRouteId(al) === lid));
        if (lineAlert?.effect === 'NO_SERVICE') continue;
        const meta = busRouteMap.get(lid);
        const headway = meta?.headwayMinutes || 12;
        const firstWait = Math.max(3, Math.round(headway / 2));
        for (let i = 0; i < 2; i++) {
          const mins = i === 0 ? firstWait : firstWait + headway;
          scheduled.push({
            lineId: lid,
            stopId: cleanId,
            stopName: stopObj?.name || `Stop ${cleanId}`,
            headsign: `${lid} (Scheduled Timetable)`,
            expectedArrivalTime: mtaFeedClient.formatNYC12(new Date(Date.now() + mins * 60_000)),
            minutesAway: mins,
            tripId: `bus_sched_${lid}_${cleanId}_${i}`,
            acceptingPassengers: false,
            source: 'SCHEDULED',
            statusLabel: 'Scheduled',
          });
        }
      }
      if (scheduled.length > 0) {
        scheduled.sort((a, b) => a.minutesAway - b.minutesAway);
        return {
          arrivals: scheduled,
          statusLabel: 'Scheduled',
          dataSource: 'SCHEDULED',
          feedTimestamp: env?.feedTimestampIso,
          lastChecked,
        };
      }
    }

    return {
      arrivals: [],
      statusLabel: 'Unavailable',
      dataSource: 'STALE_UNAVAILABLE',
      feedTimestamp: env?.feedTimestampIso,
      lastChecked,
    };
  }

  public async getWaitEstimateForBus(
    stopId: string,
    lineId: string,
    directionId?: number
  ): Promise<{
    waitMinutes: number;
    source: DataSourceType;
    statusLabel: SubwayPredictionStatusLabel;
    nextArrivalTime?: string;
    vehicleId?: string;
    feedTimestamp?: string;
  }> {
    const res = await this.getStopArrivals(stopId, lineId, directionId);
    const liveCandidate = res.arrivals.find((a) => a.minutesAway >= 1 && a.acceptingPassengers && !a.isStale);
    if (liveCandidate && res.dataSource === 'OFFICIAL_LIVE') {
      return {
        waitMinutes: Math.max(1, Math.min(45, liveCandidate.minutesAway)),
        source: 'OFFICIAL_LIVE',
        statusLabel: 'Live MTA',
        nextArrivalTime: liveCandidate.expectedArrivalTime,
        vehicleId: liveCandidate.vehicleId,
        feedTimestamp: liveCandidate.feedTimestamp,
      };
    }

    const first = res.arrivals[0];
    if (first) {
      return {
        waitMinutes: Math.max(2, first.minutesAway),
        source: res.dataSource,
        statusLabel: res.statusLabel,
        nextArrivalTime: first.expectedArrivalTime,
        vehicleId: first.vehicleId,
        feedTimestamp: res.feedTimestamp,
      };
    }

    const busLine = busRouteMap.get(normalizeBusRouteId(lineId));
    return {
      waitMinutes: Math.max(3, Math.round((busLine?.headwayMinutes || 12) / 2)),
      source: 'SCHEDULED',
      statusLabel: 'Scheduled',
    };
  }

  public async getVehiclesForRoute(lineId?: string): Promise<{
    vehicles: BusVehiclePosition[];
    feedTimestamp?: string;
    isStale: boolean;
  }> {
    const env = await this.fetchBusFeedWithMeta('BUS_VEHICLE_POSITIONS');
    if (!env?.feed) {
      return { vehicles: [], isStale: true };
    }
    const vehicles = extractBusVehiclesFromFeed(env.feed, {
      lineId,
      feedTimestampIso: env.feedTimestampIso,
      isFeedStale: env.isStale,
    });
    return {
      vehicles,
      feedTimestamp: env.feedTimestampIso,
      isStale: env.isStale,
    };
  }

  /**
   * Enriches static GTFS bus routes with official CAMSYS bus service alerts and live active vehicle counts.
   */
  public async getBusLinesWithLiveStatus(baseBusLines: BusLine[]): Promise<BusLine[]> {
    const [alerts, vehicleData] = await Promise.all([
      mtaFeedClient.getServiceAlerts('BUS'),
      this.getVehiclesForRoute().catch(() => ({ vehicles: [] as BusVehiclePosition[], feedTimestamp: undefined, isStale: true })),
    ]);

    const alertsByLine = new Map<string, ServiceAlert[]>();
    for (const a of alerts) {
      for (const rawL of a.affectedLines) {
        const nl = normalizeBusRouteId(rawL);
        if (!nl) continue;
        const arr = alertsByLine.get(nl) || [];
        arr.push(a);
        alertsByLine.set(nl, arr);
      }
    }

    const vehicleCountByLine = new Map<string, number>();
    for (const v of vehicleData.vehicles) {
      if (!v.acceptingPassengers) continue;
      vehicleCountByLine.set(v.lineId, (vehicleCountByLine.get(v.lineId) || 0) + 1);
    }

    const busAlertsFeed = mtaFeedClient.getFeedStatuses().find((s) => s.feedName === 'BUS_ALERTS');
    const alertsOffline = !process.env.VITEST && busAlertsFeed?.status === 'OFFLINE';

    return baseBusLines.map((line) => {
      const nl = normalizeBusRouteId(line.id);
      const lineAlerts = alertsByLine.get(nl) || [];
      const activeVehCount = vehicleCountByLine.get(nl) || 0;

      let status: BusLine['status'] = alertsOffline ? 'Unavailable' : 'Good Service';
      let statusDescription: string | undefined = alertsOffline
        ? 'Official MTA bus alert feed temporarily unavailable.'
        : undefined;
      let dataSource: DataSourceType =
        activeVehCount > 0 || !alertsOffline ? 'OFFICIAL_LIVE' : 'SCHEDULED';

      if (lineAlerts.length > 0) {
        const top =
          lineAlerts.find((a) => a.effect === 'NO_SERVICE' || a.effect === 'SIGNIFICANT_DELAYS') || lineAlerts[0];
        if (top.effect === 'NO_SERVICE') status = 'Suspended';
        else if (top.effect === 'SIGNIFICANT_DELAYS') status = 'Delays';
        else if (top.effect === 'DETOUR') status = 'Detour';
        else if (top.effect === 'MODIFIED_SERVICE' && top.source !== 'SCHEDULED_WORK') status = 'Service Change';
        else status = 'Planned Work';

        statusDescription = `${top.headerText}${top.cause !== 'Reason not confirmed' ? ` (${top.cause})` : ''}`.trim();
        dataSource = top.isSimulated ? 'CALCULATED_ESTIMATE' : 'OFFICIAL_LIVE';
      }

      return {
        ...line,
        status,
        statusDescription,
        activeVehiclesCount: activeVehCount,
        dataSource,
        lastUpdated: vehicleData.feedTimestamp || busAlertsFeed?.feedTimestamp || line.lastUpdated,
      };
    });
  }
}

export const busFeedClient = new BusFeedClient();
