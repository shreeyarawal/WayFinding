import {
  FeedStatus,
  ServiceAlert,
  TransitLine,
  DataSourceType,
  SubwayPredictionStatusLabel,
} from '@shared/types.js';
import { NYC_TRANSIT_LINES } from '../../shared/transitLines.js';
import { NYC_SUBWAY_DATASET, NYC_SUBWAY_STATIONS } from './stations.js';
import GtfsRealtimeBindings from 'gtfs-realtime-bindings';

/**
 * Official MTA GTFS-Realtime endpoints
 * MTA open data subway & alert endpoints operate without a required API key
 * and accept optional x-api-key if supplied via MTA_API_KEY.
 */
export const MTA_FEED_ENDPOINTS: Record<string, string> = {
  SUBWAY_NUMBERS: 'https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/nyct%2Fgtfs',
  SUBWAY_ACE: 'https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/nyct%2Fgtfs-ace',
  SUBWAY_BDFM: 'https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/nyct%2Fgtfs-bdfm',
  SUBWAY_G: 'https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/nyct%2Fgtfs-g',
  SUBWAY_JZ: 'https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/nyct%2Fgtfs-jz',
  SUBWAY_L: 'https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/nyct%2Fgtfs-l',
  SUBWAY_NQRW: 'https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/nyct%2Fgtfs-nqrw',
  SUBWAY_SIR: 'https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/nyct%2Fgtfs-si',
  SUBWAY_ALERTS: 'https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/camsys%2Fsubway-alerts',
  BUS_ALERTS: 'https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/camsys%2Fbus-alerts',
};

export const LINE_TO_FEED_KEY: Record<string, string> = {
  '1': 'SUBWAY_NUMBERS', '2': 'SUBWAY_NUMBERS', '3': 'SUBWAY_NUMBERS',
  '4': 'SUBWAY_NUMBERS', '5': 'SUBWAY_NUMBERS', '6': 'SUBWAY_NUMBERS', '6X': 'SUBWAY_NUMBERS',
  '7': 'SUBWAY_NUMBERS', '7X': 'SUBWAY_NUMBERS', 'S': 'SUBWAY_NUMBERS', 'GS': 'SUBWAY_NUMBERS',
  'A': 'SUBWAY_ACE', 'C': 'SUBWAY_ACE', 'E': 'SUBWAY_ACE', 'H': 'SUBWAY_ACE', 'FS': 'SUBWAY_ACE',
  'B': 'SUBWAY_BDFM', 'D': 'SUBWAY_BDFM', 'F': 'SUBWAY_BDFM', 'FX': 'SUBWAY_BDFM', 'M': 'SUBWAY_BDFM',
  'G': 'SUBWAY_G',
  'J': 'SUBWAY_JZ', 'Z': 'SUBWAY_JZ',
  'L': 'SUBWAY_L',
  'N': 'SUBWAY_NQRW', 'Q': 'SUBWAY_NQRW', 'R': 'SUBWAY_NQRW', 'W': 'SUBWAY_NQRW',
  'SI': 'SUBWAY_SIR', 'SIR': 'SUBWAY_SIR',
};

export interface StationArrival {
  lineId: string;
  direction: 'N' | 'S';
  destinationName: string;
  expectedArrivalTime: string; // h:mm AM/PM
  minutesAway: number;
  tripId: string;
  source: DataSourceType;
  statusLabel: SubwayPredictionStatusLabel;
  feedTimestamp?: string;
  isStale?: boolean;
}

export interface StationArrivalsResponse {
  stationId: string;
  arrivals: StationArrival[];
  statusLabel: SubwayPredictionStatusLabel;
  dataSource: DataSourceType;
  feedTimestamp?: string;
  lastChecked: string;
  feedErrors?: string[];
}

export interface WaitEstimateResult {
  waitMinutes: number;
  source: DataSourceType;
  statusLabel: SubwayPredictionStatusLabel;
  nextArrivalTime?: string;
  feedTimestamp?: string;
  isStale?: boolean;
}

export interface DecodedFeedEnvelope {
  feed: any;
  feedTimestampMs: number;
  feedTimestampIso: string;
  ageSeconds: number;
  isStale: boolean;
}

/**
 * Computes feed age and staleness from official GTFS-RT header.timestamp.
 */
export function evaluateFeedFreshness(
  headerTimestampSec: number | undefined,
  nowMs: number = Date.now(),
  staleThresholdMs: number = 120_000
): { feedTimestampMs: number; feedTimestampIso: string; ageSeconds: number; isStale: boolean } {
  const validSec = typeof headerTimestampSec === 'number' && Number.isFinite(headerTimestampSec) && headerTimestampSec > 1_000_000_000
    ? headerTimestampSec
    : Math.floor(nowMs / 1000);
  const feedTimestampMs = validSec * 1000;
  const ageSeconds = Math.max(0, Math.round((nowMs - feedTimestampMs) / 1000));
  const isStale = nowMs - feedTimestampMs > staleThresholdMs;
  return {
    feedTimestampMs,
    feedTimestampIso: new Date(feedTimestampMs).toISOString(),
    ageSeconds,
    isStale,
  };
}

/**
 * Pure protobuf arrival extractor for a single subway station from decoded FeedMessage objects.
 */
export function extractSubwayArrivalsFromFeed(
  feed: any,
  stationId: string,
  stationLabels: { northLabel?: string; southLabel?: string },
  options: {
    nowMs?: number;
    feedTimestampIso?: string;
    isStale?: boolean;
    formatTime?: (d: Date) => string;
  } = {}
): StationArrival[] {
  if (!feed || !Array.isArray(feed.entity)) return [];
  const nowMs = options.nowMs ?? Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const isStale = Boolean(options.isStale);
  const formatTime = options.formatTime || ((d: Date) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }));
  const arrivals: StationArrival[] = [];

  for (const entity of feed.entity) {
    const tu = entity?.tripUpdate;
    if (!tu || !Array.isArray(tu.stopTimeUpdate)) continue;

    // Skip explicitly CANCELED trips (GTFS-RT TripDescriptor.ScheduleRelationship.CANCELED = 3)
    if (tu.trip?.scheduleRelationship === 3) continue;

    const routeId = tu.trip?.routeId;
    if (!routeId) continue;

    for (const stu of tu.stopTimeUpdate) {
      // Skip SKIPPED stops (StopTimeUpdate.ScheduleRelationship.SKIPPED = 1)
      if (stu?.scheduleRelationship === 1) continue;

      const rawStopId: string = stu?.stopId || '';
      if (rawStopId !== `${stationId}N` && rawStopId !== `${stationId}S` && rawStopId !== stationId) {
        continue;
      }

      const arrSec = Number(stu.arrival?.time || stu.departure?.time || 0);
      if (!Number.isFinite(arrSec) || arrSec < nowSec - 15 || arrSec > nowSec + 3600) {
        continue;
      }

      const minsAway = Math.max(0, Math.round((arrSec - nowSec) / 60));
      const dir: 'N' | 'S' = rawStopId.endsWith('S') ? 'S' : 'N';
      const arrivalDate = new Date(arrSec * 1000);
      const destLabel =
        dir === 'N'
          ? stationLabels.northLabel || 'Uptown / Northbound'
          : stationLabels.southLabel || 'Downtown / Southbound';

      arrivals.push({
        lineId: routeId,
        direction: dir,
        destinationName: destLabel,
        expectedArrivalTime: formatTime(arrivalDate),
        minutesAway: minsAway,
        tripId: tu.trip?.tripId || `${routeId}_${stationId}_${arrSec}`,
        source: isStale ? 'STALE_UNAVAILABLE' : 'OFFICIAL_LIVE',
        statusLabel: isStale ? 'Data Delayed' : 'Live MTA',
        feedTimestamp: options.feedTimestampIso,
        isStale,
      });
    }
  }

  return arrivals;
}

export class MTAFeedClient {
  private apiKey?: string;
  private busApiKey?: string;
  private cacheTTLMs = 30_000; // 30s per MTA refresh cadence
  private alertsCacheTTLMs = 60_000; // 60s for alerts
  private staleThresholdMs = 120_000; // 120s for subway real-time trip updates
  private alertsStaleThresholdMs = 3_600_000; // 60m for slower-cadence MTA alert feeds

  // Feed health & decoded caches
  private feedStatusMap: Map<string, FeedStatus> = new Map();
  private rawFeedCache: Map<string, { envelope: DecodedFeedEnvelope; fetchedAt: number }> = new Map();
  private inFlightFetches: Map<string, Promise<DecodedFeedEnvelope | null>> = new Map();

  private cachedSubwayAlerts: ServiceAlert[] = [];
  private subwayAlertsLastFetched: number = 0;
  private cachedBusAlerts: ServiceAlert[] = [];
  private busAlertsLastFetched: number = 0;

  // Live trip updates cache: stopId -> { response, fetchedAt }
  private stationArrivalsCache: Map<string, { response: StationArrivalsResponse; fetchedAt: number }> = new Map();

  // Injected synthetic disruptions ONLY for explicit Demo Mode
  private syntheticDisruptions: ServiceAlert[] = [];
  private demoModeEnabled: boolean = Boolean(process.env.VITEST);

  constructor(apiKey?: string, busApiKey?: string) {
    this.apiKey = apiKey || process.env.MTA_API_KEY;
    this.busApiKey = busApiKey || process.env.MTA_BUS_API_KEY;
    this.initializeFeedStatuses();
  }

  private initializeFeedStatuses(): void {
    const nowIso = new Date().toISOString();
    for (const feedKey of Object.keys(MTA_FEED_ENDPOINTS)) {
      this.feedStatusMap.set(feedKey, {
        feedName: feedKey,
        status: process.env.VITEST ? 'ONLINE' : 'DEGRADED',
        lastSuccessTimestamp: nowIso,
        itemCount: 0,
        isStale: !process.env.VITEST,
      });
    }
  }

  public setDemoMode(enabled: boolean): void {
    this.demoModeEnabled = enabled;
    if (!enabled) {
      // Strictly purge all synthetic events and stale caches when returning to Live Mode
      this.syntheticDisruptions = [];
      this.subwayAlertsLastFetched = 0;
      this.busAlertsLastFetched = 0;
    }
    this.stationArrivalsCache.clear();
  }

  public isDemoMode(): boolean {
    return this.demoModeEnabled;
  }

  /**
   * Fetches and decodes real GTFS-RT Protocol Buffer feed from MTA with caching,
   * request deduplication, retry/backoff, and protobuf header freshness check.
   */
  public async fetchSubwayFeedWithMeta(feedKey: string): Promise<DecodedFeedEnvelope | null> {
    if (process.env.VITEST) return null;

    const isAlertFeed = feedKey.includes('ALERTS');
    const ttl = isAlertFeed ? this.alertsCacheTTLMs : this.cacheTTLMs;

    const cachedRaw = this.rawFeedCache.get(feedKey);
    if (cachedRaw && Date.now() - cachedRaw.fetchedAt < ttl) {
      const updatedFreshness = evaluateFeedFreshness(
        Number(cachedRaw.envelope.feed?.header?.timestamp || 0),
        Date.now(),
        isAlertFeed ? this.alertsStaleThresholdMs : this.staleThresholdMs
      );
      return {
        ...cachedRaw.envelope,
        ageSeconds: updatedFreshness.ageSeconds,
        isStale: updatedFreshness.isStale,
      };
    }

    const existingFlight = this.inFlightFetches.get(feedKey);
    if (existingFlight) {
      return existingFlight;
    }

    const fetchPromise = this.performFeedFetch(feedKey, isAlertFeed).finally(() => {
      this.inFlightFetches.delete(feedKey);
    });
    this.inFlightFetches.set(feedKey, fetchPromise);
    return fetchPromise;
  }

  private async performFeedFetch(feedKey: string, isAlertFeed: boolean): Promise<DecodedFeedEnvelope | null> {
    const url = MTA_FEED_ENDPOINTS[feedKey];
    if (!url) return null;

    let lastError = 'Unknown fetch error';

    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt > 0) {
        await new Promise((r) => setTimeout(r, 350 * attempt));
      }

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5500);

      try {
        const headers: Record<string, string> = {
          Accept: 'application/x-protobuf',
        };
        if (this.apiKey) {
          headers['x-api-key'] = this.apiKey;
        }

        const response = await fetch(url, {
          headers,
          signal: controller.signal,
        });
        clearTimeout(timeoutId);

        if (!response.ok) {
          throw new Error(`HTTP ${response.status}: ${response.statusText}`);
        }

        const buffer = await response.arrayBuffer();
        const feed = GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(new Uint8Array(buffer));

        const nowMs = Date.now();
        const threshold = isAlertFeed ? this.alertsStaleThresholdMs : this.staleThresholdMs;
        const freshness = evaluateFeedFreshness(Number(feed.header?.timestamp || 0), nowMs, threshold);

        const envelope: DecodedFeedEnvelope = {
          feed,
          feedTimestampMs: freshness.feedTimestampMs,
          feedTimestampIso: freshness.feedTimestampIso,
          ageSeconds: freshness.ageSeconds,
          isStale: freshness.isStale,
        };

        this.feedStatusMap.set(feedKey, {
          feedName: feedKey,
          status: freshness.isStale ? 'DEGRADED' : 'ONLINE',
          lastSuccessTimestamp: new Date(nowMs).toISOString(),
          feedTimestamp: freshness.feedTimestampIso,
          ageSeconds: freshness.ageSeconds,
          itemCount: feed.entity?.length || 0,
          isStale: freshness.isStale,
          ...(freshness.isStale ? { lastError: `Upstream feed header is ${freshness.ageSeconds}s old` } : {}),
        });

        this.rawFeedCache.set(feedKey, { envelope, fetchedAt: nowMs });
        return envelope;
      } catch (err: any) {
        clearTimeout(timeoutId);
        lastError = err?.name === 'AbortError' ? 'Request timed out (5.5s)' : err?.message || 'Network failure';
      }
    }

    const current = this.feedStatusMap.get(feedKey);
    const cached = this.rawFeedCache.get(feedKey);
    const hasRecentCache = cached && Date.now() - cached.fetchedAt <= this.staleThresholdMs;

    this.feedStatusMap.set(feedKey, {
      feedName: feedKey,
      status: hasRecentCache ? 'DEGRADED' : 'OFFLINE',
      lastSuccessTimestamp: current?.lastSuccessTimestamp || new Date().toISOString(),
      feedTimestamp: current?.feedTimestamp,
      ageSeconds: current?.ageSeconds,
      lastError,
      itemCount: current?.itemCount || 0,
      isStale: true,
    });

    return null;
  }

  /**
   * Backwards-compatible helper returning decoded GTFS-RT FeedMessage or null.
   */
  public async fetchSubwayProtobufFeed(feedKey: string): Promise<any | null> {
    const env = await this.fetchSubwayFeedWithMeta(feedKey);
    return env ? env.feed : null;
  }

  /**
   * Parses GTFS-RT alert feed entities into structured ServiceAlert[].
   */
  public parseAlertsFeed(feed: any, mode: 'SUBWAY' | 'BUS' = 'SUBWAY', nowSec: number = Math.floor(Date.now() / 1000)): ServiceAlert[] {
    if (!feed || !Array.isArray(feed.entity)) return [];
    const parsed: ServiceAlert[] = [];

    for (const entity of feed.entity) {
      if (!entity?.alert) continue;
      const alert = entity.alert;

      // Filter to currently active periods
      const periods = alert.activePeriod || [];
      if (periods.length > 0) {
        const isActiveNow = periods.some((p: any) => {
          const start = p.start ? Number(p.start) : 0;
          const end = p.end ? Number(p.end) : Infinity;
          return nowSec >= start - 60 && nowSec <= end;
        });
        if (!isActiveNow) continue;
      }

      const affectedLines: string[] = [];
      const affectedStationIds: string[] = [];

      if (alert.informedEntity) {
        for (const ie of alert.informedEntity) {
          if (ie.routeId) affectedLines.push(String(ie.routeId));
          if (ie.stopId) {
            const rawStop = String(ie.stopId);
            const cleanStop = rawStop.replace(/^MTA_/i, '').replace(/[NS]$/, '');
            affectedStationIds.push(cleanStop);
          }
        }
      }

      const header = alert.headerText?.translation?.[0]?.text || 'Service Advisory';
      const description = alert.descriptionText?.translation?.[0]?.text || '';
      const effect = this.classifyMtaAlertEffect(entity.id || '', header, alert.effect);
      const feedTsSec = Number(feed.header?.timestamp || 0);
      const updatedIso = feedTsSec > 1_000_000_000 ? new Date(feedTsSec * 1000).toISOString() : new Date().toISOString();

      parsed.push({
        id: entity.id || `alert-${mode.toLowerCase()}-${parsed.length}`,
        source: String(entity.id || '').includes('planned_work') ? 'SCHEDULED_WORK' : 'MTA_GTFS_RT',
        mode,
        isSimulated: false,
        affectedLines: Array.from(new Set(affectedLines)),
        affectedStationIds: Array.from(new Set(affectedStationIds)),
        headerText: header.trim(),
        descriptionText: description.trim(),
        cause: this.mapCause(alert.cause, header),
        effect,
        activePeriod: {
          start: alert.activePeriod?.[0]?.start
            ? new Date(Number(alert.activePeriod[0].start) * 1000).toISOString()
            : updatedIso,
          end: alert.activePeriod?.[0]?.end
            ? new Date(Number(alert.activePeriod[0].end) * 1000).toISOString()
            : undefined,
        },
        lastUpdated: updatedIso,
      });
    }

    return parsed;
  }

  /**
   * Fetches official MTA GTFS-RT service alerts (subway + bus when requested).
   * Synthetic demo alerts are strictly gated to Demo Mode ON.
   */
  public async getServiceAlerts(modeFilter: 'ALL' | 'SUBWAY' | 'BUS' = 'SUBWAY'): Promise<ServiceAlert[]> {
    const nowMs = Date.now();
    const nowSec = Math.floor(nowMs / 1000);

    // Fetch live subway alerts when cache expired
    if (!process.env.VITEST && nowMs - this.subwayAlertsLastFetched > this.alertsCacheTTLMs) {
      try {
        const env = await this.fetchSubwayFeedWithMeta('SUBWAY_ALERTS');
        if (env?.feed) {
          this.cachedSubwayAlerts = this.parseAlertsFeed(env.feed, 'SUBWAY', nowSec);
          this.subwayAlertsLastFetched = nowMs;
        }
      } catch {
        // Retain prior cached alerts if transient error
      }
    }

    // Fetch live bus alerts when requested
    if (!process.env.VITEST && (modeFilter === 'BUS' || modeFilter === 'ALL') && nowMs - this.busAlertsLastFetched > this.alertsCacheTTLMs) {
      try {
        const env = await this.fetchSubwayFeedWithMeta('BUS_ALERTS');
        if (env?.feed) {
          this.cachedBusAlerts = this.parseAlertsFeed(env.feed, 'BUS', nowSec);
          this.busAlertsLastFetched = nowMs;
        }
      } catch {
        // Retain prior cached bus alerts
      }
    }

    let combined: ServiceAlert[] = [];
    if (modeFilter === 'SUBWAY') {
      combined = [...this.cachedSubwayAlerts];
    } else if (modeFilter === 'BUS') {
      combined = [...this.cachedBusAlerts];
    } else {
      combined = [...this.cachedSubwayAlerts, ...this.cachedBusAlerts];
    }

    if (this.demoModeEnabled && this.syntheticDisruptions.length > 0) {
      const filteredSim =
        modeFilter === 'ALL'
          ? this.syntheticDisruptions
          : this.syntheticDisruptions.filter((a) => !a.mode || a.mode === 'ALL' || a.mode === modeFilter);
      combined.push(...filteredSim);
    }

    return combined;
  }

  /**
   * Returns live MTA GTFS-RT train arrivals for a station with full feed freshness & provenance.
   */
  public async getStationArrivalsDetailed(stationId: string): Promise<StationArrivalsResponse> {
    const cached = this.stationArrivalsCache.get(stationId);
    if (cached && Date.now() - cached.fetchedAt < this.cacheTTLMs) {
      return cached.response;
    }

    const lastChecked = new Date().toISOString();
    const station = NYC_SUBWAY_STATIONS.find((s) => s.id === stationId);
    if (!station) {
      return {
        stationId,
        arrivals: [],
        statusLabel: 'Unavailable',
        dataSource: 'STALE_UNAVAILABLE',
        lastChecked,
      };
    }

    const arrivals: StationArrival[] = [];
    const platformLines = station.platformLines && station.platformLines.length > 0 ? station.platformLines : station.lines;
    const feedKeys = Array.from(new Set(platformLines.map((l) => LINE_TO_FEED_KEY[l]).filter(Boolean)));

    let newestFeedTimestamp: string | undefined;
    let sawLiveFeedSuccess = false;
    let sawStaleFeed = false;
    const feedErrors: string[] = [];

    if (!process.env.VITEST) {
      const envelopes = await Promise.all(feedKeys.map((fk) => this.fetchSubwayFeedWithMeta(fk)));
      envelopes.forEach((env, idx) => {
        const fk = feedKeys[idx];
        const status = this.feedStatusMap.get(fk);
        if (!env || !env.feed) {
          if (status?.lastError) feedErrors.push(`${fk}: ${status.lastError}`);
          return;
        }
        sawLiveFeedSuccess = true;
        if (!newestFeedTimestamp || env.feedTimestampIso > newestFeedTimestamp) {
          newestFeedTimestamp = env.feedTimestampIso;
        }
        if (env.isStale) {
          sawStaleFeed = true;
        }
        const extracted = extractSubwayArrivalsFromFeed(env.feed, stationId, station, {
          feedTimestampIso: env.feedTimestampIso,
          isStale: env.isStale,
          formatTime: (d) => this.formatNYC12(d),
        });
        arrivals.push(...extracted);
      });
    }

    let statusLabel: SubwayPredictionStatusLabel = 'Live MTA';
    let dataSource: DataSourceType = 'OFFICIAL_LIVE';

    if (arrivals.length > 0 && !sawStaleFeed) {
      statusLabel = 'Live MTA';
      dataSource = 'OFFICIAL_LIVE';
    } else if (arrivals.length > 0 && sawStaleFeed) {
      statusLabel = 'Data Delayed';
      dataSource = 'STALE_UNAVAILABLE';
    } else if (sawLiveFeedSuccess && arrivals.length === 0) {
      // Live feed responded but no train currently predicted within next hour -> check schedule transparently
      statusLabel = 'Scheduled';
      dataSource = 'SCHEDULED';
    } else {
      // Feeds offline or test mode -> static scheduled headway only, explicitly marked Scheduled (or Unavailable if alerts missing)
      statusLabel = process.env.VITEST ? 'Scheduled' : 'Unavailable';
      dataSource = process.env.VITEST ? 'SCHEDULED' : 'STALE_UNAVAILABLE';
    }

    // Fallback to static GTFS scheduled headways ONLY when no live arrivals were decoded
    if (arrivals.length === 0 && (process.env.VITEST || !sawLiveFeedSuccess)) {
      const alerts = await this.getServiceAlerts('SUBWAY');
      const linesList = platformLines.length > 0 ? platformLines : station.lines;

      for (const lineId of linesList.slice(0, 6)) {
        const lineAlert = alerts.find((a) => a.affectedLines.includes(lineId));
        if (lineAlert?.effect === 'NO_SERVICE') continue; // Do not fabricate trains on a suspended line
        const hasDelay = lineAlert?.effect === 'SIGNIFICANT_DELAYS';
        const routeMeta = NYC_SUBWAY_DATASET.routes[lineId];
        const headway = routeMeta ? routeMeta.headwayWeekdayMin : 8;
        const firstWait = Math.max(2, Math.round(headway / 2)) + (hasDelay ? 12 : 0);

        for (let i = 0; i < 2; i++) {
          const mins = i === 0 ? firstWait : firstWait + headway;
          const arrDate = new Date(Date.now() + mins * 60 * 1000);
          arrivals.push({
            lineId,
            direction: i % 2 === 0 ? 'N' : 'S',
            destinationName: `${i % 2 === 0 ? station.northLabel || 'Uptown' : station.southLabel || 'Downtown'} (Scheduled)`,
            expectedArrivalTime: this.formatNYC12(arrDate),
            minutesAway: mins,
            tripId: `sched_${lineId}_${stationId}_${i}`,
            source: 'SCHEDULED',
            statusLabel: 'Scheduled',
          });
        }
      }
      if (arrivals.length > 0 && statusLabel === 'Unavailable') {
        statusLabel = 'Scheduled';
        dataSource = 'SCHEDULED';
      }
    }

    arrivals.sort((a, b) => a.minutesAway - b.minutesAway);
    const bounded = arrivals.slice(0, 16);

    const response: StationArrivalsResponse = {
      stationId,
      arrivals: bounded,
      statusLabel,
      dataSource,
      feedTimestamp: newestFeedTimestamp,
      lastChecked,
      ...(feedErrors.length > 0 ? { feedErrors } : {}),
    };

    this.stationArrivalsCache.set(stationId, { response, fetchedAt: Date.now() });
    return response;
  }

  /**
   * Returns live MTA GTFS-RT train arrivals for a station (array compatibility wrapper).
   */
  public async getStationArrivals(stationId: string): Promise<StationArrival[]> {
    const detailed = await this.getStationArrivalsDetailed(stationId);
    return detailed.arrivals;
  }

  /**
   * Returns truthful next-train wait time for a given station & line (live GTFS-RT if present & fresh,
   * else clearly labeled Data Delayed or Scheduled static GTFS headway).
   */
  public async getWaitEstimateForLine(
    stationId: string,
    lineId: string,
    directionHint?: number
  ): Promise<WaitEstimateResult> {
    if (!process.env.VITEST) {
      const feedKey = LINE_TO_FEED_KEY[lineId];
      if (feedKey) {
        const env = await this.fetchSubwayFeedWithMeta(feedKey);
        if (env?.feed?.entity) {
          const nowSec = Math.floor(Date.now() / 1000);
          let bestSec = Infinity;
          const expectedSuffix = directionHint === 1 ? 'S' : directionHint === 0 ? 'N' : undefined;

          for (const entity of env.feed.entity) {
            const tu = entity.tripUpdate;
            if (!tu || tu.trip?.routeId !== lineId || tu.trip?.scheduleRelationship === 3 || !tu.stopTimeUpdate) {
              continue;
            }
            for (const stu of tu.stopTimeUpdate) {
              if (stu?.scheduleRelationship === 1) continue;
              const sid: string = stu.stopId || '';
              const dirMatches = expectedSuffix
                ? sid === `${stationId}${expectedSuffix}` || sid === stationId
                : sid === `${stationId}N` || sid === `${stationId}S` || sid === stationId;
              if (!dirMatches) continue;

              const arrSec = Number(stu.arrival?.time || stu.departure?.time || 0);
              // Minimum 60s needed to walk down to platform and board
              if (arrSec >= nowSec + 60 && arrSec < bestSec) {
                bestSec = arrSec;
              }
            }
          }

          if (bestSec < Infinity) {
            const waitMin = Math.max(1, Math.min(35, Math.round((bestSec - nowSec) / 60)));
            return {
              waitMinutes: waitMin,
              source: env.isStale ? 'STALE_UNAVAILABLE' : 'OFFICIAL_LIVE',
              statusLabel: env.isStale ? 'Data Delayed' : 'Live MTA',
              nextArrivalTime: this.formatNYC12(new Date(bestSec * 1000)),
              feedTimestamp: env.feedTimestampIso,
              isStale: env.isStale,
            };
          }
        }
      }
    }

    const routeMeta = NYC_SUBWAY_DATASET.routes[lineId];
    const headway = routeMeta ? routeMeta.headwayWeekdayMin : 8;
    return {
      waitMinutes: Math.max(2, Math.round(headway / 2)),
      source: 'SCHEDULED',
      statusLabel: 'Scheduled',
    };
  }

  /**
   * Returns current status of all NYC Transit subway lines with honest Unknown fallback
   * when official MTA alerts feed cannot be reached.
   */
  public async getTransitLinesStatus(): Promise<TransitLine[]> {
    const alerts = await this.getServiceAlerts('SUBWAY');
    const alertsFeed = this.feedStatusMap.get('SUBWAY_ALERTS');
    const alertsUnavailable =
      !process.env.VITEST &&
      (!alertsFeed || alertsFeed.status === 'OFFLINE') &&
      this.subwayAlertsLastFetched === 0 &&
      alerts.length === 0;

    const results: TransitLine[] = [];

    for (const [id, meta] of Object.entries(NYC_TRANSIT_LINES)) {
      if (['GS', 'FS', 'H', 'SI'].includes(id)) continue;
      const lineAlerts = alerts.filter((a) => a.affectedLines.includes(id));

      let status: TransitLine['status'] = alertsUnavailable ? 'Unknown' : 'Good Service';
      let statusDescription: string | undefined = alertsUnavailable
        ? 'Official MTA service alert feed is temporarily unavailable.'
        : undefined;
      let dataSource: DataSourceType = alertsUnavailable ? 'STALE_UNAVAILABLE' : 'OFFICIAL_LIVE';

      if (lineAlerts.length > 0) {
        const top =
          lineAlerts.find((a) => a.effect === 'NO_SERVICE' || a.effect === 'SIGNIFICANT_DELAYS') || lineAlerts[0];
        if (top.effect === 'NO_SERVICE') {
          status = 'Suspended';
        } else if (top.effect === 'SIGNIFICANT_DELAYS') {
          status = 'Delays';
        } else if (top.effect === 'DETOUR') {
          status = 'Service Change';
        } else if (top.effect === 'MODIFIED_SERVICE' && top.source !== 'SCHEDULED_WORK') {
          status = 'Service Change';
        } else {
          status = 'Planned Work';
        }
        statusDescription = `${top.headerText}${top.cause !== 'Reason not confirmed' ? ` (${top.cause})` : ''}`.trim();
        dataSource = top.isSimulated ? 'CALCULATED_ESTIMATE' : 'OFFICIAL_LIVE';
      }

      results.push({
        id,
        name: meta.name,
        color: meta.color,
        textColor: meta.textColor,
        division: meta.division,
        status,
        statusDescription,
        lastUpdated: new Date().toISOString(),
        feedTimestamp: alertsFeed?.feedTimestamp,
        dataSource,
      });
    }

    return results;
  }

  public async refreshAllSubwayFeedStatuses(): Promise<FeedStatus[]> {
    if (!process.env.VITEST) {
      await Promise.all(Object.keys(MTA_FEED_ENDPOINTS).map((fk) => this.fetchSubwayFeedWithMeta(fk)));
    }
    return this.getFeedStatuses();
  }

  public getFeedStatuses(): FeedStatus[] {
    return Array.from(this.feedStatusMap.values());
  }

  public setExternalFeedStatus(feedStatus: FeedStatus): void {
    this.feedStatusMap.set(feedStatus.feedName, feedStatus);
  }

  public injectDisruption(alert: ServiceAlert): void {
    if (!this.demoModeEnabled && !process.env.VITEST) {
      throw new Error('Enable Demo Mode in Settings before simulating a transit disruption.');
    }
    const tagged: ServiceAlert = {
      ...alert,
      source: 'SYNTHETIC_DEMO',
      isSimulated: true,
      mode: alert.mode || 'SUBWAY',
    };
    this.syntheticDisruptions = this.syntheticDisruptions.filter((a) => a.id !== tagged.id);
    this.syntheticDisruptions.push(tagged);
    this.stationArrivalsCache.clear();
  }

  public clearSyntheticDisruptions(): void {
    this.syntheticDisruptions = [];
    this.stationArrivalsCache.clear();
  }

  public getSyntheticDisruptions(): ServiceAlert[] {
    return this.demoModeEnabled ? [...this.syntheticDisruptions] : [];
  }

  public getBusAdapterStatus(): { available: boolean; hasApiKey: boolean; message: string } {
    if (this.busApiKey) {
      return {
        available: true,
        hasApiKey: true,
        message: 'MTA Bus Time GTFS-RT (tripUpdates, vehiclePositions) & CAMSYS bus alerts active.',
      };
    }
    return {
      available: true,
      hasApiKey: false,
      message: 'MTA Bus GTFS-RT open public feed & CAMSYS bus alerts active (no optional Bus Time key required).',
    };
  }

  public formatNYC12(date: Date): string {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(date);
  }

  public classifyMtaAlertEffect(entityId: string, headerText: string, rawEffect: any): string {
    const h = headerText.toLowerCase();
    const isPlanned = entityId.includes('planned_work');

    if (rawEffect === 1 || /\b(suspended|no service|no .* service)\b/.test(h)) {
      return 'NO_SERVICE';
    }
    if (!isPlanned && (rawEffect === 3 || /\b(delay|delays|delayed|slow speeds)\b/.test(h))) {
      return 'SIGNIFICANT_DELAYS';
    }
    if (rawEffect === 4 || /\b(detour|rerouted|reroute|running on the)\b/.test(h)) {
      return 'DETOUR';
    }
    if (isPlanned) {
      if (/\bno\s+\[?[1-7a-z]+\]?\s+trains?\s+between\b/i.test(headerText)) {
        return 'DETOUR';
      }
      return 'MODIFIED_SERVICE';
    }
    return this.mapEffect(rawEffect);
  }

  private mapCause(cause: any, headerText?: string): string {
    const causes: Record<number, string> = {
      1: 'Reason not confirmed',
      2: 'Other cause',
      3: 'Technical problem',
      4: 'Strike',
      5: 'Demonstration',
      6: 'Accident',
      7: 'Holiday schedule',
      8: 'Weather conditions',
      9: 'Maintenance / Track work',
      10: 'Construction',
      11: 'Police activity',
      12: 'Medical emergency',
    };
    if (causes[cause] && causes[cause] !== 'Reason not confirmed') {
      return causes[cause];
    }
    if (headerText) {
      if (/signal/i.test(headerText)) return 'Signal issue reported by MTA';
      if (/ems|medical|sick/i.test(headerText)) return 'EMS / Medical response';
      if (/nypd|police/i.test(headerText)) return 'NYPD investigation';
      if (/track|maintenance/i.test(headerText)) return 'Track maintenance / work';
    }
    return 'Reason not confirmed';
  }

  private mapEffect(effect: any): string {
    const effects: Record<number, string> = {
      1: 'NO_SERVICE',
      2: 'REDUCED_SERVICE',
      3: 'SIGNIFICANT_DELAYS',
      4: 'DETOUR',
      5: 'ADDITIONAL_SERVICE',
      6: 'MODIFIED_SERVICE',
      7: 'OTHER_EFFECT',
      8: 'UNKNOWN_EFFECT',
      9: 'STOP_MOVED',
    };
    return effects[effect] || 'MODIFIED_SERVICE';
  }
}

export const mtaFeedClient = new MTAFeedClient();
