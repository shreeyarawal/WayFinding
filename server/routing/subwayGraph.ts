import { Station } from '@shared/types.js';
import { NYC_SUBWAY_DATASET, NYC_SUBWAY_STATIONS, SubwayEdge } from '../transit/stations.js';

export interface GraphSegment {
  routeId: string;
  directionId: number;
  headsign: string;
  stationIds: string[]; // Ordered from boarding to alighting (length >= 2)
  durationSeconds: number;
}

export interface GraphTransfer {
  stationId: string; // Arrival station
  toStationId: string; // Departure station (may be same ID if platform transfer)
  walkSeconds: number;
  fromLine: string;
  toLine: string;
}

export interface SubwayPathSolution {
  boardingStationId: string;
  exitStationId: string;
  segments: GraphSegment[];
  transfers: GraphTransfer[];
  totalInVehicleSeconds: number;
  totalTransferWalkSeconds: number;
  totalTransferWaitSeconds: number;
  totalWalkCostSeconds: number; // includes initial + final + station access
  accessible: boolean;
  disruptedLines: string[];
}

interface InternalEdge {
  to: string;
  routeId: string;
  directionId: number;
  headsign: string;
  durationSec: number;
}

interface InternalTransfer {
  to: string;
  sec: number;
}

interface SearchState {
  stationId: string;
  routeId: string | null; // null before boarding first train
  cost: number;
  realTimeSec: number;
  inVehicleSec: number;
  transferWalkSec: number;
  transferWaitSec: number;
  transferCount: number;
  accessible: boolean;
}

interface HeapItem {
  stateKey: string;
  state: SearchState;
}

/**
 * Min-Heap Priority Queue for O(log V) extraction inside the GTFS Subway Dijkstra router.
 */
class DijkstraHeap {
  private heap: HeapItem[] = [];

  public push(item: HeapItem): void {
    this.heap.push(item);
    let idx = this.heap.length - 1;
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (this.heap[parent].state.cost <= this.heap[idx].state.cost) break;
      const tmp = this.heap[parent];
      this.heap[parent] = this.heap[idx];
      this.heap[idx] = tmp;
      idx = parent;
    }
  }

  public pop(): HeapItem | undefined {
    if (this.heap.length === 0) return undefined;
    const top = this.heap[0];
    const last = this.heap.pop()!;
    if (this.heap.length > 0) {
      this.heap[0] = last;
      let idx = 0;
      const len = this.heap.length;
      while (true) {
        const left = idx * 2 + 1;
        const right = idx * 2 + 2;
        let smallest = idx;
        if (left < len && this.heap[left].state.cost < this.heap[smallest].state.cost) smallest = left;
        if (right < len && this.heap[right].state.cost < this.heap[smallest].state.cost) smallest = right;
        if (smallest === idx) break;
        const tmp = this.heap[idx];
        this.heap[idx] = this.heap[smallest];
        this.heap[smallest] = tmp;
        idx = smallest;
      }
    }
    return top;
  }

  public get length(): number {
    return this.heap.length;
  }
}

/**
 * Pre-indexed MTA Static GTFS Subway Graph.
 * Built once at startup:
 *   - Nodes: 496 MTA subway stations
 *   - Directed Edges: 2,076 scheduled stop-to-stop connections (from stop_times.txt)
 *   - Transfer Links: 152 complex interchange walks (from transfers.txt) + same-station platform transfers
 */
export class SubwayGTFSGraph {
  private stationsById = new Map<string, Station>();
  private adjEdges = new Map<string, InternalEdge[]>();
  private adjTransfers = new Map<string, InternalTransfer[]>();

  constructor() {
    for (const s of NYC_SUBWAY_STATIONS) {
      this.stationsById.set(s.id, s);
      this.adjEdges.set(s.id, []);
      this.adjTransfers.set(s.id, []);
    }

    for (const edge of NYC_SUBWAY_DATASET.edges) {
      const list = this.adjEdges.get(edge.f);
      if (list) {
        list.push({
          to: edge.t,
          routeId: edge.r,
          directionId: edge.d,
          headsign: edge.h,
          durationSec: edge.s,
        });
      }
    }

    for (const xf of NYC_SUBWAY_DATASET.transfers) {
      const list = this.adjTransfers.get(xf.from);
      if (list) {
        list.push({ to: xf.to, sec: xf.sec });
      }
    }
  }

  public getStation(id: string): Station | undefined {
    return this.stationsById.get(id);
  }

  public getRouteHeadwaySeconds(routeId: string, isWeekend: boolean = false): number {
    const meta = NYC_SUBWAY_DATASET.routes[routeId];
    if (!meta) return 480; // 8 min default
    const mins = isWeekend ? meta.headwayWeekendMin : meta.headwayWeekdayMin;
    return Math.max(240, mins * 60);
  }

  /**
   * Finds optimal subway paths across multiple origin and destination station candidates
   * using multi-label state-space Dijkstra: state = (stationId, activeRouteId).
   *
   * Complexity: O((V_states + E_states) log V_states) where V <= 496 stations.
   * Executes in < 1 ms in memory.
   */
  public findOptimalPaths(params: {
    originCandidates: Array<{ stationId: string; walkSeconds: number }>;
    destCandidates: Array<{ stationId: string; walkSeconds: number }>;
    disruptedLines?: Set<string>;
    suspendedLines?: Set<string>;
    transferPenaltySec?: number; // Generalized aversion weight added on top of real transfer time
    walkMultiplier?: number; // Multiplier for initial/final walk optimization ("Least walking")
    accessibleOnly?: boolean;
    maxTransfers?: number;
    isWeekend?: boolean;
    avoidLines?: Set<string>;
  }): SubwayPathSolution[] {
    const {
      originCandidates,
      destCandidates,
      disruptedLines = new Set<string>(),
      suspendedLines = new Set<string>(),
      transferPenaltySec = 120,
      walkMultiplier = 1.0,
      accessibleOnly = false,
      maxTransfers = 2,
      isWeekend = false,
      avoidLines = new Set<string>(),
    } = params;

    if (originCandidates.length === 0 || destCandidates.length === 0) return [];

    const destMap = new Map<string, number>();
    for (const dc of destCandidates) {
      const st = this.stationsById.get(dc.stationId);
      if (!st) continue;
      if (accessibleOnly && !st.accessible) continue;
      const existing = destMap.get(dc.stationId);
      if (existing === undefined || dc.walkSeconds < existing) {
        destMap.set(dc.stationId, dc.walkSeconds);
      }
    }
    if (destMap.size === 0) return [];

    const dist = new Map<string, number>();
    const prev = new Map<
      string,
      {
        parentKey: string | null;
        viaEdge?: InternalEdge;
        viaTransfer?: { from: string; to: string; sec: number; waitSec: number };
        boardingStationId?: string;
      }
    >();
    const bestStates = new Map<string, SearchState>();
    const pq = new DijkstraHeap();

    for (const oc of originCandidates) {
      const st = this.stationsById.get(oc.stationId);
      if (!st) continue;
      if (accessibleOnly && !st.accessible) continue;

      const initCost = oc.walkSeconds * walkMultiplier;
      const initKey = `${oc.stationId}|NONE`;
      const existing = dist.get(initKey);
      if (existing !== undefined && existing <= initCost) continue;

      const state: SearchState = {
        stationId: oc.stationId,
        routeId: null,
        cost: initCost,
        realTimeSec: oc.walkSeconds,
        inVehicleSec: 0,
        transferWalkSec: 0,
        transferWaitSec: 0,
        transferCount: 0,
        accessible: st.accessible,
      };
      dist.set(initKey, initCost);
      bestStates.set(initKey, state);
      prev.set(initKey, { parentKey: null, boardingStationId: oc.stationId });
      pq.push({ stateKey: initKey, state });
    }

    const completedGoals: Array<{ key: string; totalCost: number; state: SearchState }> = [];
    let bestGoalCost = Infinity;

    while (pq.length > 0) {
      const current = pq.pop()!;
      const { stateKey, state } = current;
      const knownCost = dist.get(stateKey) ?? Infinity;
      if (state.cost > knownCost) continue;

      // Bound search once far worse than best goal
      if (state.cost > bestGoalCost + 900) break;

      // Check if current station is one of destination exit candidates
      if (state.routeId !== null && destMap.has(state.stationId)) {
        const exitWalkSec = destMap.get(state.stationId)!;
        const totalCost = state.cost + exitWalkSec * walkMultiplier;
        completedGoals.push({ key: stateKey, totalCost, state });
        if (totalCost < bestGoalCost) {
          bestGoalCost = totalCost;
        }
        // Keep searching slightly to allow distinct alternatives across other lines/stations
        if (completedGoals.length >= 16) break;
      }

      const currentStation = this.stationsById.get(state.stationId);
      if (!currentStation) continue;

      // 1. Explore outgoing transit edges from current station
      const outEdges = this.adjEdges.get(state.stationId) || [];
      for (const edge of outEdges) {
        const nextStation = this.stationsById.get(edge.to);
        if (!nextStation) continue;
        if (accessibleOnly && !nextStation.accessible) continue;
        if (suspendedLines.has(edge.routeId)) continue;

        const isSameLine = state.routeId === edge.routeId;
        const isFirstBoard = state.routeId === null;

        if (!isSameLine && !isFirstBoard) {
          // Same-station platform transfer to a different route
          if (state.transferCount >= maxTransfers) continue;
        }

        let extraWalkSec = 0;
        let extraWaitSec = 0;
        let penaltySec = 0;
        let nextTransferCount = state.transferCount;

        if (isFirstBoard) {
          // Wait for initial train (~headway / 2)
          extraWaitSec = Math.round(this.getRouteHeadwaySeconds(edge.routeId, isWeekend) / 2);
        } else if (!isSameLine) {
          // Same-station transfer: 2.5 min platform walk + headway/2 wait + transfer aversion penalty
          extraWalkSec = 150;
          extraWaitSec = Math.round(this.getRouteHeadwaySeconds(edge.routeId, isWeekend) / 2);
          penaltySec = transferPenaltySec;
          nextTransferCount += 1;
        }

        // Apply disruption or avoidance penalties
        let linePenalty = 0;
        if (disruptedLines.has(edge.routeId) && (isFirstBoard || !isSameLine)) {
          // Penalize boarding a disrupted line once
          linePenalty += 900; // +15 min expected delay
        }
        if (avoidLines.has(edge.routeId)) {
          linePenalty += 2400; // strongly encourage alternate line
        }

        const stepRealSec = edge.durationSec + extraWalkSec + extraWaitSec;
        const stepCost = edge.durationSec + extraWalkSec * walkMultiplier + extraWaitSec + penaltySec + linePenalty;
        const nextCost = state.cost + stepCost;
        const nextKey = `${edge.to}|${edge.routeId}`;

        if (nextCost < (dist.get(nextKey) ?? Infinity)) {
          const nextState: SearchState = {
            stationId: edge.to,
            routeId: edge.routeId,
            cost: nextCost,
            realTimeSec: state.realTimeSec + stepRealSec,
            inVehicleSec: state.inVehicleSec + edge.durationSec,
            transferWalkSec: state.transferWalkSec + extraWalkSec,
            transferWaitSec: state.transferWaitSec + extraWaitSec,
            transferCount: nextTransferCount,
            accessible: state.accessible && nextStation.accessible,
          };
          dist.set(nextKey, nextCost);
          bestStates.set(nextKey, nextState);
          prev.set(nextKey, {
            parentKey: stateKey,
            viaEdge: edge,
            viaTransfer:
              !isFirstBoard && !isSameLine
                ? { from: state.stationId, to: state.stationId, sec: extraWalkSec, waitSec: extraWaitSec }
                : undefined,
          });
          pq.push({ stateKey: nextKey, state: nextState });
        }
      }

      // 2. Explore complex passageway transfers (transfers.txt) when already on a train
      if (state.routeId !== null && state.transferCount < maxTransfers) {
        const complexTransfers = this.adjTransfers.get(state.stationId) || [];
        for (const xf of complexTransfers) {
          const targetStation = this.stationsById.get(xf.to);
          if (!targetStation) continue;
          if (accessibleOnly && !targetStation.accessible) continue;

          // When walking to xf.to, we take its outgoing edges cleanly by marking routeId = `XF:${state.routeId}`?
          // Simpler: directly expand outgoing edges of xf.to that start a NEW line!
          const targetEdges = this.adjEdges.get(xf.to) || [];
          for (const edge of targetEdges) {
            if (edge.routeId === state.routeId) continue;
            if (suspendedLines.has(edge.routeId)) continue;
            const nextStation = this.stationsById.get(edge.to);
            if (!nextStation) continue;
            if (accessibleOnly && !nextStation.accessible) continue;

            const walkSec = Math.max(120, xf.sec);
            const waitSec = Math.round(this.getRouteHeadwaySeconds(edge.routeId, isWeekend) / 2);
            let linePenalty = disruptedLines.has(edge.routeId) ? 900 : 0;
            if (avoidLines.has(edge.routeId)) linePenalty += 2400;

            const stepRealSec = walkSec + waitSec + edge.durationSec;
            const stepCost =
              walkSec * walkMultiplier + waitSec + edge.durationSec + transferPenaltySec + linePenalty;
            const nextCost = state.cost + stepCost;
            const nextKey = `${edge.to}|${edge.routeId}`;

            if (nextCost < (dist.get(nextKey) ?? Infinity)) {
              const nextState: SearchState = {
                stationId: edge.to,
                routeId: edge.routeId,
                cost: nextCost,
                realTimeSec: state.realTimeSec + stepRealSec,
                inVehicleSec: state.inVehicleSec + edge.durationSec,
                transferWalkSec: state.transferWalkSec + walkSec,
                transferWaitSec: state.transferWaitSec + waitSec,
                transferCount: state.transferCount + 1,
                accessible: state.accessible && targetStation.accessible && nextStation.accessible,
              };
              dist.set(nextKey, nextCost);
              bestStates.set(nextKey, nextState);
              prev.set(nextKey, {
                parentKey: stateKey,
                viaEdge: edge,
                viaTransfer: { from: state.stationId, to: xf.to, sec: walkSec, waitSec },
              });
              pq.push({ stateKey: nextKey, state: nextState });
            }
          }
        }
      }
    }

    // Reconstruct unique solutions ordered by totalCost
    completedGoals.sort((a, b) => a.totalCost - b.totalCost);
    const solutions: SubwayPathSolution[] = [];
    const seenSignature = new Set<string>();

    for (const goal of completedGoals) {
      const rebuilt = this.reconstructPath(goal.key, prev, destMap, originCandidates, disruptedLines);
      if (!rebuilt) continue;
      const sig = `${rebuilt.boardingStationId}->${rebuilt.exitStationId}:${rebuilt.segments.map(s => s.routeId).join('>')}`;
      if (!seenSignature.has(sig)) {
        seenSignature.add(sig);
        solutions.push(rebuilt);
      }
      if (solutions.length >= 4) break;
    }

    return solutions;
  }

  private reconstructPath(
    goalKey: string,
    prev: Map<
      string,
      {
        parentKey: string | null;
        viaEdge?: InternalEdge;
        viaTransfer?: { from: string; to: string; sec: number; waitSec: number };
        boardingStationId?: string;
      }
    >,
    destMap: Map<string, number>,
    originCandidates: Array<{ stationId: string; walkSeconds: number }>,
    disruptedLines: Set<string>
  ): SubwayPathSolution | null {
    const chain: Array<{
      stationId: string;
      viaEdge?: InternalEdge;
      viaTransfer?: { from: string; to: string; sec: number; waitSec: number };
      boardingStationId?: string;
    }> = [];

    let cursor: string | null = goalKey;
    while (cursor) {
      const node = prev.get(cursor);
      if (!node) break;
      const [stationId] = cursor.split('|');
      chain.push({
        stationId,
        viaEdge: node.viaEdge,
        viaTransfer: node.viaTransfer,
        boardingStationId: node.boardingStationId,
      });
      cursor = node.parentKey;
    }

    chain.reverse();
    if (chain.length < 2) return null;

    const boardingStationId = chain[0].stationId;
    const exitStationId = chain[chain.length - 1].stationId;

    const segments: GraphSegment[] = [];
    const transfers: GraphTransfer[] = [];
    let totalInVehicleSeconds = 0;
    let totalTransferWalkSeconds = 0;
    let totalTransferWaitSeconds = 0;
    let accessible = Boolean(this.stationsById.get(boardingStationId)?.accessible);
    const usedDisruptedLines = new Set<string>();

    for (let i = 1; i < chain.length; i++) {
      const step = chain[i];
      const edge = step.viaEdge;
      if (!edge) continue;

      if (disruptedLines.has(edge.routeId)) {
        usedDisruptedLines.add(edge.routeId);
      }

      const prevStationId = step.viaTransfer ? step.viaTransfer.to : chain[i - 1].stationId;
      const toStation = this.stationsById.get(edge.to);
      if (toStation && !toStation.accessible) accessible = false;

      if (step.viaTransfer) {
        const xf = step.viaTransfer;
        const xfStation = this.stationsById.get(xf.to);
        if (xfStation && !xfStation.accessible) accessible = false;

        totalTransferWalkSeconds += xf.sec;
        totalTransferWaitSeconds += xf.waitSec;
        const prevSeg = segments[segments.length - 1];
        transfers.push({
          stationId: xf.from,
          toStationId: xf.to,
          walkSeconds: xf.sec,
          fromLine: prevSeg?.routeId || '',
          toLine: edge.routeId,
        });
      }

      totalInVehicleSeconds += edge.durationSec;

      const currentSeg = segments[segments.length - 1];
      if (!step.viaTransfer && currentSeg && currentSeg.routeId === edge.routeId) {
        currentSeg.stationIds.push(edge.to);
        currentSeg.durationSeconds += edge.durationSec;
        if (!currentSeg.headsign && edge.headsign) currentSeg.headsign = edge.headsign;
      } else {
        segments.push({
          routeId: edge.routeId,
          directionId: edge.directionId,
          headsign: edge.headsign,
          stationIds: [prevStationId, edge.to],
          durationSeconds: edge.durationSec,
        });
      }
    }

    if (segments.length === 0) return null;

    const originWalk = originCandidates.find(o => o.stationId === boardingStationId)?.walkSeconds ?? 0;
    const destWalk = destMap.get(exitStationId) ?? 0;

    return {
      boardingStationId,
      exitStationId,
      segments,
      transfers,
      totalInVehicleSeconds,
      totalTransferWalkSeconds,
      totalTransferWaitSeconds,
      totalWalkCostSeconds: originWalk + destWalk,
      accessible,
      disruptedLines: Array.from(usedDisruptedLines),
    };
  }
}

export const subwayGraph = new SubwayGTFSGraph();
