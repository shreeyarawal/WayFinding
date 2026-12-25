import React, { useState, useEffect } from 'react';
import {
  LegStep,
  NearbyTransitCandidate,
  RouteOption,
  SavedPlace,
  TripPlanDetailedResponse,
} from '@shared/types.js';
import { StatusChip } from '../../components/StatusChip.js';
import { SubwayBullet } from '../../components/SubwayBullet.js';
import { BusBadge } from '../../components/BusBadge.js';
import { DataSourceBadge } from '../../components/DataSourceBadge.js';
import { LocationAutocomplete } from '../../components/LocationAutocomplete.js';
import { TransitMap } from '../../components/TransitMap.js';
import {
  ArrowLeft,
  ArrowLeftRight,
  Footprints,
  ArrowRight,
  AlertTriangle,
  ShieldCheck,
  Bus,
  Train,
  Layers,
  Zap,
  ExternalLink,
  Accessibility,
  ChevronDown,
  ChevronUp,
  Info,
  Clock,
  MapPin,
} from 'lucide-react';

export interface ReplanParams {
  originName: string;
  originStationId?: string;
  originCoordinates?: { latitude: number; longitude: number };
  destinationName: string;
  destinationStationId?: string;
  destinationCoordinates?: { latitude: number; longitude: number };
  preferredOriginStationId?: string;
  preferredDestinationStationId?: string;
  accessibleOnly?: boolean;
  targetArrivalTime?: string;
  mode: 'arrive_by' | 'leave_now';
  safetyBufferMinutes: number;
  preferredModes?: ('subway' | 'bus' | 'walk')[];
}

function formatWalkDistance(meters?: number): string {
  if (!meters || !Number.isFinite(meters) || meters <= 0) return '';
  if (meters >= 161) {
    const miles = Math.max(0.1, Number((meters / 1609.34).toFixed(1)));
    return `${miles} mi`;
  }
  const feet = Math.round(meters * 3.28084);
  return `${feet} ft (${Math.round(meters)} m)`;
}

function getFirstBoardingSequence(route: RouteOption, originName: string) {
  const firstWalk = route.legs.find(l => l.type === 'WALK');
  const firstTransit = route.legs.find(l => l.type === 'SUBWAY' || l.type === 'BUS');
  const boardingPoint =
    firstWalk?.entranceLabel ||
    firstWalk?.toStationName ||
    firstTransit?.fromStationName ||
    route.boardingStationName;
  const walkMinutes = firstWalk?.durationMinutes ?? route.initialWalkMinutes ?? 0;
  const walkDistLabel = formatWalkDistance(firstWalk?.distanceMeters ?? route.initialWalkDistanceMeters);
  const transitLabel = firstTransit
    ? `${firstTransit.lineId || ''} ${firstTransit.type === 'BUS' ? 'Bus' : 'Train'}`.trim()
    : null;

  return {
    originName,
    walkMinutes,
    walkDistLabel,
    boardingPoint,
    transitLabel,
    isApprox: firstWalk?.walkSource === 'APPROXIMATE_GRID',
  };
}

interface TripPlannerViewProps {
  tripDetails: TripPlanDetailedResponse;
  savedPlaces?: SavedPlace[];
  initialRequest: ReplanParams;
  isLoading?: boolean;
  onReplan: (params: ReplanParams) => void;
  onBack: () => void;
  onSaveAsCommute?: (route: RouteOption) => void;
}

export const TripPlannerView: React.FC<TripPlannerViewProps> = ({
  tripDetails,
  savedPlaces = [],
  initialRequest,
  isLoading = false,
  onReplan,
  onBack,
  onSaveAsCommute,
}) => {
  const {
    routes,
    originResolved,
    destinationResolved,
    nearbyOriginStations,
    nearbyOriginBusStops,
    nearbyDestStations,
    routingProvider,
    walkProvider,
  } = tripDetails;

  const [selectedRouteId, setSelectedRouteId] = useState<string>(routes[0]?.id || '');
  const [highlightedStepIndex, setHighlightedStepIndex] = useState<number | null>(null);
  const [highlightedWalkStep, setHighlightedWalkStep] = useState<{
    legIndex: number;
    stepIndex: number;
    coords: Array<[number, number]> | null;
  } | null>(null);
  const [expandedSteps, setExpandedSteps] = useState<Set<number>>(new Set());
  const [showDestStations, setShowDestStations] = useState(false);

  // Editable top planner controls
  const [originName, setOriginName] = useState(initialRequest.originName);
  const [originStationId, setOriginStationId] = useState<string | undefined>(initialRequest.originStationId);
  const [originCoords, setOriginCoords] = useState(initialRequest.originCoordinates);
  const [destName, setDestName] = useState(initialRequest.destinationName);
  const [destStationId, setDestStationId] = useState<string | undefined>(initialRequest.destinationStationId);
  const [destCoords, setDestCoords] = useState(initialRequest.destinationCoordinates);
  const [accessibleOnly, setAccessibleOnly] = useState(Boolean(initialRequest.accessibleOnly));
  const [modeFilter, setModeFilter] = useState<'all' | 'subway' | 'bus'>(
    initialRequest.preferredModes?.includes('subway') && !initialRequest.preferredModes?.includes('bus')
      ? 'subway'
      : initialRequest.preferredModes?.includes('bus') && !initialRequest.preferredModes?.includes('subway')
      ? 'bus'
      : 'all'
  );
  const [planMode, setPlanMode] = useState<'arrive_by' | 'leave_now'>(initialRequest.mode);
  const [targetTime, setTargetTime] = useState(initialRequest.targetArrivalTime || '09:00');
  const [preferredOriginStationId, setPreferredOriginStationId] = useState<string | undefined>(
    initialRequest.preferredOriginStationId
  );
  const [preferredDestStationId, setPreferredDestStationId] = useState<string | undefined>(
    initialRequest.preferredDestinationStationId
  );

  // Sync selected route when routes list updates
  useEffect(() => {
    setSelectedRouteId(routes[0]?.id || '');
    setHighlightedStepIndex(null);
    setHighlightedWalkStep(null);
    setExpandedSteps(new Set());
  }, [routes]);

  const selectedRoute = routes.find(r => r.id === selectedRouteId) || routes[0];

  const getModesArray = (filter: 'all' | 'subway' | 'bus'): ('subway' | 'bus' | 'walk')[] => {
    if (filter === 'subway') return ['subway', 'walk'];
    if (filter === 'bus') return ['bus', 'walk'];
    return ['subway', 'bus', 'walk'];
  };

  const triggerReplan = (overrides: Partial<ReplanParams> = {}) => {
    onReplan({
      originName,
      originStationId,
      originCoordinates: originCoords,
      destinationName: destName,
      destinationStationId: destStationId,
      destinationCoordinates: destCoords,
      preferredOriginStationId,
      preferredDestinationStationId: preferredDestStationId,
      accessibleOnly,
      targetArrivalTime: targetTime,
      mode: planMode,
      safetyBufferMinutes: initialRequest.safetyBufferMinutes,
      preferredModes: getModesArray(modeFilter),
      ...overrides,
    });
  };

  const handleSelectPreferredOriginStation = (stationId: string) => {
    const nextPref = preferredOriginStationId === stationId ? undefined : stationId;
    setPreferredOriginStationId(nextPref);
    triggerReplan({ preferredOriginStationId: nextPref });
  };

  const handleSelectPreferredDestStation = (stationId: string) => {
    const nextPref = preferredDestStationId === stationId ? undefined : stationId;
    setPreferredDestStationId(nextPref);
    triggerReplan({ preferredDestinationStationId: nextPref });
  };

  const handleSwapEndpoints = () => {
    setOriginName(destName);
    setOriginStationId(destStationId);
    setOriginCoords(destCoords);
    setDestName(originName);
    setDestStationId(originStationId);
    setDestCoords(originCoords);
    setPreferredOriginStationId(undefined);
    setPreferredDestStationId(undefined);
    onReplan({
      originName: destName,
      originStationId: destStationId,
      originCoordinates: destCoords,
      destinationName: originName,
      destinationStationId: originStationId,
      destinationCoordinates: originCoords,
      accessibleOnly,
      targetArrivalTime: targetTime,
      mode: planMode,
      safetyBufferMinutes: initialRequest.safetyBufferMinutes,
      preferredModes: getModesArray(modeFilter),
    });
  };

  const toggleExpandStep = (idx: number, e: React.MouseEvent) => {
    e.stopPropagation();
    setExpandedSteps(prev => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  return (
    <div className="space-y-5 pb-20 md:pb-10">
      {/* TOP BAR: Navigation + Editable Origin/Destination + Station Picker */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <button
            onClick={onBack}
            className="p-2 text-slate-500 hover:text-text-primary hover:bg-slate-100 rounded-full smooth-transition"
            aria-label="Back to dashboard"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <span className="text-[11px] font-semibold uppercase tracking-wider text-text-secondary">
              Door-to-Door NYC Transit Planner
            </span>
            <h1 className="text-base sm:text-lg font-bold text-text-primary tracking-tight flex items-center gap-2 flex-wrap">
              <span>{originResolved.name}</span>
              <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
              <span>{destinationResolved.name}</span>
            </h1>
          </div>
        </div>

        <div className="text-[11px] text-text-secondary flex items-center gap-2">
          <span className="px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 font-medium">
            {walkProvider === 'APPROXIMATE_GRID' ? 'Walk: Street-Grid Est.' : 'Walk: OSM Street Routing'}
          </span>
          <span className="hidden md:inline text-slate-400">· {routingProvider}</span>
        </div>
      </div>

      {/* TOP SEARCH CARD */}
      <section className="bg-surface rounded-card border border-slate-200/90 shadow-card p-4 space-y-3.5">
        <form
          onSubmit={e => {
            e.preventDefault();
            setPreferredOriginStationId(undefined);
            setPreferredDestStationId(undefined);
            triggerReplan({ preferredOriginStationId: undefined, preferredDestinationStationId: undefined });
          }}
          className="space-y-3"
        >
          <div className="grid grid-cols-1 md:grid-cols-11 gap-2.5 items-end">
            <div className="md:col-span-5">
              <LocationAutocomplete
                id="planner-origin-input"
                label="Origin"
                value={originName}
                savedPlaces={savedPlaces}
                onChange={(name, stId, coords) => {
                  setOriginName(name);
                  setOriginStationId(stId);
                  setOriginCoords(coords);
                }}
                required
              />
            </div>

            <div className="md:col-span-1 flex justify-center pb-1">
              <button
                type="button"
                onClick={handleSwapEndpoints}
                className="p-2 rounded-full border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600 transition"
                title="Swap origin and destination"
                aria-label="Swap origin and destination"
              >
                <ArrowLeftRight className="w-4 h-4" />
              </button>
            </div>

            <div className="md:col-span-5">
              <LocationAutocomplete
                id="planner-dest-input"
                label="Destination"
                value={destName}
                savedPlaces={savedPlaces}
                focusCoordinates={originCoords}
                onChange={(name, stId, coords) => {
                  setDestName(name);
                  setDestStationId(stId);
                  setDestCoords(coords);
                }}
                required
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex rounded-subtle bg-slate-100 p-0.5 border border-slate-200">
                {(['all', 'subway', 'bus'] as const).map(m => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      setModeFilter(m);
                      triggerReplan({ preferredModes: getModesArray(m) });
                    }}
                    className={`flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded smooth-transition ${
                      modeFilter === m ? 'bg-white text-text-primary shadow-sm' : 'text-text-secondary'
                    }`}
                  >
                    {m === 'all' && <Layers className="w-3 h-3 text-accent" />}
                    {m === 'subway' && <Train className="w-3 h-3 text-blue-600" />}
                    {m === 'bus' && <Bus className="w-3 h-3 text-cyan-600" />}
                    <span>{m === 'all' ? 'All' : m === 'subway' ? 'Subway' : 'Bus'}</span>
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => {
                  const next = !accessibleOnly;
                  setAccessibleOnly(next);
                  triggerReplan({ accessibleOnly: next });
                }}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-subtle border smooth-transition ${
                  accessibleOnly
                    ? 'bg-blue-50 border-accent text-accent'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                <Accessibility className="w-3.5 h-3.5" />
                <span>ADA Step-Free</span>
              </button>

              <div className="flex rounded-subtle bg-slate-100 p-0.5 border border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setPlanMode('arrive_by');
                    triggerReplan({ mode: 'arrive_by' });
                  }}
                  className={`px-2.5 py-1 text-xs font-semibold rounded ${
                    planMode === 'arrive_by' ? 'bg-white text-text-primary shadow-sm' : 'text-text-secondary'
                  }`}
                >
                  Arrive by
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPlanMode('leave_now');
                    triggerReplan({ mode: 'leave_now' });
                  }}
                  className={`px-2.5 py-1 text-xs font-semibold rounded ${
                    planMode === 'leave_now' ? 'bg-white text-text-primary shadow-sm' : 'text-text-secondary'
                  }`}
                >
                  Leave now
                </button>
              </div>

              {planMode === 'arrive_by' && (
                <input
                  type="time"
                  value={targetTime}
                  onChange={e => setTargetTime(e.target.value)}
                  className="px-2 py-1 text-xs font-semibold bg-white border border-slate-200 rounded-subtle text-text-primary"
                />
              )}
            </div>

            <button
              type="submit"
              disabled={isLoading || !originName || !destName}
              className="px-4 py-1.5 bg-accent hover:bg-accent-hover disabled:opacity-40 text-white text-xs font-semibold rounded-subtle smooth-transition shadow-sm"
            >
              {isLoading ? 'Updating...' : 'Update Routes'}
            </button>
          </div>
        </form>

        {/* NEARBY ORIGIN & EXIT STATION CANDIDATE SELECTOR */}
        {(nearbyOriginStations.length > 0 || nearbyOriginBusStops.length > 0) && (
          <div className="pt-2.5 border-t border-slate-100 space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-text-secondary uppercase tracking-wider">
                Nearby Boarding Stations & Bus Stops (click to switch station)
              </span>
              {nearbyDestStations.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowDestStations(!showDestStations)}
                  className="text-accent font-semibold hover:underline"
                >
                  {showDestStations ? 'Hide exit stations' : `Exit stations (${nearbyDestStations.length})`}
                </button>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              {nearbyOriginStations.map(st => {
                const isSelected =
                  preferredOriginStationId === st.id ||
                  (!preferredOriginStationId && selectedRoute?.boardingStationId === st.id);
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => handleSelectPreferredOriginStation(st.id)}
                    className={`text-left px-2.5 py-1.5 rounded-lg border text-xs smooth-transition flex items-center gap-2 ${
                      isSelected
                        ? 'bg-blue-50/80 border-accent text-text-primary ring-1 ring-accent/30'
                        : 'bg-slate-50/70 border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <div className="flex items-center gap-1">
                      {st.lines.slice(0, 3).map(l => (
                        <SubwayBullet key={l} line={l} size="sm" />
                      ))}
                    </div>
                    <div>
                      <div className="font-semibold flex items-center gap-1.5">
                        <span>{st.name}</span>
                        {st.recommended && (
                          <span className="text-[10px] font-bold text-accent bg-blue-100 px-1.5 rounded">
                            Best Trip
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-text-secondary">
                        Walk {st.walkDurationMinutes}m ({st.walkDistanceMeters}m)
                        {st.entrance ? ` · ${st.entrance.type}` : ''}
                        {st.accessible ? ' · ADA' : ''}
                      </div>
                    </div>
                  </button>
                );
              })}

              {nearbyOriginBusStops.slice(0, 2).map(bs => (
                <div
                  key={bs.id}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50/50 text-xs flex items-center gap-2"
                >
                  <BusBadge line={bs.lines[0]} size="sm" />
                  <div>
                    <div className="font-semibold text-slate-700 truncate max-w-[160px]">{bs.name}</div>
                    <div className="text-[10px] text-text-secondary">
                      Bus walk {bs.walkDurationMinutes}m ({bs.walkDistanceMeters}m)
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {showDestStations && nearbyDestStations.length > 0 && (
              <div className="pt-1.5 flex flex-wrap gap-2 items-center">
                <span className="text-[11px] font-semibold text-text-secondary">Exit at:</span>
                {nearbyDestStations.map(st => {
                  const isExitSelected =
                    preferredDestStationId === st.id ||
                    (!preferredDestStationId && selectedRoute?.exitStationId === st.id);
                  return (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => handleSelectPreferredDestStation(st.id)}
                      className={`px-2.5 py-1 rounded-lg border text-xs smooth-transition flex items-center gap-1.5 ${
                        isExitSelected
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span className="font-semibold">{st.name}</span>
                      <span className={`text-[10px] ${isExitSelected ? 'text-slate-300' : 'text-slate-500'}`}>
                        ({st.walkDurationMinutes}m exit walk)
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {routes.length === 0 || !selectedRoute ? (
        <div className="bg-surface rounded-card border border-slate-200 p-8 text-center">
          <AlertTriangle className="w-8 h-8 text-amber-500 mx-auto mb-2" />
          <h2 className="text-base font-bold text-text-primary">No Viable Transit Routes Found</h2>
          <p className="text-xs text-text-secondary mt-1">
            {accessibleOnly
              ? 'No step-free ADA verified transit route was found between these locations. Try turning off the ADA filter or checking Bus mode.'
              : 'Please verify the selected addresses or transit modes.'}
          </p>
        </div>
      ) : (
        <>
          {/* MIDDLE: INTERACTIVE ROUTE MAP */}
          <section aria-label="Route map" className="bg-surface rounded-card border border-slate-200/90 shadow-card p-2">
            <TransitMap
              origin={originResolved}
              destination={destinationResolved}
              route={selectedRoute}
              nearbyOriginStations={nearbyOriginStations}
              nearbyDestStations={nearbyDestStations}
              highlightedStepIndex={highlightedStepIndex}
              highlightedWalkStepCoords={highlightedWalkStep?.coords || null}
              onSelectOriginStation={handleSelectPreferredOriginStation}
              onSelectDestStation={handleSelectPreferredDestStation}
              onSelectStep={idx => {
                setHighlightedWalkStep(null);
                setHighlightedStepIndex(idx === highlightedStepIndex ? null : idx);
              }}
            />
          </section>

          {/* BOTTOM / SIDE: SELECTABLE JOURNEY OPTIONS + SELECTED ITINERARY */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Journey Options List */}
            <div className="lg:col-span-7 space-y-3.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-text-secondary uppercase tracking-wider">
                  {routes.length} Route {routes.length === 1 ? 'Option' : 'Options'} · Door-to-Door Comparison
                </span>
                <span className="text-[11px] text-slate-500">
                  Updated {new Date(selectedRoute.freshnessTimestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              </div>

              {routes.map(route => {
                const isSelected = route.id === selectedRoute.id;
                const delta = route.minutesDifferenceFromDeadline;
                const isDisrupted = route.status === 'DISRUPTED';
                const hasBus = route.legs.some(l => l.type === 'BUS');
                const firstSeq = getFirstBoardingSequence(route, originResolved.name);

                return (
                  <div
                    key={route.id}
                    onClick={() => {
                      setSelectedRouteId(route.id);
                      setHighlightedStepIndex(null);
                      setHighlightedWalkStep(null);
                    }}
                    className={`cursor-pointer bg-surface rounded-card border p-4 sm:p-5 smooth-transition ${
                      isSelected
                        ? 'border-accent ring-2 ring-accent/20 shadow-card'
                        : 'border-slate-200/90 hover:border-slate-300 shadow-subtle'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2 mb-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {route.categoryLabel && (
                          <span
                            className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full ${
                              route.isRecommended
                                ? 'bg-accent text-white'
                                : 'bg-slate-100 text-slate-700 border border-slate-200'
                            }`}
                          >
                            {route.isRecommended && <ShieldCheck className="w-3 h-3" />}
                            <span>{route.categoryLabel}</span>
                          </span>
                        )}
                        <StatusChip status={route.status} />
                        {route.accessible && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-blue-700 bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded-full">
                            <Accessibility className="w-3 h-3" />
                            <span>ADA</span>
                          </span>
                        )}
                        {hasBus && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-cyan-800 bg-cyan-50 border border-cyan-200 px-2 py-0.5 rounded-full">
                            <Bus className="w-3 h-3 text-cyan-600" />
                            <span>Bus</span>
                          </span>
                        )}
                      </div>
                      <DataSourceBadge source={route.dataSource} />
                    </div>

                    {route.recommendationReason && (
                      <p className="text-xs text-slate-700 font-medium mb-3 bg-slate-50 p-2 rounded border border-slate-100 leading-relaxed">
                        {route.recommendationReason}
                      </p>
                    )}

                    {/* Core Timing Numbers */}
                    <div className="flex items-baseline justify-between py-1">
                      <div>
                        <div className="text-[11px] font-semibold text-text-secondary uppercase tracking-wider">Leave at</div>
                        <div className="text-xl sm:text-2xl font-extrabold text-accent">{route.departureTime}</div>
                      </div>

                      <div className="text-center px-2">
                        <div className="text-sm font-bold text-text-primary">{route.totalDurationMinutes} min</div>
                        <div className="text-[11px] text-text-secondary">
                          {route.transferCount === 0 ? 'Direct' : `${route.transferCount} transfer`}
                        </div>
                      </div>

                      <div className="text-right">
                        <div className="text-[11px] font-semibold text-text-secondary uppercase tracking-wider">Arrive</div>
                        <div className={`text-xl sm:text-2xl font-extrabold ${isDisrupted ? 'text-red-600' : 'text-text-primary'}`}>
                          {route.arrivalTime}
                        </div>
                      </div>
                    </div>

                    {/* First-Mile Walk & Boarding Point Summary */}
                    {firstSeq.walkMinutes > 0 && firstSeq.transitLabel && (
                      <div className="mt-2 px-2.5 py-1.5 rounded bg-slate-50/90 border border-slate-200/70 text-[11px] text-slate-700 flex items-center gap-1.5 flex-wrap">
                        <Footprints className="w-3 h-3 text-slate-500 shrink-0" />
                        <span className="font-semibold">
                          Walk {firstSeq.walkMinutes} min
                          {firstSeq.walkDistLabel ? ` (${firstSeq.walkDistLabel})` : ''}
                        </span>
                        <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                        <span className="font-medium text-text-primary">{firstSeq.boardingPoint}</span>
                        <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                        <span className="font-bold text-accent">Board {firstSeq.transitLabel}</span>
                      </div>
                    )}

                    {/* Exact Time Breakdown Bar (no double counting) */}
                    <div className="mt-2.5 pt-2.5 border-t border-slate-100 flex items-center justify-between text-[11px] text-text-secondary flex-wrap gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="inline-flex items-center gap-1 font-semibold text-slate-700">
                          <Footprints className="w-3.5 h-3.5 text-slate-500" />
                          <span>
                            {route.walkingMinutes}m walk
                            {route.walkingDistanceMeters ? ` (${route.walkingDistanceMeters}m)` : ''}
                          </span>
                        </span>
                        <span>•</span>
                        <span>Wait {route.waitingMinutes ?? 4}m</span>
                        {(route.stationAccessMinutes ?? 0) > 0 && (
                          <>
                            <span>•</span>
                            <span>Station access {route.stationAccessMinutes}m</span>
                          </>
                        )}
                        {(route.transferMinutes ?? 0) > 0 && (
                          <>
                            <span>•</span>
                            <span>Transfer {route.transferMinutes}m</span>
                          </>
                        )}
                        {initialRequest.mode === 'arrive_by' && (
                          <>
                            <span>•</span>
                            <span className={`font-semibold ${delta <= 0 ? 'text-[#15803D]' : 'text-[#DC2626]'}`}>
                              {delta <= 0 ? `${Math.abs(delta)}m early` : `${delta}m late`}
                            </span>
                          </>
                        )}
                      </div>

                      <div className="flex items-center gap-1 flex-wrap">
                        {route.legs
                          .filter(l => l.lineId)
                          .map((l, i) =>
                            l.type === 'BUS' ? (
                              <BusBadge key={i} line={l.lineId!} size="sm" />
                            ) : (
                              <SubwayBullet key={i} line={l.lineId!} size="sm" />
                            )
                          )}
                      </div>
                    </div>

                    {route.activeAlerts.length > 0 && (
                      <div className="mt-2 p-2 rounded bg-amber-50 border border-amber-200 text-[11px] text-amber-900 flex items-start gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                        <span>{route.activeAlerts[0].headerText}</span>
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Rideshare Backup Comparison Module (Uber & Lyft) */}
              {selectedRoute.rideshare && (
                <div className="bg-slate-900 text-white rounded-card p-4 sm:p-5 shadow-card border border-slate-700 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <div className="p-1.5 rounded-lg bg-amber-400 text-slate-950">
                        <Zap className="w-4 h-4 fill-slate-950" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="text-sm font-bold text-white">Rideshare Backup (Uber / Lyft)</h3>
                          {selectedRoute.rideshare.recommendedWhenDelayed && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-400 text-slate-950">
                              Recommended on Delay
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-300">
                          ~{selectedRoute.rideshare.drivingDistanceMiles} mi drive · Estimated arrival {selectedRoute.rideshare.uber.arrivalTime}
                        </p>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-lg font-extrabold">~{selectedRoute.rideshare.uber.estimatedDurationMinutes} min</div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="p-3 rounded-lg bg-slate-800 border border-slate-700 flex items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold">Uber · {selectedRoute.rideshare.uber.serviceName}</div>
                        <div className="text-sm font-extrabold text-amber-400">
                          ${selectedRoute.rideshare.uber.estimatedPriceMin} – ${selectedRoute.rideshare.uber.estimatedPriceMax}
                        </div>
                      </div>
                      <a
                        href={selectedRoute.rideshare.uber.deepLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white text-slate-950 text-xs font-bold rounded hover:bg-slate-100"
                      >
                        <span>Open</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>

                    <div className="p-3 rounded-lg bg-slate-800 border border-slate-700 flex items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold text-[#FF66D9]">Lyft · {selectedRoute.rideshare.lyft.serviceName}</div>
                        <div className="text-sm font-extrabold text-white">
                          ${selectedRoute.rideshare.lyft.estimatedPriceMin} – ${selectedRoute.rideshare.lyft.estimatedPriceMax}
                        </div>
                      </div>
                      <a
                        href={selectedRoute.rideshare.lyft.deepLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#FF00BF] text-white text-xs font-bold rounded hover:bg-[#E000A8]"
                      >
                        <span>Open</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Selected Journey Step-by-Step Directions */}
            <div className="lg:col-span-5">
              <div className="bg-surface rounded-card border border-slate-200/90 shadow-card p-5 sticky top-20 space-y-4">
                <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
                  <div>
                    <h2 className="text-base font-bold text-text-primary">Step-by-Step Directions</h2>
                    <p className="text-[11px] text-text-secondary mt-0.5">
                      Click any step or walking instruction to highlight it on the map
                    </p>
                  </div>
                  <span className="text-xs font-bold text-accent shrink-0">
                    {selectedRoute.totalDurationMinutes} min total
                  </span>
                </div>

                {/* Door-to-Door Boarding Sequence */}
                {(() => {
                  const seq = getFirstBoardingSequence(selectedRoute, originResolved.name);
                  if (seq.walkMinutes <= 0 && !seq.transitLabel) return null;
                  return (
                    <div className="p-2.5 rounded-lg bg-blue-50/60 border border-blue-200/80 text-xs text-slate-800 flex items-center gap-1.5 flex-wrap leading-relaxed">
                      <span className="font-semibold text-text-primary">{seq.originName}</span>
                      <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="font-semibold text-slate-700">
                        Walk {seq.walkMinutes} min{seq.walkDistLabel ? ` (${seq.walkDistLabel})` : ''}
                      </span>
                      {seq.boardingPoint && (
                        <>
                          <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span className="font-semibold text-text-primary">{seq.boardingPoint}</span>
                        </>
                      )}
                      {seq.transitLabel && (
                        <>
                          <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span className="font-bold text-accent">Board {seq.transitLabel}</span>
                        </>
                      )}
                    </div>
                  );
                })()}

                {/* Truthfulness & Provenance Summary */}
                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200/80 text-[11px] text-slate-600 flex items-start gap-2">
                  <Info className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" />
                  <div>
                    <div>{selectedRoute.scheduleSourceNote || 'MTA GTFS Schedule + Pedestrian Routing'}</div>
                    {(selectedRoute.stationAccessMinutes ?? 0) > 0 && (
                      <div className="text-slate-500 mt-0.5">
                        Includes ~{selectedRoute.stationAccessMinutes}m estimated station entrance/platform concourse walk (indoor paths unavailable in public GTFS).
                      </div>
                    )}
                  </div>
                </div>

                <div className="space-y-3">
                  {selectedRoute.legs.map((leg, idx) => {
                    const isSubway = leg.type === 'SUBWAY';
                    const isBus = leg.type === 'BUS';
                    const isTransfer = leg.type === 'TRANSFER';
                    const isWalk = leg.type === 'WALK';
                    const isWalkableSegment = isWalk || isTransfer;
                    const isHighlighted = highlightedStepIndex === idx;
                    const isExpanded = expandedSteps.has(idx);
                    const walkSteps = isWalkableSegment ? (leg.walkInstructions || []) : [];
                    const hasWalkSteps = walkSteps.length > 0;
                    const hasStops = (isSubway || isBus) && leg.stops && leg.stops.length > 2;
                    const distFormatted = formatWalkDistance(leg.distanceMeters);

                    return (
                      <div
                        key={idx}
                        onClick={() => {
                          setHighlightedWalkStep(null);
                          setHighlightedStepIndex(isHighlighted ? null : idx);
                        }}
                        className={`cursor-pointer rounded-lg border p-3 smooth-transition ${
                          isHighlighted
                            ? 'bg-blue-50/70 border-accent ring-1 ring-accent/30'
                            : 'bg-white border-slate-200/80 hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          <div className="shrink-0 mt-0.5">
                            {isSubway && leg.lineId ? (
                              <SubwayBullet line={leg.lineId} size="sm" />
                            ) : isBus && leg.lineId ? (
                              <BusBadge line={leg.lineId} size="sm" />
                            ) : isTransfer ? (
                              <div className="w-5 h-5 rounded-full bg-amber-100 text-amber-800 flex items-center justify-center text-[10px] font-bold">
                                ⇄
                              </div>
                            ) : (
                              <div className="w-5 h-5 rounded-full bg-slate-100 border border-slate-300 text-slate-600 flex items-center justify-center">
                                <Footprints className="w-3 h-3" />
                              </div>
                            )}
                          </div>

                          <div className="flex-1 min-w-0">
                            <div className="flex items-baseline justify-between gap-2 text-xs">
                              <span className="font-bold text-text-primary">
                                {isSubway && `${leg.lineId} Train${leg.headsign ? ` · toward ${leg.headsign}` : ''}`}
                                {isBus && `${leg.lineId} Bus`}
                                {isTransfer && (leg.isOutdoorTransfer ? 'Walk Transfer & Wait' : 'Transfer & Wait')}
                                {isWalk && 'Walk'}
                              </span>
                              <span className="text-text-secondary font-semibold shrink-0">
                                {leg.durationMinutes} min
                                {distFormatted ? ` (${distFormatted})` : ''}
                              </span>
                            </div>

                            <div className="text-xs text-text-secondary mt-0.5">
                              {leg.fromStationName}
                              {leg.fromStationName !== leg.toStationName && <> → {leg.toStationName}</>}
                            </div>

                            <div className="flex items-center gap-2 text-[11px] text-slate-500 mt-1 flex-wrap">
                              {leg.departureTime && leg.arrivalTime && (
                                <span className="inline-flex items-center gap-1">
                                  <Clock className="w-3 h-3" />
                                  {leg.departureTime} – {leg.arrivalTime}
                                </span>
                              )}
                              {isWalkableSegment && leg.walkSource === 'APPROXIMATE_GRID' && (
                                <span className="text-amber-700 font-medium">· Approx. street grid (live path unavailable)</span>
                              )}
                              {(isSubway || isBus) && (leg.waitMinutes ?? 0) > 0 && (
                                <span className="font-medium text-slate-600">
                                  · Wait {leg.waitMinutes}m ({leg.source === 'OFFICIAL_LIVE' ? 'Live MTA' : 'Scheduled'})
                                </span>
                              )}
                            </div>

                            {leg.disrupted && (
                              <div className="mt-1.5 p-2 rounded bg-red-50 text-red-700 text-[11px] border border-red-200 font-medium">
                                Disruption: {leg.disruptionReason}
                              </div>
                            )}

                            {(isWalkableSegment || hasStops) && (
                              <button
                                type="button"
                                onClick={e => toggleExpandStep(idx, e)}
                                className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold text-accent hover:underline"
                              >
                                {isExpanded ? (
                                  <>
                                    <span>
                                      {isWalkableSegment ? 'Hide walking directions' : 'Hide stops'}
                                    </span>
                                    <ChevronUp className="w-3 h-3" />
                                  </>
                                ) : (
                                  <>
                                    <span>
                                      {isWalkableSegment
                                        ? hasWalkSteps
                                          ? `Walking directions (${walkSteps.length} steps)`
                                          : 'Walking directions'
                                        : `Ride ${leg.stopCount} stops`}
                                    </span>
                                    <ChevronDown className="w-3 h-3" />
                                  </>
                                )}
                              </button>
                            )}

                            {isExpanded && isWalkableSegment && (
                              <div
                                className="mt-2 pl-3 border-l-2 border-slate-200 space-y-1.5 text-[11px] text-slate-700"
                                onClick={e => e.stopPropagation()}
                              >
                                {hasWalkSteps ? (
                                  <ol className="space-y-1">
                                    {walkSteps.map((wi, wIdx) => {
                                      const isStepActive =
                                        highlightedWalkStep?.legIndex === idx &&
                                        highlightedWalkStep?.stepIndex === wIdx;
                                      const stepDist = formatWalkDistance(wi.distanceMeters);
                                      return (
                                        <li key={wIdx}>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              if (isStepActive) {
                                                setHighlightedWalkStep(null);
                                              } else {
                                                setHighlightedStepIndex(idx);
                                                setHighlightedWalkStep({
                                                  legIndex: idx,
                                                  stepIndex: wIdx,
                                                  coords:
                                                    wi.pathCoordinates && wi.pathCoordinates.length >= 2
                                                      ? wi.pathCoordinates
                                                      : null,
                                                });
                                              }
                                            }}
                                            className={`w-full text-left px-2 py-1 rounded flex items-start justify-between gap-2 smooth-transition ${
                                              isStepActive
                                                ? 'bg-blue-100/80 text-blue-950 font-semibold ring-1 ring-accent/40'
                                                : 'hover:bg-slate-50 text-slate-700'
                                            }`}
                                          >
                                            <span className="min-w-0">
                                              <span className="text-slate-400 font-semibold mr-1.5">{wIdx + 1}.</span>
                                              <span>{wi.instruction}</span>
                                              {wi.streetName && !wi.instruction.toLowerCase().includes(wi.streetName.toLowerCase()) && (
                                                <span className="ml-1.5 px-1.5 py-0.2 rounded bg-slate-100 text-slate-600 font-medium text-[10px]">
                                                  {wi.streetName}
                                                </span>
                                              )}
                                            </span>
                                            {stepDist && (
                                              <span className="text-slate-500 font-medium shrink-0">
                                                {stepDist}
                                              </span>
                                            )}
                                          </button>
                                        </li>
                                      );
                                    })}
                                  </ol>
                                ) : (
                                  <div className="p-2 rounded bg-amber-50/80 border border-amber-200/80 text-amber-900 leading-relaxed">
                                    {leg.walkUnavailableReason ||
                                      'Turn-by-turn street walking directions are unavailable from the pedestrian routing provider for this segment.'}
                                  </div>
                                )}
                              </div>
                            )}

                            {isExpanded && hasStops && (
                              <ul className="mt-2 pl-3 border-l-2 border-accent/40 space-y-1 text-[11px] text-slate-600">
                                {leg.stops!.map((sName, sIdx) => (
                                  <li key={sIdx} className="flex items-center gap-1.5">
                                    <span className="w-1.5 h-1.5 rounded-full bg-slate-400 shrink-0" />
                                    <span>{sName}</span>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {onSaveAsCommute && (
                  <div className="pt-2 border-t border-slate-100">
                    <button
                      onClick={() => onSaveAsCommute(selectedRoute)}
                      className="w-full py-2.5 px-4 bg-slate-100 hover:bg-slate-200 text-text-primary text-xs font-semibold rounded-subtle smooth-transition"
                    >
                      Save This Route as a Commute
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
