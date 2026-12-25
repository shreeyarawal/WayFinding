import {
  CommuteStatus,
  DataSourceType,
  LegStep,
  NearbyTransitCandidate,
  RouteCategory,
  RouteOption,
  ServiceAlert,
  Station,
  TripPlanDetailedResponse,
  TripRequest,
  WalkDataSource,
} from '@shared/types.js';
import { NYC_TRANSIT_LINES } from '../../shared/transitLines.js';
import { NYC_SUBWAY_DATASET, subwaySpatialIndex } from '../transit/stations.js';
import { StationTrie, stationTrie } from '../transit/autocomplete.js';
import { mtaFeedClient } from '../transit/feedClient.js';
import { busFeedClient, normalizeBusRouteId } from '../transit/busFeedClient.js';
import { recurrenceEngine } from '../schedules/recurrence.js';
import {
  busRouteMap,
  busStopMap,
  findNearbyBusStops,
  getAllBusStops,
  NYC_BUS_LINES,
} from '../transit/buses.js';
import {
  findNearbyTransitOptions,
  geocodeNYCAddress,
  geocodeWithNominatim,
  NYC_CURATED_PLACES,
} from '../transit/places.js';
import { haversineMeters } from '../transit/spatialIndex.js';
import { getPedestrianWalkRoute, PedestrianRouteResult, pickBestStationEntrance } from './pedestrian.js';
import { subwayGraph, SubwayPathSolution } from './subwayGraph.js';
import { calculateRideshareComparison } from './rideshare.js';
import { dbStore } from '../db/store.js';

interface ResolvedPoint {
  name: string;
  address?: string;
  latitude: number;
  longitude: number;
  isStation: boolean;
  stationId?: string;
}

interface CandidateStationWalk {
  candidate: NearbyTransitCandidate;
  station: Station;
  walk: PedestrianRouteResult;
  entranceLabel: string;
}

export class TransitRouter {
  private stationTrie: StationTrie;

  constructor(trie: StationTrie) {
    this.stationTrie = trie;
  }

  /**
   * Backwards-compatible entry point returning prioritized RouteOption[].
   */
  public async planTrip(request: TripRequest): Promise<RouteOption[]> {
    const detailed = await this.planTripDetailed(request);
    return detailed.routes;
  }

  /**
   * Full Google Maps-style door-to-door trip planner returning routes, nearby station options
   * with real pedestrian street geometry, resolved endpoints, and provenance metadata.
   */
  public async planTripDetailed(request: TripRequest): Promise<TripPlanDetailedResponse> {
    // 1. Resolve Origin and Destination coordinates
    const [originPoint, destPoint] = await Promise.all([
      this.resolveLocationAsync(request.originName, request.originStationId, request.originCoordinates),
      this.resolveLocationAsync(request.destinationName, request.destinationStationId, request.destinationCoordinates),
    ]);

    if (!originPoint || !destPoint) {
      throw new Error(
        `Could not locate "${!originPoint ? request.originName : request.destinationName}". Please enter a valid NYC street address, landmark, or station.`
      );
    }

    const directMeters = haversineMeters(
      originPoint.latitude,
      originPoint.longitude,
      destPoint.latitude,
      destPoint.longitude
    );
    if (directMeters < 50) {
      throw new Error('Origin and destination stations are the same.');
    }

    // 2. Fetch live/cached official MTA subway & bus alerts
    const alerts = await mtaFeedClient.getServiceAlerts('ALL');
    const disruptedLines = new Set<string>();
    const suspendedLines = new Set<string>();
    for (const a of alerts) {
      if (a.effect === 'NO_SERVICE') {
        a.affectedLines.forEach(l => suspendedLines.add(l));
      } else if (a.effect === 'SIGNIFICANT_DELAYS') {
        a.affectedLines.forEach(l => disruptedLines.add(l));
      }
    }

    // 3. Target Arrival / Departure Timing
    const { targetArrivalDate, targetTimeStr, bufferMinutes, isWeekend } = this.resolveTiming(request);
    const preferredModes = request.preferredModes || ['subway', 'bus', 'walk'];
    const accessibleOnly = Boolean(request.accessibleOnly);
    const skipNetworkWalk = Boolean(process.env.VITEST);

    // 4. Spatial Grid + Real Pedestrian Street Routing for bounded candidate stations & bus stops
    const [originNearby, destNearby] = await Promise.all([
      findNearbyTransitOptions(originPoint.latitude, originPoint.longitude, {
        stationLimit: 4,
        busLimit: 4,
        accessibleOnly,
        entranceMode: 'entry',
        skipNetworkWalk,
      }),
      findNearbyTransitOptions(destPoint.latitude, destPoint.longitude, {
        stationLimit: 4,
        busLimit: 4,
        accessibleOnly,
        entranceMode: 'exit',
        skipNetworkWalk,
      }),
    ]);

    const originStationWalks = await this.buildStationCandidateWalks(
      originPoint,
      originNearby.stations,
      request.preferredOriginStationId || (originPoint.isStation ? originPoint.stationId : undefined),
      'entry',
      accessibleOnly,
      skipNetworkWalk
    );
    const destStationWalks = await this.buildStationCandidateWalks(
      destPoint,
      destNearby.stations,
      request.preferredDestinationStationId || (destPoint.isStation ? destPoint.stationId : undefined),
      'exit',
      accessibleOnly,
      skipNetworkWalk
    );

    const walkProvider: WalkDataSource =
      originStationWalks[0]?.walk.walkSource ||
      destStationWalks[0]?.walk.walkSource ||
      'APPROXIMATE_GRID';

    // Narrow to explicit preferred station if user explicitly clicked a station chip override
    const effectiveOriginWalks = request.preferredOriginStationId
      ? originStationWalks.filter(w => w.station.id === request.preferredOriginStationId)
      : originStationWalks;
    const effectiveDestWalks = request.preferredDestinationStationId
      ? destStationWalks.filter(w => w.station.id === request.preferredDestinationStationId)
      : destStationWalks;

    const finalOriginWalks = effectiveOriginWalks.length > 0 ? effectiveOriginWalks : originStationWalks;
    const finalDestWalks = effectiveDestWalks.length > 0 ? effectiveDestWalks : destStationWalks;

    const candidateRoutes: RouteOption[] = [];

    // 5A. Direct Walking Option (under 2.0 km)
    if (directMeters <= 2000 && preferredModes.includes('walk')) {
      const walkRes = await getPedestrianWalkRoute(
        originPoint.latitude,
        originPoint.longitude,
        destPoint.latitude,
        destPoint.longitude,
        { skipNetwork: skipNetworkWalk, timeoutMs: 2200 }
      );
      candidateRoutes.push(
        this.buildDirectWalkRoute(originPoint, destPoint, walkRes, targetArrivalDate, request.mode, bufferMinutes)
      );
    }

    // 5B. Subway Multimodal Options via Static GTFS Dijkstra Graph
    if (preferredModes.includes('subway') && finalOriginWalks.length > 0 && finalDestWalks.length > 0) {
      const originGraphCands = finalOriginWalks.map(w => ({
        stationId: w.station.id,
        walkSeconds: (originPoint.isStation && originPoint.stationId === w.station.id ? 0 : w.walk.durationMinutes) * 60,
      }));
      const destGraphCands = finalDestWalks.map(w => ({
        stationId: w.station.id,
        walkSeconds: (destPoint.isStation && destPoint.stationId === w.station.id ? 0 : w.walk.durationMinutes) * 60,
      }));

      // Variant 1: Fastest Overall (with real disruption delays factored)
      const fastestSols = subwayGraph.findOptimalPaths({
        originCandidates: originGraphCands,
        destCandidates: destGraphCands,
        disruptedLines,
        suspendedLines,
        transferPenaltySec: 120,
        walkMultiplier: 1.0,
        accessibleOnly,
        isWeekend,
      });

      // Variant 2: Fewest Transfers (strongly avoids unnecessary transfers)
      const fewestTransferSols = subwayGraph.findOptimalPaths({
        originCandidates: originGraphCands,
        destCandidates: destGraphCands,
        disruptedLines,
        suspendedLines,
        transferPenaltySec: 720,
        walkMultiplier: 1.0,
        accessibleOnly,
        maxTransfers: 1,
        isWeekend,
      });

      // Variant 3: Least Walking (prioritizes shortest street walk)
      const leastWalkSols = subwayGraph.findOptimalPaths({
        originCandidates: originGraphCands,
        destCandidates: destGraphCands,
        disruptedLines,
        suspendedLines,
        transferPenaltySec: 120,
        walkMultiplier: 2.5,
        accessibleOnly,
        isWeekend,
      });

      // Variant 4: Disruption Bypass Alternative (actively avoids any disrupted lines)
      const bypassSols =
        disruptedLines.size > 0
          ? subwayGraph.findOptimalPaths({
              originCandidates: originGraphCands,
              destCandidates: destGraphCands,
              disruptedLines,
              suspendedLines,
              avoidLines: disruptedLines,
              transferPenaltySec: 60,
              walkMultiplier: 1.0,
              accessibleOnly,
              isWeekend,
            })
          : [];

      // Variant 5: Verified ADA Accessible Route (only if non-accessible pass might pick non-ADA stops)
      const adaSols = !accessibleOnly
        ? subwayGraph.findOptimalPaths({
            originCandidates: originGraphCands,
            destCandidates: destGraphCands,
            disruptedLines,
            suspendedLines,
            accessibleOnly: true,
            isWeekend,
          })
        : [];

      const solPool: Array<{ sol: SubwayPathSolution; hintCategory?: RouteCategory }> = [];
      fastestSols.slice(0, 2).forEach((sol, idx) => solPool.push({ sol, hintCategory: idx === 0 ? 'FASTEST' : undefined }));
      fewestTransferSols.slice(0, 1).forEach(sol => solPool.push({ sol, hintCategory: 'FEWEST_TRANSFERS' }));
      leastWalkSols.slice(0, 1).forEach(sol => solPool.push({ sol, hintCategory: 'LEAST_WALKING' }));
      bypassSols.slice(0, 2).forEach(sol => solPool.push({ sol, hintCategory: 'DISRUPTION_ALTERNATIVE' }));
      adaSols.slice(0, 1).forEach(sol => solPool.push({ sol, hintCategory: 'ACCESSIBLE' }));

      // Also if pinned/closest station route hits a disruption, explicitly evaluate it for comparison (Scenario F & E2E)
      if (disruptedLines.size > 0 && originGraphCands[0]) {
        const directNearestSols = subwayGraph.findOptimalPaths({
          originCandidates: [originGraphCands[0]],
          destCandidates: [destGraphCands[0]],
          disruptedLines: new Set(),
          suspendedLines: new Set(),
          transferPenaltySec: 120,
          isWeekend,
        });
        directNearestSols.slice(0, 1).forEach(sol => solPool.push({ sol }));
      }

      // Deduplicate solutions before fetching live wait estimates
      const seenSol = new Set<string>();
      const uniqueSols: Array<{ sol: SubwayPathSolution; hintCategory?: RouteCategory }> = [];
      for (const item of solPool) {
        const sig = `${item.sol.boardingStationId}>${item.sol.exitStationId}:${item.sol.segments.map(s => s.routeId).join('-')}`;
        if (!seenSol.has(sig)) {
          seenSol.add(sig);
          uniqueSols.push(item);
        }
      }

      for (let i = 0; i < uniqueSols.length; i++) {
        const { sol, hintCategory } = uniqueSols[i];
        const oWalkObj = finalOriginWalks.find(w => w.station.id === sol.boardingStationId) || finalOriginWalks[0];
        const dWalkObj = finalDestWalks.find(w => w.station.id === sol.exitStationId) || finalDestWalks[0];

        const route = await this.materializeSubwaySolution(
          sol,
          originPoint,
          destPoint,
          oWalkObj,
          dWalkObj,
          targetArrivalDate,
          request.mode,
          bufferMinutes,
          alerts,
          i,
          hintCategory
        );
        candidateRoutes.push(route);
      }
    }

    // 3.C Direct Bus Routes (345 official MTA bus routes + live GTFS-RT)
    if (preferredModes.includes('bus')) {
      const busOptions = await this.findDirectBusOptions(
        originPoint,
        destPoint,
        originNearby.busStops,
        destNearby.busStops,
        targetArrivalDate,
        request.mode,
        bufferMinutes,
        skipNetworkWalk,
        alerts
      );
      candidateRoutes.push(...busOptions);
    }

    // 5D. Multimodal Bus + Subway (always check when both modes enabled, especially useful when origin or dest walk > 6 min)
    if (preferredModes.includes('bus') && preferredModes.includes('subway') && finalDestWalks.length > 0) {
      const combined = await this.buildBusToSubwayOption(
        originPoint,
        destPoint,
        originNearby.busStops,
        finalDestWalks[0],
        disruptedLines,
        suspendedLines,
        alerts,
        targetArrivalDate,
        request.mode,
        bufferMinutes,
        isWeekend,
        skipNetworkWalk
      );
      if (combined) {
        candidateRoutes.push(combined);
      }
    }

    // 6. Rank and label genuine distinct options (do NOT invent fake filler alternatives)
    const ranked = this.rankAndLabelRoutes(candidateRoutes, request.mode, targetTimeStr, originPoint, destPoint);

    // 7. Attach Rideshare emergency backup (Uber & Lyft)
    const hasDisruption = ranked.some(r => r.status === 'DISRUPTED');
    const rideshare = calculateRideshareComparison(
      { name: originPoint.name, latitude: originPoint.latitude, longitude: originPoint.longitude },
      { name: destPoint.name, latitude: destPoint.latitude, longitude: destPoint.longitude },
      ranked[0]?.totalDurationMinutes || 30,
      hasDisruption
    );
    for (const r of ranked) {
      r.rideshare = rideshare;
    }

    // 8. Annotate nearbyOriginStations with recommended station based on overall trip duration (not merely nearest!)
    const bestStationId = ranked[0]?.boardingStationId;
    const nearbyOriginStations = originNearby.stations.map((st: NearbyTransitCandidate) => {
      const matchingRoute = ranked.find(r => r.boardingStationId === st.id);
      return {
        ...st,
        recommended: st.id === bestStationId,
        estimatedTotalTripMinutes: matchingRoute?.totalDurationMinutes,
      };
    });

    return {
      routes: ranked,
      originResolved: {
        name: originPoint.name,
        address: originPoint.address,
        latitude: originPoint.latitude,
        longitude: originPoint.longitude,
        stationId: originPoint.stationId,
      },
      destinationResolved: {
        name: destPoint.name,
        address: destPoint.address,
        latitude: destPoint.latitude,
        longitude: destPoint.longitude,
        stationId: destPoint.stationId,
      },
      nearbyOriginStations,
      nearbyOriginBusStops: originNearby.busStops,
      nearbyDestStations: destNearby.stations,
      nearbyDestBusStops: destNearby.busStops,
      routingProvider: 'MTA Static GTFS + GTFS-RT + Spatial Grid Dijkstra',
      walkProvider,
    };
  }

  private async buildStationCandidateWalks(
    point: ResolvedPoint,
    nearbyCandidates: NearbyTransitCandidate[],
    pinnedStationId: string | undefined,
    mode: 'entry' | 'exit',
    accessibleOnly: boolean,
    skipNetworkWalk: boolean
  ): Promise<CandidateStationWalk[]> {
    const out: CandidateStationWalk[] = [];
    const seen = new Set<string>();

    // Ensure pinned station is first if explicitly provided
    if (pinnedStationId) {
      const st = this.stationTrie.getStationById(pinnedStationId);
      if (st) {
        seen.add(st.id);
        const ent = pickBestStationEntrance(st, point.latitude, point.longitude, mode, accessibleOnly);
        const walk =
          point.isStation && point.stationId === st.id
            ? {
                distanceMeters: 0,
                durationMinutes: 0,
                pathCoordinates: [[point.latitude, point.longitude]] as Array<[number, number]>,
                instructions: [],
                walkSource: 'OSM_PEDESTRIAN_LIVE' as WalkDataSource,
              }
            : await getPedestrianWalkRoute(point.latitude, point.longitude, ent.latitude, ent.longitude, {
                skipNetwork: skipNetworkWalk,
                timeoutMs: 2000,
              });

        out.push({
          candidate: {
            id: st.id,
            name: st.name,
            mode: 'SUBWAY',
            lines: st.lines,
            borough: st.borough,
            latitude: ent.latitude,
            longitude: ent.longitude,
            entrance: ent.entrance,
            walkDistanceMeters: walk.distanceMeters,
            walkDurationMinutes: walk.durationMinutes,
            walkSource: walk.walkSource,
            accessible: st.accessible,
          },
          station: st,
          walk,
          entranceLabel: ent.label,
        });
      }
    }

    for (const c of nearbyCandidates) {
      if (seen.has(c.id)) continue;
      const st = this.stationTrie.getStationById(c.id);
      if (!st) continue;
      seen.add(st.id);
      const ent = pickBestStationEntrance(st, point.latitude, point.longitude, mode, accessibleOnly);
      const walk = await getPedestrianWalkRoute(point.latitude, point.longitude, ent.latitude, ent.longitude, {
        skipNetwork: skipNetworkWalk,
        timeoutMs: 2000,
      });
      out.push({
        candidate: c,
        station: st,
        walk,
        entranceLabel: ent.label,
      });
    }

    return out;
  }

  private async materializeSubwaySolution(
    sol: SubwayPathSolution,
    originPoint: ResolvedPoint,
    destPoint: ResolvedPoint,
    originWalkObj: CandidateStationWalk,
    destWalkObj: CandidateStationWalk,
    targetArrivalDate: Date,
    mode: 'arrive_by' | 'leave_now',
    bufferMinutes: number,
    alerts: ServiceAlert[],
    index: number,
    hintCategory?: RouteCategory
  ): Promise<RouteOption> {
    const boardingStation = originWalkObj.station;
    const exitStation = destWalkObj.station;
    const isOriginAtStation = Boolean(originPoint.isStation && originPoint.stationId === boardingStation.id);
    const isDestAtStation = Boolean(destPoint.isStation && destPoint.stationId === exitStation.id);

    // 1. Initial street walk
    const initialWalkMinutes = isOriginAtStation ? 0 : Math.max(1, originWalkObj.walk.durationMinutes);
    const initialWalkMeters = isOriginAtStation ? 0 : originWalkObj.walk.distanceMeters;

    // 2. Station entrance-to-platform & platform-to-exit indoor access (non-overlapping with street walk)
    const boardAccessMin = isOriginAtStation ? 0 : boardingStation.isTransferPoint ? 2 : 1;
    const exitAccessMin = isDestAtStation ? 0 : exitStation.isTransferPoint ? 2 : 1;
    const stationAccessMinutes = boardAccessMin + exitAccessMin;

    // 3. Platform wait for first train (Live GTFS-RT if available, else Scheduled headway/2)
    const firstLine = sol.segments[0].routeId;
    const waitEst = await mtaFeedClient.getWaitEstimateForLine(
      boardingStation.id,
      firstLine,
      sol.segments[0].directionId
    );
    let waitingMinutes = waitEst.waitMinutes;

    const legs: LegStep[] = [];
    const activeAlerts: ServiceAlert[] = [];
    let isDisrupted = false;
    let transitMinutes = 0;
    let transferMinutes = 0;
    let transferWalkOnlyMinutes = 0;

    if (initialWalkMinutes > 0) {
      legs.push({
        type: 'WALK',
        fromStationName: originPoint.name,
        toStationName: originWalkObj.entranceLabel,
        toStationId: boardingStation.id,
        departureTime: '',
        arrivalTime: '',
        durationMinutes: initialWalkMinutes,
        distanceMeters: initialWalkMeters,
        fromCoordinates: [originPoint.latitude, originPoint.longitude],
        toCoordinates: [originWalkObj.candidate.latitude, originWalkObj.candidate.longitude],
        pathCoordinates: originWalkObj.walk.pathCoordinates,
        walkInstructions: originWalkObj.walk.instructions,
        walkSource: originWalkObj.walk.walkSource,
        walkUnavailableReason: originWalkObj.walk.walkUnavailableReason,
        entranceLabel: originWalkObj.entranceLabel,
        source: originWalkObj.walk.walkSource === 'APPROXIMATE_GRID' ? 'CALCULATED_ESTIMATE' : 'OFFICIAL_LIVE',
      });
    }

    // Build subway & transfer legs accurately without double counting
    for (let i = 0; i < sol.segments.length; i++) {
      const seg = sol.segments[i];
      const lineMeta = NYC_TRANSIT_LINES[seg.routeId] || {
        name: `${seg.routeId} Train`,
        color: '#2563EB',
        textColor: '#FFFFFF',
      };

      const segAlerts = alerts.filter(
        a =>
          a.affectedLines.includes(seg.routeId) &&
          (a.effect === 'SIGNIFICANT_DELAYS' || a.effect === 'NO_SERVICE')
      );
      activeAlerts.push(...segAlerts);

      let rideMin = Math.max(2, Math.round(seg.durationSeconds / 60));
      let segDisrupted = false;
      let disruptionReason: string | undefined;

      if (segAlerts.length > 0) {
        const top = segAlerts[0];
        isDisrupted = true;
        segDisrupted = true;
        disruptionReason = `${top.headerText}${top.cause !== 'Reason not confirmed' ? ` (${top.cause})` : ''}`;
        rideMin += top.effect === 'NO_SERVICE' ? 25 : 15;
      }

      if (i === 0 && sol.segments.length === 1 && segDisrupted) {
        waitingMinutes = Math.min(20, waitingMinutes + 3);
      }

      transitMinutes += rideMin;

      const fromSt = subwayGraph.getStation(seg.stationIds[0])!;
      const toSt = subwayGraph.getStation(seg.stationIds[seg.stationIds.length - 1])!;
      const stopCoords: Array<[number, number]> = [];
      const stopNames: string[] = [];
      for (const sid of seg.stationIds) {
        const s = subwayGraph.getStation(sid);
        if (s) {
          stopCoords.push([s.latitude, s.longitude]);
          stopNames.push(s.name);
        }
      }

      legs.push({
        type: 'SUBWAY',
        lineId: seg.routeId,
        lineColor: lineMeta.color,
        lineTextColor: lineMeta.textColor,
        fromStationName: fromSt.name,
        fromStationId: fromSt.id,
        toStationName: toSt.name,
        toStationId: toSt.id,
        departureTime: '',
        arrivalTime: '',
        durationMinutes: rideMin,
        waitMinutes: i === 0 ? waitingMinutes : 0,
        stationAccessMinutes: i === 0 ? boardAccessMin : 0,
        stopCount: Math.max(1, seg.stationIds.length - 1),
        stops: stopNames,
        fromCoordinates: [fromSt.latitude, fromSt.longitude],
        toCoordinates: [toSt.latitude, toSt.longitude],
        pathCoordinates: stopCoords,
        headsign: seg.headsign,
        accessible: fromSt.accessible && toSt.accessible,
        disrupted: segDisrupted,
        disruptionReason,
        feedTimestamp: i === 0 ? waitEst.feedTimestamp : undefined,
        statusLabel: i === 0 ? waitEst.statusLabel : 'Scheduled',
        source: i === 0 ? waitEst.source : 'SCHEDULED',
      });

      // Transfer leg BEFORE next segment
      if (i < sol.transfers.length) {
        const xf = sol.transfers[i];
        const nextLine = sol.segments[i + 1].routeId;
        const xfWalkMin = Math.max(2, Math.round(xf.walkSeconds / 60));
        const nextWaitEst = await mtaFeedClient.getWaitEstimateForLine(
          xf.toStationId || xf.stationId,
          nextLine,
          sol.segments[i + 1].directionId
        );
        const nextWaitMin = nextWaitEst.waitMinutes;
        const xfTotal = xfWalkMin + nextWaitMin;

        transferWalkOnlyMinutes += xfWalkMin;
        transferMinutes += xfTotal;

        const xfFromSt = subwayGraph.getStation(xf.stationId) || toSt;
        const xfToSt = subwayGraph.getStation(xf.toStationId) || toSt;
        const xfDistMeters = haversineMeters(
          xfFromSt.latitude,
          xfFromSt.longitude,
          xfToSt.latitude,
          xfToSt.longitude
        );
        const isOutdoor = xfFromSt.id !== xfToSt.id && xfDistMeters > 25;
        let xfWalkRoute: PedestrianRouteResult | null = null;
        if (isOutdoor) {
          xfWalkRoute = await getPedestrianWalkRoute(
            xfFromSt.latitude,
            xfFromSt.longitude,
            xfToSt.latitude,
            xfToSt.longitude,
            { skipNetwork: Boolean(process.env.VITEST), timeoutMs: 1600 }
          );
        }

        legs.push({
          type: 'TRANSFER',
          fromStationName: xfFromSt.name,
          fromStationId: xfFromSt.id,
          toStationName: xfToSt.id !== xfFromSt.id ? xfToSt.name : `${xfFromSt.name} (${nextLine} Platform)`,
          toStationId: xfToSt.id,
          departureTime: '',
          arrivalTime: '',
          durationMinutes: xfTotal,
          waitMinutes: nextWaitMin,
          ...(xfWalkRoute ? { distanceMeters: xfWalkRoute.distanceMeters } : {}),
          fromCoordinates: [xfFromSt.latitude, xfFromSt.longitude],
          toCoordinates: [xfToSt.latitude, xfToSt.longitude],
          pathCoordinates: xfWalkRoute
            ? xfWalkRoute.pathCoordinates
            : [
                [xfFromSt.latitude, xfFromSt.longitude],
                [xfToSt.latitude, xfToSt.longitude],
              ],
          walkInstructions: xfWalkRoute ? xfWalkRoute.instructions : [],
          ...(xfWalkRoute ? { walkSource: xfWalkRoute.walkSource } : {}),
          walkUnavailableReason: xfWalkRoute
            ? xfWalkRoute.walkUnavailableReason
            : 'Indoor station corridor directions are unavailable in public GTFS data; follow station transfer signs.',
          isOutdoorTransfer: isOutdoor,
          accessible: xfFromSt.accessible && xfToSt.accessible,
          source: xfWalkRoute && xfWalkRoute.walkSource !== 'APPROXIMATE_GRID' ? 'OFFICIAL_LIVE' : 'SCHEDULED',
        });
      }
    }

    // Final walk leg from exit station to destination address
    const finalWalkMinutes = isDestAtStation ? 0 : Math.max(1, destWalkObj.walk.durationMinutes);
    const finalWalkMeters = isDestAtStation ? 0 : destWalkObj.walk.distanceMeters;

    if (finalWalkMinutes > 0) {
      legs.push({
        type: 'WALK',
        fromStationName: destWalkObj.entranceLabel,
        fromStationId: exitStation.id,
        toStationName: destPoint.name,
        departureTime: '',
        arrivalTime: '',
        durationMinutes: finalWalkMinutes,
        stationAccessMinutes: exitAccessMin,
        distanceMeters: finalWalkMeters,
        fromCoordinates: [destWalkObj.candidate.latitude, destWalkObj.candidate.longitude],
        toCoordinates: [destPoint.latitude, destPoint.longitude],
        pathCoordinates: destWalkObj.walk.pathCoordinates,
        walkInstructions: destWalkObj.walk.instructions,
        walkSource: destWalkObj.walk.walkSource,
        walkUnavailableReason: destWalkObj.walk.walkUnavailableReason,
        entranceLabel: destWalkObj.entranceLabel,
        source: destWalkObj.walk.walkSource === 'APPROXIMATE_GRID' ? 'CALCULATED_ESTIMATE' : 'OFFICIAL_LIVE',
      });
    }

    // Exact 6-component formula without any double-counting:
    // Total = Initial Walk + Station Access + Initial Wait + Transit Ride + Transfer (walk+wait) + Final Walk
    const totalDurationMinutes =
      initialWalkMinutes +
      stationAccessMinutes +
      waitingMinutes +
      transitMinutes +
      transferMinutes +
      finalWalkMinutes;

    const totalWalkingMinutes = initialWalkMinutes + transferWalkOnlyMinutes + finalWalkMinutes;
    const totalWalkingMeters = initialWalkMeters + finalWalkMeters;

    const { departureEpoch, arrivalEpoch, delta } = this.computeScheduleWindow(
      totalDurationMinutes,
      bufferMinutes,
      targetArrivalDate,
      mode
    );

    // Populate chronological timestamps across legs accounting for access + wait
    this.assignChronologicalTimes(legs, departureEpoch, boardAccessMin, waitingMinutes, exitAccessMin);

    const status: CommuteStatus = isDisrupted
      ? 'DISRUPTED'
      : delta > 0
      ? 'DELAY_RISK'
      : 'ON_TRACK';

    const linesSummary = sol.segments.map(s => s.routeId).join(' → ');
    const transferNames = sol.transfers
      .map(t => subwayGraph.getStation(t.stationId)?.name)
      .filter(Boolean)
      .join(', ');

    const summary =
      sol.segments.length === 1
        ? `${linesSummary} Train Direct (${boardingStation.name} → ${exitStation.name})`
        : `${linesSummary} via ${transferNames}`;

    const uniqueAlerts = Array.from(new Map(activeAlerts.map(a => [a.id, a])).values());
    const combinedDataSource: DataSourceType =
      waitEst.source === 'OFFICIAL_LIVE' || uniqueAlerts.length > 0 ? 'OFFICIAL_LIVE' : 'SCHEDULED';

    return {
      id: `subway-${index}-${sol.boardingStationId}-${sol.segments.map(s => s.routeId).join('-')}`,
      summary,
      category: hintCategory,
      legs,
      departureTime: this.formatTime12(new Date(departureEpoch)),
      arrivalTime: this.formatTime12(new Date(arrivalEpoch)),
      totalDurationMinutes,
      walkingMinutes: totalWalkingMinutes,
      walkingDistanceMeters: totalWalkingMeters,
      initialWalkMinutes,
      initialWalkDistanceMeters: initialWalkMeters,
      stationAccessMinutes,
      waitingMinutes,
      transitMinutes,
      transferMinutes,
      finalWalkMinutes,
      transferCount: sol.transfers.length,
      minutesDifferenceFromDeadline: delta,
      isRecommended: false,
      recommendationReason: '',
      status,
      accessible: sol.accessible,
      boardingStationId: boardingStation.id,
      boardingStationName: boardingStation.name,
      exitStationId: exitStation.id,
      exitStationName: exitStation.name,
      walkSource: originWalkObj.walk.walkSource,
      scheduleSourceNote:
        waitEst.source === 'OFFICIAL_LIVE'
          ? 'Live MTA GTFS-RT arrival + static GTFS segment schedule'
          : waitEst.statusLabel === 'Data Delayed'
          ? 'MTA GTFS-RT feed delayed (>2 min old); using cautious estimate'
          : 'Static MTA GTFS schedule (live train countdown unavailable)',
      dataSource: combinedDataSource,
      statusLabel: waitEst.statusLabel,
      transitOperationStatus: isDisrupted
        ? uniqueAlerts.some(a => a.effect === 'NO_SERVICE')
          ? 'SUSPENDED'
          : uniqueAlerts.some(a => a.effect === 'SIGNIFICANT_DELAYS')
          ? 'DELAYED'
          : 'SERVICE_CHANGE'
        : 'ON_TRACK',
      freshnessTimestamp: waitEst.feedTimestamp || new Date().toISOString(),
      activeAlerts: uniqueAlerts,
    };
  }

  /**
   * Direct MTA Bus option discovery across all 345 official NYC bus routes.
   */
  private async findDirectBusOptions(
    originPoint: ResolvedPoint,
    destPoint: ResolvedPoint,
    originBusCands: NearbyTransitCandidate[],
    destBusCands: NearbyTransitCandidate[],
    targetArrivalDate: Date,
    mode: 'arrive_by' | 'leave_now',
    bufferMinutes: number,
    skipNetworkWalk: boolean,
    alerts: ServiceAlert[] = []
  ): Promise<RouteOption[]> {
    const results: RouteOption[] = [];
    // Expand raw nearby stops slightly (up to 16 stops within 750m) to intersect shared lines accurately
    const oNearby = findNearbyBusStops(originPoint.latitude, originPoint.longitude, 0.75, 16);
    const dNearby = findNearbyBusStops(destPoint.latitude, destPoint.longitude, 0.75, 16);

    const seenRoutes = new Set<string>();

    for (const o of oNearby) {
      for (const d of dNearby) {
        if (o.stop.id === d.stop.id) continue;
        const shared = o.stop.busLines.filter(l => d.stop.busLines.includes(l));

        for (const lineId of shared) {
          if (seenRoutes.has(lineId)) continue;
          const busLine = busRouteMap.get(lineId);
          if (!busLine) continue;

          // Match valid ordered direction ("0" or "1")
          let matchedPattern: Array<[string, number]> | null = null;
          let matchedDirId: number | undefined = undefined;
          let oIdx = -1;
          let dIdx = -1;

          for (const [dirKey, pat] of Object.entries(busLine.directions)) {
            const oi = pat.findIndex(([sid]) => sid === o.stop.id);
            const di = pat.findIndex(([sid]) => sid === d.stop.id);
            if (oi !== -1 && di !== -1 && oi < di) {
              matchedPattern = pat;
              const parsedDir = parseInt(dirKey, 10);
              matchedDirId = Number.isFinite(parsedDir) ? parsedDir : undefined;
              oIdx = oi;
              dIdx = di;
              break;
            }
          }

          if (!matchedPattern) continue;

          seenRoutes.add(lineId);

          const [oWalk, dWalk, busWaitEst] = await Promise.all([
            getPedestrianWalkRoute(originPoint.latitude, originPoint.longitude, o.stop.latitude, o.stop.longitude, {
              skipNetwork: skipNetworkWalk,
              timeoutMs: 1800,
            }),
            getPedestrianWalkRoute(d.stop.latitude, d.stop.longitude, destPoint.latitude, destPoint.longitude, {
              skipNetwork: skipNetworkWalk,
              timeoutMs: 1800,
            }),
            busFeedClient.getWaitEstimateForBus(o.stop.id, busLine.id, matchedDirId),
          ]);

          const normBusId = normalizeBusRouteId(busLine.id);
          const busAlerts = alerts.filter(
            (a) =>
              a.affectedLines.some((al) => normalizeBusRouteId(al) === normBusId) &&
              (a.effect === 'SIGNIFICANT_DELAYS' || a.effect === 'NO_SERVICE' || a.effect === 'DETOUR')
          );
          const isSuspended = busAlerts.some((a) => a.effect === 'NO_SERVICE');
          const isDelayed = busAlerts.some((a) => a.effect === 'SIGNIFICANT_DELAYS');
          const isDetour = busAlerts.some((a) => a.effect === 'DETOUR');
          const busDisrupted = isSuspended || isDelayed;

          const rawSchedMin = matchedPattern[dIdx][1] - matchedPattern[oIdx][1];
          let rideMinutes = Math.max(
            4,
            rawSchedMin > 0
              ? rawSchedMin
              : Math.round((haversineMeters(o.stop.latitude, o.stop.longitude, d.stop.latitude, d.stop.longitude) / 1000 / 13) * 60)
          );
          if (isSuspended) rideMinutes += 25;
          else if (isDelayed) rideMinutes += 10;

          const waitMinutes = busWaitEst.waitMinutes;
          const initialWalk = oWalk.durationMinutes;
          const finalWalk = dWalk.durationMinutes;
          const totalDuration = initialWalk + waitMinutes + rideMinutes + finalWalk;

          // Collect stop coordinates & names along the bus segment
          const sliceStops = matchedPattern.slice(oIdx, dIdx + 1);
          const busPathCoords: Array<[number, number]> = [];
          const busStopNames: string[] = [];
          for (const [sid] of sliceStops) {
            const bs = busStopMap.get(sid);
            if (bs) {
              busPathCoords.push([bs.latitude, bs.longitude]);
              busStopNames.push(bs.name);
            }
          }

          const { departureEpoch, arrivalEpoch, delta } = this.computeScheduleWindow(
            totalDuration,
            bufferMinutes,
            targetArrivalDate,
            mode
          );

          const legs: LegStep[] = [
            {
              type: 'WALK',
              fromStationName: originPoint.name,
              toStationName: o.stop.name,
              departureTime: '',
              arrivalTime: '',
              durationMinutes: initialWalk,
              distanceMeters: oWalk.distanceMeters,
              fromCoordinates: [originPoint.latitude, originPoint.longitude],
              toCoordinates: [o.stop.latitude, o.stop.longitude],
              pathCoordinates: oWalk.pathCoordinates,
              walkInstructions: oWalk.instructions,
              walkSource: oWalk.walkSource,
              walkUnavailableReason: oWalk.walkUnavailableReason,
              source: oWalk.walkSource === 'APPROXIMATE_GRID' ? 'CALCULATED_ESTIMATE' : 'OFFICIAL_LIVE',
            },
            {
              type: 'BUS',
              lineId: busLine.id,
              lineColor: busLine.color,
              lineTextColor: busLine.textColor,
              fromStationName: o.stop.name,
              fromStationId: o.stop.id,
              toStationName: d.stop.name,
              toStationId: d.stop.id,
              departureTime: '',
              arrivalTime: '',
              durationMinutes: rideMinutes,
              waitMinutes,
              stopCount: Math.max(1, sliceStops.length - 1),
              stops: busStopNames,
              fromCoordinates: [o.stop.latitude, o.stop.longitude],
              toCoordinates: [d.stop.latitude, d.stop.longitude],
              pathCoordinates: busPathCoords,
              accessible: true,
              disrupted: busDisrupted,
              disruptionReason: busAlerts[0]?.headerText,
              vehicleId: busWaitEst.vehicleId,
              feedTimestamp: busWaitEst.feedTimestamp,
              statusLabel: busWaitEst.statusLabel,
              source: busWaitEst.source,
            },
            {
              type: 'WALK',
              fromStationName: d.stop.name,
              toStationName: destPoint.name,
              departureTime: '',
              arrivalTime: '',
              durationMinutes: finalWalk,
              distanceMeters: dWalk.distanceMeters,
              fromCoordinates: [d.stop.latitude, d.stop.longitude],
              toCoordinates: [destPoint.latitude, destPoint.longitude],
              pathCoordinates: dWalk.pathCoordinates,
              walkInstructions: dWalk.instructions,
              walkSource: dWalk.walkSource,
              walkUnavailableReason: dWalk.walkUnavailableReason,
              source: dWalk.walkSource === 'APPROXIMATE_GRID' ? 'CALCULATED_ESTIMATE' : 'OFFICIAL_LIVE',
            },
          ];

          this.assignChronologicalTimes(legs, departureEpoch, 0, waitMinutes, 0);

          results.push({
            id: `bus-direct-${busLine.id}-${o.stop.id}`,
            summary: `${busLine.id} Direct Bus (${o.stop.name} → ${d.stop.name})`,
            category: 'BUS_OPTION',
            categoryLabel: 'Bus Option',
            legs,
            departureTime: this.formatTime12(new Date(departureEpoch)),
            arrivalTime: this.formatTime12(new Date(arrivalEpoch)),
            totalDurationMinutes: totalDuration,
            walkingMinutes: initialWalk + finalWalk,
            walkingDistanceMeters: oWalk.distanceMeters + dWalk.distanceMeters,
            initialWalkMinutes: initialWalk,
            initialWalkDistanceMeters: oWalk.distanceMeters,
            stationAccessMinutes: 0,
            waitingMinutes: waitMinutes,
            transitMinutes: rideMinutes,
            transferMinutes: 0,
            finalWalkMinutes: finalWalk,
            transferCount: 0,
            minutesDifferenceFromDeadline: delta,
            isRecommended: false,
            recommendationReason:
              busWaitEst.source === 'OFFICIAL_LIVE'
                ? `Direct surface bus on ${busLine.id} with live MTA Bus Time arrival (~${waitMinutes}m wait).`
                : `Direct surface bus on ${busLine.id}. Scheduled MTA Bus GTFS timetable (no subway stairs).`,
            status: busDisrupted ? 'DISRUPTED' : delta > 0 ? 'DELAY_RISK' : 'ON_TRACK',
            accessible: true,
            boardingStationId: o.stop.id,
            boardingStationName: o.stop.name,
            exitStationId: d.stop.id,
            exitStationName: d.stop.name,
            walkSource: oWalk.walkSource,
            scheduleSourceNote:
              busWaitEst.source === 'OFFICIAL_LIVE'
                ? 'Live MTA Bus Time GTFS-RT prediction + static stop sequence'
                : busWaitEst.statusLabel === 'Data Delayed'
                ? 'MTA Bus GTFS-RT feed delayed (>2 min old); using cautious estimate'
                : 'Static MTA Bus GTFS timetable (live bus trip update unavailable)',
            dataSource: busWaitEst.source === 'OFFICIAL_LIVE' || busAlerts.length > 0 ? 'OFFICIAL_LIVE' : 'SCHEDULED',
            statusLabel: busWaitEst.statusLabel,
            transitOperationStatus: isSuspended
              ? 'SUSPENDED'
              : isDelayed
              ? 'DELAYED'
              : isDetour
              ? 'SERVICE_CHANGE'
              : 'ON_TRACK',
            freshnessTimestamp: busWaitEst.feedTimestamp || new Date().toISOString(),
            activeAlerts: busAlerts,
          });

          if (results.length >= 2) return results;
        }
      }
    }

    return results;
  }

  /**
   * Finds genuine Bus -> Subway connection when origin bus connects to a subway station along its route.
   */
  private async buildBusToSubwayOption(
    originPoint: ResolvedPoint,
    destPoint: ResolvedPoint,
    originBusStops: NearbyTransitCandidate[],
    destSubwayWalk: CandidateStationWalk,
    disruptedLines: Set<string>,
    suspendedLines: Set<string>,
    alerts: ServiceAlert[],
    targetArrivalDate: Date,
    mode: 'arrive_by' | 'leave_now',
    bufferMinutes: number,
    isWeekend: boolean,
    skipNetworkWalk: boolean
  ): Promise<RouteOption | null> {
    if (originBusStops.length === 0) return null;
    const oBus = originBusStops[0];
    const busLineId = oBus.lines[0];
    const busLine = busRouteMap.get(busLineId);
    if (!busLine) return null;

    // Trace stops downstream from oBus to find first stop near a subway station (< 220m)
    let matchedTransferStop: { stopId: string; station: Station; busRideMin: number; slice: Array<[string, number]> } | null =
      null;

    for (const pat of Object.values(busLine.directions)) {
      const oIdx = pat.findIndex(([sid]) => sid === oBus.id);
      if (oIdx === -1) continue;

      for (let idx = oIdx + 2; idx < Math.min(pat.length, oIdx + 18); idx++) {
        const [sid, relMin] = pat[idx];
        const bs = busStopMap.get(sid);
        if (!bs) continue;
        const nearSub = subwaySpatialIndex.findNearby(bs.latitude, bs.longitude, {
          maxRadiusMeters: 220,
          expandMaxMeters: 220,
          minResults: 0,
          limit: 1,
        });
        if (nearSub.length > 0 && nearSub[0].item.id !== destSubwayWalk.station.id) {
          const rideM = Math.max(4, relMin - pat[oIdx][1]);
          matchedTransferStop = {
            stopId: sid,
            station: nearSub[0].item,
            busRideMin: rideM,
            slice: pat.slice(oIdx, idx + 1),
          };
          break;
        }
      }
      if (matchedTransferStop) break;
    }

    if (!matchedTransferStop) return null;

    // Solve subway portion from transfer station to destination station
    const sols = subwayGraph.findOptimalPaths({
      originCandidates: [{ stationId: matchedTransferStop.station.id, walkSeconds: 180 }],
      destCandidates: [{ stationId: destSubwayWalk.station.id, walkSeconds: destSubwayWalk.walk.durationMinutes * 60 }],
      disruptedLines,
      suspendedLines,
      isWeekend,
    });
    if (sols.length === 0) return null;
    const subSol = sols[0];

    const [originWalk, busWaitEst] = await Promise.all([
      getPedestrianWalkRoute(originPoint.latitude, originPoint.longitude, oBus.latitude, oBus.longitude, {
        skipNetwork: skipNetworkWalk,
        timeoutMs: 1800,
      }),
      busFeedClient.getWaitEstimateForBus(oBus.id, busLine.id),
    ]);

    const initialWalk = originWalk.durationMinutes;
    const busWait = busWaitEst.waitMinutes;
    const busRide = matchedTransferStop.busRideMin;
    const xferWalk = 3;
    const subLine = subSol.segments[0].routeId;
    const subWaitEst = await mtaFeedClient.getWaitEstimateForLine(
      matchedTransferStop.station.id,
      subLine,
      subSol.segments[0].directionId
    );
    const xferTotal = xferWalk + subWaitEst.waitMinutes;
    const subwayRide = Math.max(3, Math.round(subSol.totalInVehicleSeconds / 60));
    const exitAccess = destSubwayWalk.station.isTransferPoint ? 2 : 1;
    const finalWalk = destPoint.isStation ? 0 : Math.max(1, destSubwayWalk.walk.durationMinutes);

    const totalDuration = initialWalk + busWait + busRide + xferTotal + subwayRide + exitAccess + finalWalk;
    const { departureEpoch, arrivalEpoch, delta } = this.computeScheduleWindow(
      totalDuration,
      bufferMinutes,
      targetArrivalDate,
      mode
    );

    const busCoords: Array<[number, number]> = [];
    const busStopsNames: string[] = [];
    for (const [sid] of matchedTransferStop.slice) {
      const b = busStopMap.get(sid);
      if (b) {
        busCoords.push([b.latitude, b.longitude]);
        busStopsNames.push(b.name);
      }
    }

    const seg = subSol.segments[0];
    const subLineMeta = NYC_TRANSIT_LINES[seg.routeId] || {
      name: `${seg.routeId} Train`,
      color: '#2563EB',
      textColor: '#FFFFFF',
    };
    const subCoords: Array<[number, number]> = [];
    const subNames: string[] = [];
    for (const sid of seg.stationIds) {
      const st = subwayGraph.getStation(sid);
      if (st) {
        subCoords.push([st.latitude, st.longitude]);
        subNames.push(st.name);
      }
    }

    const xfStop = busStopMap.get(matchedTransferStop.stopId);
    const xfEnt = pickBestStationEntrance(
      matchedTransferStop.station,
      xfStop?.latitude || matchedTransferStop.station.latitude,
      xfStop?.longitude || matchedTransferStop.station.longitude,
      'entry',
      false
    );
    const xferWalkRoute = await getPedestrianWalkRoute(
      xfStop?.latitude || matchedTransferStop.station.latitude,
      xfStop?.longitude || matchedTransferStop.station.longitude,
      xfEnt.latitude,
      xfEnt.longitude,
      { skipNetwork: skipNetworkWalk, timeoutMs: 1600 }
    );
    const legs: LegStep[] = [
      {
        type: 'WALK',
        fromStationName: originPoint.name,
        toStationName: oBus.name,
        departureTime: '',
        arrivalTime: '',
        durationMinutes: initialWalk,
        distanceMeters: originWalk.distanceMeters,
        fromCoordinates: [originPoint.latitude, originPoint.longitude],
        toCoordinates: [oBus.latitude, oBus.longitude],
        pathCoordinates: originWalk.pathCoordinates,
        walkInstructions: originWalk.instructions,
        walkSource: originWalk.walkSource,
        walkUnavailableReason: originWalk.walkUnavailableReason,
        source: originWalk.walkSource === 'APPROXIMATE_GRID' ? 'CALCULATED_ESTIMATE' : 'OFFICIAL_LIVE',
      },
      {
        type: 'BUS',
        lineId: busLine.id,
        lineColor: busLine.color,
        lineTextColor: busLine.textColor,
        fromStationName: oBus.name,
        fromStationId: oBus.id,
        toStationName: xfStop?.name || matchedTransferStop.station.name,
        departureTime: '',
        arrivalTime: '',
        durationMinutes: busRide,
        waitMinutes: busWait,
        stopCount: Math.max(1, matchedTransferStop.slice.length - 1),
        stops: busStopsNames,
        fromCoordinates: [oBus.latitude, oBus.longitude],
        toCoordinates: [matchedTransferStop.station.latitude, matchedTransferStop.station.longitude],
        pathCoordinates: busCoords,
        vehicleId: busWaitEst.vehicleId,
        feedTimestamp: busWaitEst.feedTimestamp,
        statusLabel: busWaitEst.statusLabel,
        source: busWaitEst.source,
      },
      {
        type: 'TRANSFER',
        fromStationName: xfStop?.name || matchedTransferStop.station.name,
        toStationName: xfEnt.label || matchedTransferStop.station.name,
        toStationId: matchedTransferStop.station.id,
        departureTime: '',
        arrivalTime: '',
        durationMinutes: xferTotal,
        waitMinutes: subWaitEst.waitMinutes,
        distanceMeters: xferWalkRoute.distanceMeters,
        fromCoordinates: [xfStop?.latitude || matchedTransferStop.station.latitude, xfStop?.longitude || matchedTransferStop.station.longitude],
        toCoordinates: [xfEnt.latitude, xfEnt.longitude],
        pathCoordinates: xferWalkRoute.pathCoordinates,
        walkInstructions: xferWalkRoute.instructions,
        walkSource: xferWalkRoute.walkSource,
        walkUnavailableReason: xferWalkRoute.walkUnavailableReason,
        isOutdoorTransfer: true,
        entranceLabel: xfEnt.label,
        source: xferWalkRoute.walkSource === 'APPROXIMATE_GRID' ? 'CALCULATED_ESTIMATE' : 'OFFICIAL_LIVE',
      },
      {
        type: 'SUBWAY',
        lineId: seg.routeId,
        lineColor: subLineMeta.color,
        lineTextColor: subLineMeta.textColor,
        fromStationName: matchedTransferStop.station.name,
        fromStationId: matchedTransferStop.station.id,
        toStationName: destSubwayWalk.station.name,
        toStationId: destSubwayWalk.station.id,
        departureTime: '',
        arrivalTime: '',
        durationMinutes: subwayRide,
        stopCount: Math.max(1, seg.stationIds.length - 1),
        stops: subNames,
        fromCoordinates: [matchedTransferStop.station.latitude, matchedTransferStop.station.longitude],
        toCoordinates: [destSubwayWalk.station.latitude, destSubwayWalk.station.longitude],
        pathCoordinates: subCoords,
        headsign: seg.headsign,
        feedTimestamp: subWaitEst.feedTimestamp,
        statusLabel: subWaitEst.statusLabel,
        source: subWaitEst.source,
      },
    ];

    if (finalWalk > 0) {
      legs.push({
        type: 'WALK',
        fromStationName: destWalkObjName(destSubwayWalk),
        fromStationId: destSubwayWalk.station.id,
        toStationName: destPoint.name,
        departureTime: '',
        arrivalTime: '',
        durationMinutes: finalWalk,
        stationAccessMinutes: exitAccess,
        distanceMeters: destSubwayWalk.walk.distanceMeters,
        fromCoordinates: [destSubwayWalk.candidate.latitude, destSubwayWalk.candidate.longitude],
        toCoordinates: [destPoint.latitude, destPoint.longitude],
        pathCoordinates: destSubwayWalk.walk.pathCoordinates,
        walkInstructions: destSubwayWalk.walk.instructions,
        walkSource: destSubwayWalk.walk.walkSource,
        walkUnavailableReason: destSubwayWalk.walk.walkUnavailableReason,
        source: destSubwayWalk.walk.walkSource === 'APPROXIMATE_GRID' ? 'CALCULATED_ESTIMATE' : 'OFFICIAL_LIVE',
      });
    }

    this.assignChronologicalTimes(legs, departureEpoch, 0, busWait, exitAccess);

    return {
      id: `multimodal-${busLine.id}-${seg.routeId}`,
      summary: `${busLine.id} Bus → ${seg.routeId} Train via ${matchedTransferStop.station.name}`,
      category: 'BUS_OPTION',
      categoryLabel: 'Bus + Subway',
      legs,
      departureTime: this.formatTime12(new Date(departureEpoch)),
      arrivalTime: this.formatTime12(new Date(arrivalEpoch)),
      totalDurationMinutes: totalDuration,
      walkingMinutes: initialWalk + xferWalk + finalWalk,
      walkingDistanceMeters: originWalk.distanceMeters + xferWalkRoute.distanceMeters + destSubwayWalk.walk.distanceMeters,
      initialWalkMinutes: initialWalk,
      initialWalkDistanceMeters: originWalk.distanceMeters,
      stationAccessMinutes: exitAccess,
      waitingMinutes: busWait,
      transitMinutes: busRide + subwayRide,
      transferMinutes: xferTotal,
      finalWalkMinutes: finalWalk,
      transferCount: 1,
      minutesDifferenceFromDeadline: delta,
      isRecommended: false,
      recommendationReason: `Combined bus & subway transfer avoiding a longer walk to ${matchedTransferStop.station.name}.`,
      status: delta > 0 ? 'DELAY_RISK' : 'ON_TRACK',
      accessible: destSubwayWalk.station.accessible && matchedTransferStop.station.accessible,
      boardingStationId: matchedTransferStop.station.id,
      boardingStationName: oBus.name,
      exitStationId: destSubwayWalk.station.id,
      exitStationName: destSubwayWalk.station.name,
      walkSource: originWalk.walkSource,
      scheduleSourceNote:
        busWaitEst.source === 'OFFICIAL_LIVE' || subWaitEst.source === 'OFFICIAL_LIVE'
          ? 'Live MTA Bus/Subway GTFS-RT + static GTFS schedule'
          : 'Scheduled MTA Bus GTFS + MTA Subway GTFS',
      dataSource:
        busWaitEst.source === 'OFFICIAL_LIVE' || subWaitEst.source === 'OFFICIAL_LIVE'
          ? 'OFFICIAL_LIVE'
          : 'SCHEDULED',
      statusLabel:
        busWaitEst.source === 'OFFICIAL_LIVE' || subWaitEst.source === 'OFFICIAL_LIVE'
          ? 'Live MTA'
          : 'Scheduled',
      freshnessTimestamp: busWaitEst.feedTimestamp || subWaitEst.feedTimestamp || new Date().toISOString(),
      activeAlerts: alerts.filter(
        a =>
          a.affectedLines.includes(seg.routeId) ||
          a.affectedLines.some(al => normalizeBusRouteId(al) === normalizeBusRouteId(busLine.id))
      ),
    };
  }

  private buildDirectWalkRoute(
    originPoint: ResolvedPoint,
    destPoint: ResolvedPoint,
    walkRes: PedestrianRouteResult,
    targetArrivalDate: Date,
    mode: 'arrive_by' | 'leave_now',
    bufferMinutes: number
  ): RouteOption {
    const walkMins = walkRes.durationMinutes;
    const { departureEpoch, arrivalEpoch, delta } = this.computeScheduleWindow(
      walkMins,
      bufferMinutes,
      targetArrivalDate,
      mode
    );

    const legs: LegStep[] = [
      {
        type: 'WALK',
        fromStationName: originPoint.name,
        toStationName: destPoint.name,
        departureTime: this.formatTime12(new Date(departureEpoch)),
        arrivalTime: this.formatTime12(new Date(arrivalEpoch)),
        durationMinutes: walkMins,
        distanceMeters: walkRes.distanceMeters,
        fromCoordinates: [originPoint.latitude, originPoint.longitude],
        toCoordinates: [destPoint.latitude, destPoint.longitude],
        pathCoordinates: walkRes.pathCoordinates,
        walkInstructions: walkRes.instructions,
        walkSource: walkRes.walkSource,
        walkUnavailableReason: walkRes.walkUnavailableReason,
        source: walkRes.walkSource === 'APPROXIMATE_GRID' ? 'CALCULATED_ESTIMATE' : 'OFFICIAL_LIVE',
      },
    ];

    return {
      id: 'walk-direct',
      summary: 'Direct Walk',
      category: 'FEWEST_TRANSFERS',
      categoryLabel: 'Zero Transfers · Walk',
      legs,
      departureTime: this.formatTime12(new Date(departureEpoch)),
      arrivalTime: this.formatTime12(new Date(arrivalEpoch)),
      totalDurationMinutes: walkMins,
      walkingMinutes: walkMins,
      walkingDistanceMeters: walkRes.distanceMeters,
      initialWalkMinutes: walkMins,
      initialWalkDistanceMeters: walkRes.distanceMeters,
      stationAccessMinutes: 0,
      waitingMinutes: 0,
      transitMinutes: 0,
      transferMinutes: 0,
      finalWalkMinutes: 0,
      transferCount: 0,
      minutesDifferenceFromDeadline: delta,
      isRecommended: false,
      recommendationReason: `Walkable ${(walkRes.distanceMeters / 1609.34).toFixed(2)} mi street distance with zero transit waiting or delay risk.`,
      status: delta > 0 ? 'DELAY_RISK' : 'ON_TRACK',
      accessible: true,
      walkSource: walkRes.walkSource,
      scheduleSourceNote:
        walkRes.walkSource === 'APPROXIMATE_GRID'
          ? 'Approximate street-grid walk estimate'
          : 'Live OSM pedestrian sidewalk routing',
      dataSource: walkRes.walkSource === 'APPROXIMATE_GRID' ? 'CALCULATED_ESTIMATE' : 'OFFICIAL_LIVE',
      freshnessTimestamp: new Date().toISOString(),
      activeAlerts: [],
    };
  }

  private rankAndLabelRoutes(
    candidates: RouteOption[],
    mode: 'arrive_by' | 'leave_now',
    targetTimeStr: string,
    originPoint: ResolvedPoint,
    destPoint: ResolvedPoint
  ): RouteOption[] {
    // Deduplicate identical transit legs
    const seen = new Set<string>();
    const unique: RouteOption[] = [];
    for (const c of candidates) {
      const sig = c.legs
        .filter(l => l.type !== 'WALK')
        .map(l => `${l.type}:${l.lineId || 'XF'}:${l.fromStationId || l.fromStationName}->${l.toStationId || l.toStationName}`)
        .join('|') || c.id;
      if (!seen.has(sig)) {
        seen.add(sig);
        unique.push(c);
      }
    }

    unique.sort((a, b) => {
      if (a.status === 'ON_TRACK' && b.status !== 'ON_TRACK') return -1;
      if (b.status === 'ON_TRACK' && a.status !== 'ON_TRACK') return 1;

      if (mode === 'arrive_by') {
        const aLate = a.minutesDifferenceFromDeadline > 0;
        const bLate = b.minutesDifferenceFromDeadline > 0;
        if (!aLate && bLate) return -1;
        if (aLate && !bLate) return 1;
      }

      if (a.totalDurationMinutes !== b.totalDurationMinutes) {
        return a.totalDurationMinutes - b.totalDurationMinutes;
      }
      return a.transferCount - b.transferCount;
    });

    if (unique.length === 0) return [];

    // Identify natural categories across genuine routes
    const top = unique[0];
    top.isRecommended = true;
    top.category = top.status === 'ON_TRACK' && unique.some(r => r.status === 'DISRUPTED')
      ? 'DISRUPTION_ALTERNATIVE'
      : 'FASTEST';
    top.categoryLabel = top.category === 'DISRUPTION_ALTERNATIVE' ? 'Recommended Alternative' : 'Fastest Overall';

    const delta = top.minutesDifferenceFromDeadline;
    const deadlineText =
      mode === 'arrive_by'
        ? delta <= 0
          ? `arriving ${Math.abs(delta)} min before your ${targetTimeStr} target`
          : `arriving ${delta} min after target`
        : `reaching destination at ${top.arrivalTime}`;

    const disruptedDirect = unique.find(r => r.status === 'DISRUPTED');
    if (top.category === 'DISRUPTION_ALTERNATIVE' && disruptedDirect) {
      top.recommendationReason = `Recommended Alternative: Avoids active delays on ${disruptedDirect.summary}. Total door-to-door trip ${top.totalDurationMinutes} min, ${deadlineText}.`;
    } else if (top.status === 'ON_TRACK') {
      top.recommendationReason = `Recommended: Fastest door-to-door journey (${top.totalDurationMinutes} min incl. ${top.walkingMinutes} min walking), ${deadlineText}.`;
    } else {
      top.recommendationReason = `Best available option under active advisories (${top.totalDurationMinutes} min door-to-door).`;
    }

    // Tag remaining genuine options with accurate distinguishing labels
    let minWalkRoute = unique.reduce((best, r) => (r.walkingMinutes < best.walkingMinutes ? r : best), unique[0]);
    let minTransferRoute = unique.reduce((best, r) => (r.transferCount < best.transferCount ? r : best), unique[0]);

    for (let i = 1; i < unique.length; i++) {
      const r = unique[i];
      if (!r.categoryLabel) {
        if (r === minWalkRoute && r.walkingMinutes < top.walkingMinutes) {
          r.category = 'LEAST_WALKING';
          r.categoryLabel = 'Least Walking';
          r.recommendationReason = `Saves ${top.walkingMinutes - r.walkingMinutes} min of walking (${r.walkingMinutes} min walk total).`;
        } else if (r === minTransferRoute && r.transferCount < top.transferCount) {
          r.category = 'FEWEST_TRANSFERS';
          r.categoryLabel = r.transferCount === 0 ? 'Direct · No Transfers' : 'Fewest Transfers';
          r.recommendationReason = r.transferCount === 0 ? 'Direct single-seat ride with zero transfers.' : `Requires only ${r.transferCount} transfer.`;
        } else if (r.status === 'DISRUPTED') {
          r.categoryLabel = 'Delayed Line';
          r.recommendationReason = r.activeAlerts[0]?.headerText || 'Active service delays reported along this route.';
        } else if (r.accessible && !top.accessible) {
          r.category = 'ACCESSIBLE';
          r.categoryLabel = 'ADA Accessible';
          r.recommendationReason = 'Step-free ADA verified boarding, transfer, and exit stations.';
        } else if (r.legs.some(l => l.type === 'BUS')) {
          r.category = 'BUS_OPTION';
          r.categoryLabel = r.legs.some(l => l.type === 'SUBWAY') ? 'Bus + Subway' : 'Bus Alternative';
          r.recommendationReason = `Surface bus connection (${r.totalDurationMinutes} min door-to-door).`;
        } else {
          r.categoryLabel = `Option ${i + 1}`;
          r.recommendationReason = `${r.totalDurationMinutes} min door-to-door via ${r.boardingStationName || originPoint.name}.`;
        }
      }
    }

    return unique.slice(0, 5);
  }

  private resolveTiming(request: TripRequest): {
    targetArrivalDate: Date;
    targetTimeStr: string;
    bufferMinutes: number;
    isWeekend: boolean;
  } {
    const targetTimeStr = request.targetArrivalTime || '09:00';
    let targetArrivalDate: Date;

    if (request.mode === 'arrive_by') {
      const [th, tm] = targetTimeStr.split(':').map(Number);
      targetArrivalDate = new Date();
      targetArrivalDate.setHours(th || 9, tm || 0, 0, 0);
      if (targetArrivalDate.getTime() < Date.now()) {
        targetArrivalDate.setDate(targetArrivalDate.getDate() + 1);
      }
    } else {
      targetArrivalDate = new Date(Date.now() + 45 * 60 * 1000);
    }

    const nycComp = recurrenceEngine.getNYCComponents(targetArrivalDate);
    const isWeekend = nycComp.dayOfWeek === 0 || nycComp.dayOfWeek === 6;

    return {
      targetArrivalDate,
      targetTimeStr,
      bufferMinutes: request.safetyBufferMinutes ?? 10,
      isWeekend,
    };
  }

  private computeScheduleWindow(
    totalDurationMinutes: number,
    bufferMinutes: number,
    targetArrivalDate: Date,
    mode: 'arrive_by' | 'leave_now'
  ): { departureEpoch: number; arrivalEpoch: number; delta: number } {
    if (mode === 'arrive_by') {
      const targetEpoch = targetArrivalDate.getTime();
      const departureEpoch = targetEpoch - (totalDurationMinutes + bufferMinutes) * 60 * 1000;
      const arrivalEpoch = departureEpoch + totalDurationMinutes * 60 * 1000;
      const delta = Math.round((arrivalEpoch - targetEpoch) / (60 * 1000));
      return { departureEpoch, arrivalEpoch, delta };
    }
    const departureEpoch = Date.now();
    const arrivalEpoch = departureEpoch + totalDurationMinutes * 60 * 1000;
    return { departureEpoch, arrivalEpoch, delta: 0 };
  }

  private assignChronologicalTimes(
    legs: LegStep[],
    departureEpoch: number,
    boardAccessMin: number,
    initialWaitMin: number,
    exitAccessMin: number
  ): void {
    let cursor = departureEpoch;
    for (let i = 0; i < legs.length; i++) {
      const leg = legs[i];
      if (leg.type === 'SUBWAY' && i <= 1) {
        // Account for station entrance walk + initial platform waiting before train pulls out
        cursor += (boardAccessMin + initialWaitMin) * 60 * 1000;
      } else if (leg.type === 'BUS' && i <= 1) {
        cursor += initialWaitMin * 60 * 1000;
      } else if (leg.type === 'WALK' && i === legs.length - 1 && legs.length > 1) {
        cursor += exitAccessMin * 60 * 1000;
      }
      leg.departureTime = this.formatTime12(new Date(cursor));
      cursor += leg.durationMinutes * 60 * 1000;
      leg.arrivalTime = this.formatTime12(new Date(cursor));
    }
  }

  /**
   * Async resolver supporting coordinates, station IDs, saved places, stations, bus stops,
   * structured NYC addresses, and real OpenStreetMap Nominatim geocoding.
   */
  private async resolveLocationAsync(
    name: string,
    stationId?: string,
    coords?: { latitude: number; longitude: number }
  ): Promise<ResolvedPoint | null> {
    if (coords && Number.isFinite(coords.latitude) && Number.isFinite(coords.longitude)) {
      return {
        name,
        latitude: coords.latitude,
        longitude: coords.longitude,
        isStation: Boolean(stationId),
        stationId,
      };
    }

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

    const clean = name.trim();
    if (!clean) return null;

    const savedPlaces = dbStore.getSavedPlaces('user_default');
    const matchedSaved = savedPlaces.find(
      sp =>
        sp.name.toLowerCase() === clean.toLowerCase() ||
        (sp.type === 'home' && clean.toLowerCase() === 'home') ||
        (sp.type === 'work' && clean.toLowerCase() === 'work')
    );
    if (matchedSaved) {
      return {
        name: matchedSaved.name,
        address: matchedSaved.address,
        latitude: matchedSaved.latitude,
        longitude: matchedSaved.longitude,
        isStation: Boolean(matchedSaved.stationId && !matchedSaved.address),
        stationId: matchedSaved.stationId,
      };
    }

    const busStops = getAllBusStops();
    const matchedBusStop = busStops.find(bs => bs.name.toLowerCase() === clean.toLowerCase());
    if (matchedBusStop) {
      return {
        name: matchedBusStop.name,
        address: `${matchedBusStop.borough}, NY`,
        latitude: matchedBusStop.latitude,
        longitude: matchedBusStop.longitude,
        isStation: false,
      };
    }

    const stationMatches = this.stationTrie.search(clean, 1);
    if (stationMatches.length > 0 && stationMatches[0].matchScore >= 90) {
      const st = this.stationTrie.getStationById(stationMatches[0].id)!;
      return {
        name: st.name,
        address: `${st.borough}, NY`,
        latitude: st.latitude,
        longitude: st.longitude,
        isStation: true,
        stationId: st.id,
      };
    }

    // Check curated places cleanly
    const curated = NYC_CURATED_PLACES.find(
      p => p.name.toLowerCase() === clean.toLowerCase() || p.name.toLowerCase().includes(clean.toLowerCase())
    );
    if (curated) {
      return {
        name: curated.name,
        address: curated.address,
        latitude: curated.latitude,
        longitude: curated.longitude,
        isStation: false,
      };
    }

    // Try structured NYC street/avenue parser
    const geocoded = geocodeNYCAddress(clean);
    if (geocoded) {
      return {
        name: clean,
        address: `${geocoded.borough}, NY`,
        latitude: geocoded.latitude,
        longitude: geocoded.longitude,
        isStation: false,
      };
    }

    // Try real OpenStreetMap Nominatim geocoding for arbitrary addresses/POIs
    if (!process.env.VITEST && clean.length >= 3) {
      const nom = await geocodeWithNominatim(clean);
      if (nom.length > 0) {
        return {
          name: nom[0].name,
          address: nom[0].address,
          latitude: nom[0].latitude,
          longitude: nom[0].longitude,
          isStation: false,
        };
      }
    }

    return null;
  }

  private formatTime12(d: Date): string {
    const nyc = recurrenceEngine.getNYCComponents(d);
    return recurrenceEngine.formatTime12Hour(nyc.hours, nyc.minutes);
  }
}

function destWalkObjName(w: CandidateStationWalk): string {
  return w.entranceLabel || w.station.name;
}

export const transitRouter = new TransitRouter(stationTrie);
