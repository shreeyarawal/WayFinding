import { FeedStatus, ServiceAlert, TransitLine, DataSourceType } from '@shared/types.js';
import { NYC_TRANSIT_LINES } from '../../shared/transitLines.js';
import { NYC_SUBWAY_DATASET, NYC_SUBWAY_STATIONS } from './stations.js';
import GtfsRealtimeBindings from 'gtfs-realtime-bindings';

/**
 * Official MTA GTFS-Realtime endpoints
 * MTA open data endpoints operate without an API key or accept optional x-api-key.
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
};

const LINE_TO_FEED_KEY: Record<string, string> = {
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
  expectedArrivalTime: string; // HH:mm AM/PM
  minutesAway: number;
  tripId: string;
  source: DataSourceType;
}

export interface WaitEstimateResult {
  waitMinutes: number;
  source: DataSourceType;
  nextArrivalTime?: string;
}

export class MTAFeedClient {
  private apiKey?: string;
  private busApiKey?: string;
  private cacheTTLMs = 30000; // 30 seconds cache
  private staleThresholdMs = 90000; // 90 seconds threshold

  // Feed health & decoded caches
  private feedStatusMap: Map<string, FeedStatus> = new Map();
  private rawFeedCache: Map<string, { feed: any; timestamp: number }> = new Map();
  private cachedAlerts: ServiceAlert[] = [];
  private alertsLastFetched: number = 0;

  // Live trip updates cache: stopId -> StationArrival[]
  private stationArrivalsCache: Map<string, { arrivals: StationArrival[]; timestamp: number }> = new Map();

  // Injected synthetic disruptions for explicit Demo/Testing hooks
  private syntheticDisruptions: ServiceAlert[] = [];
  private demoModeEnabled: boolean = Boolean(process.env.VITEST);

  constructor(apiKey?: string, busApiKey?: string) {
    this.apiKey = apiKey || process.env.MTA_API_KEY;
    this.busApiKey = busApiKey || process.env.MTA_BUS_API_KEY;
    this.initializeFeedStatuses();
  }

  private initializeFeedStatuses(): void {
    for (const feedKey of Object.keys(MTA_FEED_ENDPOINTS)) {
      this.feedStatusMap.set(feedKey, {
        feedName: feedKey,
        status: 'ONLINE',
        lastSuccessTimestamp: new Date().toISOString(),
        itemCount: 0,
        isStale: false,
      });
    }
  }

  public setDemoMode(enabled: boolean): void {
    this.demoModeEnabled = enabled;
    this.stationArrivalsCache.clear();
  }

  public isDemoMode(): boolean {
    return this.demoModeEnabled;
  }

  /**
   * Fetches and decodes real GTFS-RT Protocol Buffer feed from MTA with 30s cache.
   */
  public async fetchSubwayProtobufFeed(feedKey: string): Promise<any | null> {
    const cachedRaw = this.rawFeedCache.get(feedKey);
    if (cachedRaw && Date.now() - cachedRaw.timestamp < this.cacheTTLMs) {
      return cachedRaw.feed;
    }

    const url = MTA_FEED_ENDPOINTS[feedKey];
    if (!url) return null;

    try {
      const headers: Record<string, string> = {
        Accept: 'application/x-protobuf',
      };
      if (this.apiKey) {
        headers['x-api-key'] = this.apiKey;
      }

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);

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

      this.feedStatusMap.set(feedKey, {
        feedName: feedKey,
        status: 'ONLINE',
        lastSuccessTimestamp: new Date().toISOString(),
        itemCount: feed.entity.length,
        isStale: false,
      });

      this.rawFeedCache.set(feedKey, { feed, timestamp: Date.now() });
      return feed;
    } catch (err: any) {
      const current = this.feedStatusMap.get(feedKey);
      const isStale = current
        ? Date.now() - new Date(current.lastSuccessTimestamp).getTime() > this.staleThresholdMs
        : true;

      this.feedStatusMap.set(feedKey, {
        feedName: feedKey,
        status: isStale ? 'DEGRADED' : 'ONLINE',
        lastSuccessTimestamp: current?.lastSuccessTimestamp || new Date().toISOString(),
        lastError: err.message,
        itemCount: current?.itemCount || 0,
        isStale,
      });

      return null;
    }
  }

  /**
   * Fetches official MTA GTFS-RT service alerts (active now) or returns synthetic disruptions.
   */
  public async getServiceAlerts(): Promise<ServiceAlert[]> {
    const nowMs = Date.now();
    const nowSec = Math.floor(nowMs / 1000);

    if (!this.demoModeEnabled && nowMs - this.alertsLastFetched > this.cacheTTLMs) {
      try {
        const feed = await this.fetchSubwayProtobufFeed('SUBWAY_ALERTS');
        if (feed && feed.entity) {
          const parsed: ServiceAlert[] = [];
          for (const entity of feed.entity) {
            if (!entity.alert) continue;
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
                if (ie.routeId) affectedLines.push(ie.routeId);
                if (ie.stopId) {
                  const parentId = ie.stopId.replace(/[NS]$/, '');
                  affectedStationIds.push(parentId);
                }
              }
            }

            const header = alert.headerText?.translation?.[0]?.text || 'Service Advisory';
            const description = alert.descriptionText?.translation?.[0]?.text || '';
            const effect = this.classifyMtaAlertEffect(entity.id || '', header, alert.effect);

            parsed.push({
              id: entity.id || `alert-${parsed.length}`,
              source: String(entity.id || '').includes('planned_work') ? 'SCHEDULED_WORK' : 'MTA_GTFS_RT',
              affectedLines: Array.from(new Set(affectedLines)),
              affectedStationIds: Array.from(new Set(affectedStationIds)),
              headerText: header.trim(),
              descriptionText: description.trim(),
              cause: this.mapCause(alert.cause, header),
              effect,
              activePeriod: {
                start: alert.activePeriod?.[0]?.start
                  ? new Date(Number(alert.activePeriod[0].start) * 1000).toISOString()
                  : new Date().toISOString(),
                end: alert.activePeriod?.[0]?.end
                  ? new Date(Number(alert.activePeriod[0].end) * 1000).toISOString()
                  : undefined,
              },
              lastUpdated: new Date().toISOString(),
            });
          }
          this.cachedAlerts = parsed;
          this.alertsLastFetched = nowMs;
        }
      } catch {
        // Retain prior cached alerts if transient error
      }
    }

    return [...this.cachedAlerts, ...this.syntheticDisruptions];
  }

  /**
   * Returns live MTA GTFS-RT train arrivals for a station, falling back cleanly
   * to clearly labeled SCHEDULED static GTFS headway estimates only when live feeds
   * are unavailable or unpopulated.
   */
  public async getStationArrivals(stationId: string): Promise<StationArrival[]> {
    const cached = this.stationArrivalsCache.get(stationId);
    if (cached && Date.now() - cached.timestamp < this.cacheTTLMs) {
      return cached.arrivals;
    }

    const station = NYC_SUBWAY_STATIONS.find(s => s.id === stationId);
    if (!station) return [];

    const arrivals: StationArrival[] = [];
    const nowSec = Math.floor(Date.now() / 1000);
    const platformLines = station.platformLines && station.platformLines.length > 0 ? station.platformLines : station.lines;

    // 1. Attempt live MTA GTFS-RT feed extraction when not in isolated demo/test mode
    if (!this.demoModeEnabled) {
      const feedKeys = Array.from(
        new Set(platformLines.map(l => LINE_TO_FEED_KEY[l]).filter(Boolean))
      );

      const feeds = await Promise.all(feedKeys.map(fk => this.fetchSubwayProtobufFeed(fk)));
      for (const feed of feeds) {
        if (!feed || !feed.entity) continue;
        for (const entity of feed.entity) {
          const tu = entity.tripUpdate;
          if (!tu || !tu.stopTimeUpdate) continue;
          const routeId = tu.trip?.routeId;
          if (!routeId) continue;

          for (const stu of tu.stopTimeUpdate) {
            const rawStopId: string = stu.stopId || '';
            if (rawStopId !== `${stationId}N` && rawStopId !== `${stationId}S` && rawStopId !== stationId) {
              continue;
            }
            const arrSec = Number(stu.arrival?.time || stu.departure?.time || 0);
            if (!arrSec || arrSec < nowSec - 15 || arrSec > nowSec + 3600) continue;

            const minsAway = Math.max(0, Math.round((arrSec - nowSec) / 60));
            const dir: 'N' | 'S' = rawStopId.endsWith('S') ? 'S' : 'N';
            const arrivalDate = new Date(arrSec * 1000);
            const destLabel =
              dir === 'N'
                ? station.northLabel || 'Uptown / Northbound'
                : station.southLabel || 'Downtown / Southbound';

            arrivals.push({
              lineId: routeId,
              direction: dir,
              destinationName: destLabel,
              expectedArrivalTime: this.formatNYC12(arrivalDate),
              minutesAway: minsAway,
              tripId: tu.trip?.tripId || `${routeId}_${stationId}_${arrSec}`,
              source: 'OFFICIAL_LIVE',
            });
          }
        }
      }
    }

    // 2. Fallback to SCHEDULED static GTFS headway estimates (never mislabeled as OFFICIAL_LIVE!)
    if (arrivals.length === 0) {
      const alerts = await this.getServiceAlerts();
      const linesList = platformLines.length > 0 ? platformLines : station.lines;

      for (const lineId of linesList.slice(0, 6)) {
        const lineAlert = alerts.find(a => a.affectedLines.includes(lineId));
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
            destinationName: `${i % 2 === 0 ? (station.northLabel || 'Uptown') : (station.southLabel || 'Downtown')} (Scheduled)`,
            expectedArrivalTime: this.formatNYC12(arrDate),
            minutesAway: mins,
            tripId: `sched_${lineId}_${stationId}_${i}`,
            source: 'SCHEDULED',
          });
        }
      }
    }

    arrivals.sort((a, b) => a.minutesAway - b.minutesAway);
    const bounded = arrivals.slice(0, 16);
    this.stationArrivalsCache.set(stationId, { arrivals: bounded, timestamp: Date.now() });
    return bounded;
  }

  /**
   * Returns truthful next-train wait time for a given station & line (live GTFS-RT if present, else static headway/2).
   */
  public async getWaitEstimateForLine(stationId: string, lineId: string): Promise<WaitEstimateResult> {
    if (!this.demoModeEnabled) {
      const feedKey = LINE_TO_FEED_KEY[lineId];
      if (feedKey) {
        const feed = await this.fetchSubwayProtobufFeed(feedKey);
        if (feed?.entity) {
          const nowSec = Math.floor(Date.now() / 1000);
          let bestSec = Infinity;
          for (const entity of feed.entity) {
            const tu = entity.tripUpdate;
            if (!tu || tu.trip?.routeId !== lineId || !tu.stopTimeUpdate) continue;
            for (const stu of tu.stopTimeUpdate) {
              const sid: string = stu.stopId || '';
              if (sid === `${stationId}N` || sid === `${stationId}S` || sid === stationId) {
                const arrSec = Number(stu.arrival?.time || stu.departure?.time || 0);
                // Minimum 60s needed to board upon reaching platform
                if (arrSec >= nowSec + 60 && arrSec < bestSec) {
                  bestSec = arrSec;
                }
              }
            }
          }
          if (bestSec < Infinity) {
            const waitMin = Math.max(1, Math.min(25, Math.round((bestSec - nowSec) / 60)));
            return {
              waitMinutes: waitMin,
              source: 'OFFICIAL_LIVE',
              nextArrivalTime: this.formatNYC12(new Date(bestSec * 1000)),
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
    };
  }

  /**
   * Returns current status of all NYC Transit subway lines
   */
  public async getTransitLinesStatus(): Promise<TransitLine[]> {
    const alerts = await this.getServiceAlerts();
    const results: TransitLine[] = [];

    for (const [id, meta] of Object.entries(NYC_TRANSIT_LINES)) {
      if (['GS', 'FS', 'H', 'SI'].includes(id)) continue; // Avoid duplicate shuttle entries in status cards
      const lineAlerts = alerts.filter(a => a.affectedLines.includes(id));

      let status: TransitLine['status'] = 'Good Service';
      let statusDescription: string | undefined = undefined;

      if (lineAlerts.length > 0) {
        const top =
          lineAlerts.find(a => a.effect === 'NO_SERVICE' || a.effect === 'SIGNIFICANT_DELAYS') || lineAlerts[0];
        if (top.effect === 'NO_SERVICE') {
          status = 'Suspended';
        } else if (top.effect === 'SIGNIFICANT_DELAYS') {
          status = 'Delays';
        } else if (top.effect === 'DETOUR') {
          status = 'Service Change';
        } else {
          status = 'Planned Work';
        }
        statusDescription = `${top.headerText}${top.cause !== 'Reason not confirmed' ? ` (${top.cause})` : ''}`.trim();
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
      });
    }

    return results;
  }

  public getFeedStatuses(): FeedStatus[] {
    return Array.from(this.feedStatusMap.values());
  }

  public injectDisruption(alert: ServiceAlert): void {
    this.syntheticDisruptions = this.syntheticDisruptions.filter(a => a.id !== alert.id);
    this.syntheticDisruptions.push(alert);
    this.stationArrivalsCache.clear();
  }

  public clearSyntheticDisruptions(): void {
    this.syntheticDisruptions = [];
    this.stationArrivalsCache.clear();
  }

  public getSyntheticDisruptions(): ServiceAlert[] {
    return [...this.syntheticDisruptions];
  }

  public getBusAdapterStatus(): { available: boolean; message: string } {
    if (!this.busApiKey) {
      return {
        available: false,
        message: 'MTA Bus Time API key not configured. Scheduled GTFS timetables used; real-time bus GPS disabled.',
      };
    }
    return {
      available: true,
      message: 'MTA Bus Time adapter active.',
    };
  }

  private formatNYC12(date: Date): string {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(date);
  }

  private classifyMtaAlertEffect(entityId: string, headerText: string, rawEffect: any): string {
    const h = headerText.toLowerCase();
    const isPlanned = entityId.includes('planned_work');

    if (rawEffect === 1 || /\b(suspended|no service)\b/.test(h)) {
      return 'NO_SERVICE';
    }
    if (!isPlanned && (rawEffect === 3 || /\b(delay|delays|delayed|slow speeds)\b/.test(h))) {
      return 'SIGNIFICANT_DELAYS';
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
