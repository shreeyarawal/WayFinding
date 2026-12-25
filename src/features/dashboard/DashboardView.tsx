import React, { useState } from 'react';
import { SavedCommute, RouteOption, ServiceAlert, SavedPlace, WeatherAlertsResponse } from '@shared/types.js';
import { StatusChip } from '../../components/StatusChip.js';
import { SubwayBullet } from '../../components/SubwayBullet.js';
import { BusBadge } from '../../components/BusBadge.js';
import { LocationAutocomplete } from '../../components/LocationAutocomplete.js';
import { DataSourceBadge } from '../../components/DataSourceBadge.js';
import { 
  ArrowRight, 
  Clock, 
  MapPin, 
  AlertTriangle, 
  Plus, 
  Play, 
  Pause, 
  ChevronRight, 
  Navigation,
  Sparkles,
  RefreshCw,
  Home,
  Briefcase,
  Layers,
  Bus,
  Train,
  Zap,
  ExternalLink,
  CloudSnow,
  CloudRain,
  Wind,
  Thermometer,
  CloudLightning,
  Droplets
} from 'lucide-react';

interface DashboardViewProps {
  nextCommute: SavedCommute | null;
  savedCommutes: SavedCommute[];
  savedPlaces?: SavedPlace[];
  activeAlerts: ServiceAlert[];
  weatherAlerts?: WeatherAlertsResponse | null;
  demoModeEnabled?: boolean;
  isLoading: boolean;
  onPlanTrip: (payload: {
    originName: string;
    originStationId?: string;
    originCoordinates?: { latitude: number; longitude: number };
    destinationName: string;
    destinationStationId?: string;
    destinationCoordinates?: { latitude: number; longitude: number };
    targetArrivalTime: string;
    mode: 'arrive_by' | 'leave_now';
    safetyBufferMinutes: number;
    preferredModes?: ('subway' | 'bus' | 'walk')[];
  }) => void;
  onViewRoute: (commute: SavedCommute) => void;
  onEditCommute: (commute: SavedCommute) => void;
  onToggleCommute: (id: string) => void;
  onNewCommuteClick: () => void;
  onRefresh: () => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  nextCommute,
  savedCommutes,
  savedPlaces = [],
  activeAlerts,
  weatherAlerts = null,
  demoModeEnabled = true,
  isLoading,
  onPlanTrip,
  onViewRoute,
  onEditCommute,
  onToggleCommute,
  onNewCommuteClick,
  onRefresh,
}) => {
  // Quick trip planner state
  const [originName, setOriginName] = useState('');
  const [originStationId, setOriginStationId] = useState<string | undefined>();
  const [originCoords, setOriginCoords] = useState<{ latitude: number; longitude: number } | undefined>();
  const [destName, setDestName] = useState('');
  const [destStationId, setDestStationId] = useState<string | undefined>();
  const [destCoords, setDestCoords] = useState<{ latitude: number; longitude: number } | undefined>();
  const [planMode, setPlanMode] = useState<'arrive_by' | 'leave_now'>('arrive_by');
  const [targetTime, setTargetTime] = useState('09:00');
  const [bufferMinutes, setBufferMinutes] = useState(10);
  const [transitModeFilter, setTransitModeFilter] = useState<'all' | 'subway' | 'bus'>('all');

  const handleTripSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedOrigin = originName.trim();
    const trimmedDest = destName.trim();
    if (!trimmedOrigin || !trimmedDest) return;

    const matchedOrigin = savedPlaces.find(
      p => p.name.trim().toLowerCase() === trimmedOrigin.toLowerCase()
    );
    const matchedDest = savedPlaces.find(
      p => p.name.trim().toLowerCase() === trimmedDest.toLowerCase()
    );

    let preferredModes: ('subway' | 'bus' | 'walk')[] = ['subway', 'bus', 'walk'];
    if (transitModeFilter === 'subway') preferredModes = ['subway', 'walk'];
    if (transitModeFilter === 'bus') preferredModes = ['bus', 'walk'];

    onPlanTrip({
      originName: matchedOrigin?.name || trimmedOrigin,
      originStationId: originStationId || matchedOrigin?.stationId,
      originCoordinates:
        originCoords ||
        (matchedOrigin ? { latitude: matchedOrigin.latitude, longitude: matchedOrigin.longitude } : undefined),
      destinationName: matchedDest?.name || trimmedDest,
      destinationStationId: destStationId || matchedDest?.stationId,
      destinationCoordinates:
        destCoords ||
        (matchedDest ? { latitude: matchedDest.latitude, longitude: matchedDest.longitude } : undefined),
      targetArrivalTime: targetTime,
      mode: planMode,
      safetyBufferMinutes: bufferMinutes,
      preferredModes,
    });
  };

  const currentDateStr = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  }).format(new Date());

  const evaluation = nextCommute?.lastEvaluation;
  const isDisrupted = evaluation?.status === 'DISRUPTED';

  return (
    <div className="space-y-6 pb-20 md:pb-8">
      {/* Date & Refresh Header */}
      <div className="flex items-center justify-between">
        <div>
          <span className="text-xs font-semibold uppercase tracking-wider text-text-secondary">NYC Today</span>
          <h1 className="text-xl font-bold text-text-primary tracking-tight">{currentDateStr}</h1>
        </div>
        <button
          onClick={onRefresh}
          disabled={isLoading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-600 bg-white border border-slate-200 rounded-subtle hover:bg-slate-50 active:bg-slate-100 smooth-transition shadow-sm disabled:opacity-50"
          aria-label="Refresh transit conditions"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          <span className="hidden sm:inline">Refresh Data</span>
        </button>
      </div>

      {/* 0. COMPACT WEATHER & COMMUTE ALERT CARD (Above Next Commute; hidden when no risk) */}
      {(() => {
        const visibleWeatherAlerts = (weatherAlerts?.alerts || []).filter(
          (a) => a.affectedCommutes.length > 0 && (!a.isSimulated || (demoModeEnabled && weatherAlerts?.demoModeEnabled))
        );
        if (!weatherAlerts?.hasRelevantRisk || visibleWeatherAlerts.length === 0) {
          return null;
        }
        const topAlert = visibleWeatherAlerts[0];
        const primaryMatch = topAlert.affectedCommutes[0];
        const WeatherIcon =
          topAlert.type === 'SNOW_ADVISORY' || topAlert.type === 'ICE_ADVISORY'
            ? CloudSnow
            : topAlert.type === 'THUNDERSTORM'
            ? CloudLightning
            : topAlert.type === 'FLOODING'
            ? Droplets
            : topAlert.type === 'HEAVY_RAIN'
            ? CloudRain
            : topAlert.type === 'HIGH_WIND'
            ? Wind
            : Thermometer;

        const formattedUpdatedAt = topAlert.updatedAt
          ? new Intl.DateTimeFormat('en-US', {
              timeZone: 'America/New_York',
              hour: 'numeric',
              minute: '2-digit',
            }).format(new Date(topAlert.updatedAt))
          : null;

        return (
          <section
            aria-label="Weather commute alert"
            data-testid="weather-commute-alert"
            className={`bg-surface rounded-card border shadow-card p-4 smooth-transition ${
              topAlert.isSimulated
                ? 'border-amber-200/90 bg-gradient-to-r from-amber-50/50 via-white to-white'
                : 'border-blue-200/90 bg-gradient-to-r from-blue-50/40 via-white to-white'
            }`}
          >
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div className="flex items-start gap-3 min-w-0 flex-1">
                <div
                  className={`p-2 rounded-lg shrink-0 ${
                    topAlert.isSimulated
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-blue-50 text-accent'
                  }`}
                >
                  <WeatherIcon className="w-4 h-4" />
                </div>

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-sm font-bold text-text-primary">{topAlert.title}</h2>
                    <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                      {topAlert.severity}
                    </span>
                    {topAlert.isSimulated ? (
                      <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300">
                        Simulated Demo · Not Real Weather
                      </span>
                    ) : (
                      <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-blue-50 text-accent border border-blue-200">
                        {topAlert.providerLabel}
                      </span>
                    )}
                    {formattedUpdatedAt && (
                      <span className="text-[10px] text-text-secondary">
                        Updated {formattedUpdatedAt}
                      </span>
                    )}
                  </div>

                  <p className="text-xs text-slate-700 leading-relaxed">
                    {topAlert.headline} <span className="text-text-secondary">{topAlert.recommendation}</span>
                  </p>

                  {primaryMatch && (
                    <div className="text-[11px] text-text-secondary flex items-center gap-2 flex-wrap pt-0.5">
                      <span className="font-semibold text-text-primary">
                        {primaryMatch.impactSummary}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">
                        Suggested +{primaryMatch.recommendedExtraBufferMinutes}m buffer
                      </span>
                      {topAlert.temperatureF !== undefined && (
                        <span>· {topAlert.temperatureF}°F</span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </section>
        );
      })()}

      {/* 1. HERO CARD: NEXT COMMUTE */}
      {nextCommute && evaluation ? (
        <section aria-labelledby="hero-heading" className="relative overflow-hidden bg-surface rounded-card border border-slate-200/90 shadow-card p-5 sm:p-6 smooth-transition">
          <div className="flex items-start justify-between gap-3 mb-4">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <span className="text-xs font-bold uppercase tracking-wider text-accent">Next Commute</span>
                <span className="text-slate-300">•</span>
                <span className="text-xs text-text-secondary font-medium">{nextCommute.label}</span>
              </div>
              <h2 id="hero-heading" className="text-lg sm:text-xl font-bold text-text-primary tracking-tight flex items-center gap-2">
                <span className="flex items-center gap-1.5">
                  {nextCommute.origin.name.toLowerCase().includes('home') && (
                    <Home className="w-4 h-4 text-accent shrink-0" />
                  )}
                  <span>{nextCommute.origin.name.split('/')[0]}</span>
                </span>
                <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
                <span className="flex items-center gap-1.5">
                  {nextCommute.destination.name.toLowerCase().includes('work') && (
                    <Briefcase className="w-4 h-4 text-amber-600 shrink-0" />
                  )}
                  <span>{nextCommute.destination.name.split('/')[0]}</span>
                </span>
              </h2>
              {nextCommute.origin.address && (
                <p className="text-[11px] text-text-secondary mt-0.5">
                  Door-to-door from: <span className="font-medium text-slate-700">{nextCommute.origin.address}</span>
                </p>
              )}
            </div>
            <StatusChip status={evaluation?.status || 'NO_DATA'} />
          </div>

          {/* Primary Action Numbers: LEAVE BY & ETA */}
          <div className="grid grid-cols-2 gap-3 sm:gap-4 my-5 p-4 rounded-xl bg-slate-50/80 border border-slate-100">
            <div>
              <div className="text-xs font-semibold text-text-secondary uppercase tracking-wider">Leave by</div>
              <div className="text-2xl sm:text-3xl font-extrabold text-accent mt-0.5 tracking-tight">
                {evaluation.recommendedLeaveTime}
              </div>
              <div className="text-[11px] text-text-secondary mt-1 flex items-center gap-1">
                <Clock className="w-3 h-3" />
                <span>Includes {nextCommute.schedule.safetyBufferMinutes}m safety buffer</span>
              </div>
            </div>

            <div className="border-l border-slate-200 pl-3 sm:pl-4">
              <div className="text-xs font-semibold text-text-secondary uppercase tracking-wider">Destination ETA</div>
              <div className={`text-2xl sm:text-3xl font-extrabold mt-0.5 tracking-tight ${isDisrupted ? 'text-red-600' : 'text-text-primary'}`}>
                {evaluation.estimatedArrivalTime}
              </div>
              <div className="text-[11px] text-text-secondary mt-1">
                Arrive by {evaluation.targetArrivalTime} ({evaluation.deadlineDeltaMinutes <= 0 ? `${Math.abs(evaluation.deadlineDeltaMinutes)}m early` : `${evaluation.deadlineDeltaMinutes}m late`})
              </div>
            </div>
          </div>

          {/* Compact Live Commute Status Summary (Transit Status, Next Subway/Bus, Weather, Last Updated) */}
          {evaluation.liveSummary && (() => {
            const summary = evaluation.liveSummary;
            const statusColorClass =
              summary.transitStatus === 'ON_TRACK'
                ? 'text-emerald-700'
                : summary.transitStatus === 'SUSPENDED'
                ? 'text-red-700'
                : summary.transitStatus === 'DELAYED' || summary.transitStatus === 'SERVICE_CHANGE'
                ? 'text-amber-700'
                : 'text-slate-600';

            const lastUpdatedFormatted = new Intl.DateTimeFormat('en-US', {
              timeZone: 'America/New_York',
              hour: 'numeric',
              minute: '2-digit',
            }).format(new Date(summary.lastUpdated));

            return (
              <div
                data-testid="live-commute-status-summary"
                className="mb-4 px-3.5 py-2.5 rounded-lg bg-slate-50/70 border border-slate-200/80 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs"
              >
                <div className="flex items-center gap-1.5">
                  <span className="text-text-secondary font-medium">Transit Status:</span>
                  <span className={`font-bold ${statusColorClass}`}>
                    {summary.transitStatusLabel}
                  </span>
                </div>

                {summary.usesSubway && summary.nextSubway && (
                  <div className="flex items-center gap-1.5">
                    <Train className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                    <span className="text-text-secondary font-medium">Next Subway:</span>
                    <span className="font-bold text-text-primary">
                      {summary.nextSubway.minutesAway !== null
                        ? `${summary.nextSubway.minutesAway} min`
                        : 'Unavailable'}
                    </span>
                    <span className="text-[11px] text-slate-600">
                      ({summary.nextSubway.lineId} · {summary.nextSubway.stationName.split('/')[0]})
                    </span>
                    <span
                      className={`text-[10px] font-semibold px-1.5 py-0.2 rounded border ${
                        summary.nextSubway.statusLabel === 'Live MTA'
                          ? 'bg-blue-50 text-blue-700 border-blue-200'
                          : summary.nextSubway.statusLabel === 'Data Delayed' || summary.nextSubway.statusLabel === 'Unavailable'
                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                          : 'bg-slate-100 text-slate-600 border-slate-200'
                      }`}
                    >
                      {summary.nextSubway.statusLabel}
                    </span>
                  </div>
                )}

                {summary.usesBus && summary.nextBus && (
                  <div className="flex items-center gap-1.5">
                    <Bus className="w-3.5 h-3.5 text-cyan-600 shrink-0" />
                    <span className="text-text-secondary font-medium">Next Bus:</span>
                    <span className="font-bold text-text-primary">
                      {summary.nextBus.minutesAway !== null
                        ? `${summary.nextBus.minutesAway} min`
                        : 'Unavailable'}
                    </span>
                    <span className="text-[11px] text-slate-600">
                      ({summary.nextBus.lineId} · {summary.nextBus.stopName})
                    </span>
                    <span
                      className={`text-[10px] font-semibold px-1.5 py-0.2 rounded border ${
                        summary.nextBus.statusLabel === 'Live MTA'
                          ? 'bg-blue-50 text-blue-700 border-blue-200'
                          : summary.nextBus.statusLabel === 'Data Delayed' || summary.nextBus.statusLabel === 'Unavailable'
                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                          : 'bg-slate-100 text-slate-600 border-slate-200'
                      }`}
                    >
                      {summary.nextBus.statusLabel}
                    </span>
                  </div>
                )}

                <div className="flex items-center gap-1.5">
                  <span className="text-text-secondary font-medium">Weather:</span>
                  <span
                    className={`font-semibold ${
                      summary.weatherStatus.hasAdvisory
                        ? 'text-amber-700'
                        : summary.weatherStatus.source === 'STALE_UNAVAILABLE'
                        ? 'text-slate-500'
                        : 'text-text-primary'
                    }`}
                  >
                    {summary.weatherStatus.summary}
                  </span>
                </div>

                <div className="flex items-center gap-1 text-[11px] text-slate-500 ml-auto">
                  <Clock className="w-3 h-3" />
                  <span>Updated {lastUpdatedFormatted}</span>
                </div>
              </div>
            );
          })()}

          {/* Disruption Alert & Side-by-Side Alternative Banner */}
          {isDisrupted && (
            <div className="mb-4 p-3.5 rounded-lg bg-red-50 border border-red-200 space-y-2.5">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <div className="text-xs flex-1">
                  <div className="font-bold text-red-900">{evaluation.statusMessage}</div>
                  {evaluation.alternativeRoute && (
                    <div className="text-red-700 mt-1">
                      Viable transit alternative via <span className="font-semibold">{evaluation.alternativeRoute.summary}</span> gets you there by <span className="font-bold underline">{evaluation.alternativeRoute.arrivalTime}</span>.
                    </div>
                  )}
                </div>
              </div>

              {/* Instant Rideshare (Uber / Lyft) Recommendation */}
              {evaluation.chosenRoute?.rideshare && (
                <div className="pt-2 border-t border-red-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-1.5 text-slate-800">
                    <span className="p-1 rounded bg-slate-900 text-amber-300">
                      <Zap className="w-3.5 h-3.5 fill-amber-300" />
                    </span>
                    <span className="font-bold text-slate-900">Fast Rideshare Alternative:</span>
                    <span className="text-slate-600">
                      Uber/Lyft takes ~{evaluation.chosenRoute.rideshare.uber.estimatedDurationMinutes} min (~${evaluation.chosenRoute.rideshare.uber.estimatedPriceMin})
                    </span>
                  </div>

                  <a
                    href={evaluation.chosenRoute.rideshare.uber.deepLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-bold text-accent hover:text-accent-hover underline"
                  >
                    <span>Order Uber / Lyft</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              )}
            </div>
          )}

          {/* Route Summary & Action */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-100">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-medium text-text-secondary">Route:</span>
              <span className="text-xs font-semibold text-text-primary">
                {evaluation.chosenRoute?.summary || evaluation.statusMessage}
              </span>
              <div className="flex items-center gap-1">
                {(evaluation.chosenRoute?.legs || [])
                  .filter(l => l.lineId)
                  .map((leg, idx) => (
                    leg.type === 'BUS' ? (
                      <BusBadge key={idx} line={leg.lineId!} size="sm" />
                    ) : (
                      <SubwayBullet key={idx} line={leg.lineId!} size="sm" />
                    )
                  ))}
              </div>
              <DataSourceBadge source={evaluation.dataSource} />
            </div>

            <button
              onClick={() => onViewRoute(nextCommute)}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-accent hover:bg-accent-hover text-white text-xs font-semibold rounded-subtle smooth-transition shadow-sm"
            >
              <span>{isDisrupted ? 'View Alternatives' : 'View Route Details'}</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </section>
      ) : (
        /* Graceful Empty State when no commute saved */
        <section className="bg-surface rounded-card border border-dashed border-slate-300 p-8 text-center">
          <Navigation className="w-10 h-10 text-slate-400 mx-auto mb-3 opacity-80" />
          <h2 className="text-base font-bold text-text-primary">No Scheduled Commute</h2>
          <p className="text-xs text-text-secondary max-w-sm mx-auto mt-1 mb-4">
            Save your daily trip (e.g., Home to Work or School) to see instant leave-by times, delay alerts, and automatic alternative routes.
          </p>
          <button
            onClick={onNewCommuteClick}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-accent hover:bg-accent-hover text-white text-xs font-semibold rounded-subtle smooth-transition shadow-sm"
          >
            <Plus className="w-4 h-4" />
            <span>Save Your First Commute</span>
          </button>
        </section>
      )}

      {/* 2. PLAN A TRIP (Door-to-Door, Any Location, All Transportation Modes) */}
      <section aria-labelledby="plan-heading" className="bg-surface rounded-card border border-slate-200/90 shadow-card p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
          <div>
            <h2 id="plan-heading" className="text-base font-bold text-text-primary flex items-center gap-2">
              <span>Plan a Trip</span>
              <span className="text-xs font-normal text-text-secondary">· Door-to-Door Multimodal NYC Transit</span>
            </h2>
            <p className="text-xs text-text-secondary mt-0.5">
              Enter any home address, landmark, bus stop, or subway station
            </p>
          </div>

          {/* Mode Preference Selector */}
          <div className="flex rounded-subtle bg-slate-100 p-0.5 border border-slate-200 shrink-0 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setTransitModeFilter('all')}
              className={`flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded smooth-transition ${transitModeFilter === 'all' ? 'bg-white text-text-primary shadow-sm' : 'text-text-secondary'}`}
            >
              <Layers className="w-3.5 h-3.5 text-accent" />
              <span>All Modes</span>
            </button>
            <button
              type="button"
              onClick={() => setTransitModeFilter('subway')}
              className={`flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded smooth-transition ${transitModeFilter === 'subway' ? 'bg-white text-text-primary shadow-sm' : 'text-text-secondary'}`}
            >
              <Train className="w-3.5 h-3.5 text-blue-600" />
              <span>Subway Only</span>
            </button>
            <button
              type="button"
              onClick={() => setTransitModeFilter('bus')}
              className={`flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded smooth-transition ${transitModeFilter === 'bus' ? 'bg-white text-text-primary shadow-sm' : 'text-text-secondary'}`}
            >
              <Bus className="w-3.5 h-3.5 text-cyan-600" />
              <span>Bus Only</span>
            </button>
          </div>
        </div>

        <form onSubmit={handleTripSubmit} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
            <LocationAutocomplete
              id="origin-input"
              label="Origin (Home, Address, Landmark, or Stop)"
              placeholder="e.g. Home, 740 West End Ave, or Times Sq"
              value={originName}
              savedPlaces={savedPlaces}
              onChange={(name, id, coords) => {
                setOriginName(name);
                setOriginStationId(id);
                setOriginCoords(coords);
              }}
              required
            />
            <LocationAutocomplete
              id="destination-input"
              label="Destination (Work, Address, Landmark, or Stop)"
              placeholder="e.g. Work, 350 5th Ave, or Grand Central"
              value={destName}
              savedPlaces={savedPlaces}
              focusCoordinates={originCoords}
              onChange={(name, id, coords) => {
                setDestName(name);
                setDestStationId(id);
                setDestCoords(coords);
              }}
              required
            />
          </div>

          {/* Time & Buffer Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <div className="flex items-center gap-2 flex-wrap">
              <div className="flex rounded-subtle bg-slate-100 p-0.5 border border-slate-200">
                <button
                  type="button"
                  onClick={() => setPlanMode('arrive_by')}
                  className={`px-3 py-1 text-xs font-semibold rounded ${planMode === 'arrive_by' ? 'bg-white text-text-primary shadow-sm' : 'text-text-secondary'}`}
                >
                  Arrive by
                </button>
                <button
                  type="button"
                  onClick={() => setPlanMode('leave_now')}
                  className={`px-3 py-1 text-xs font-semibold rounded ${planMode === 'leave_now' ? 'bg-white text-text-primary shadow-sm' : 'text-text-secondary'}`}
                >
                  Leave now
                </button>
              </div>

              {planMode === 'arrive_by' && (
                <input
                  type="time"
                  value={targetTime}
                  onChange={(e) => setTargetTime(e.target.value)}
                  className="px-2.5 py-1 text-xs font-semibold bg-white border border-slate-200 rounded-subtle text-text-primary focus:outline-none focus:ring-2 focus:ring-accent"
                />
              )}

              <select
                value={bufferMinutes}
                onChange={(e) => setBufferMinutes(Number(e.target.value))}
                className="px-2.5 py-1 text-xs font-medium bg-white border border-slate-200 rounded-subtle text-text-secondary focus:outline-none"
              >
                <option value={5}>5m buffer</option>
                <option value={10}>10m buffer</option>
                <option value={15}>15m buffer</option>
                <option value={20}>20m buffer</option>
              </select>
            </div>

            <button
              type="submit"
              disabled={!originName || !destName}
              className="w-full sm:w-auto px-5 py-2.5 bg-accent hover:bg-accent-hover active:bg-blue-800 disabled:opacity-40 text-white text-sm font-semibold rounded-subtle smooth-transition shadow-sm flex items-center justify-center gap-2"
            >
              <span>Find Routes</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </form>
      </section>

      {/* 3. SAVED COMMUTES (Compact List) */}
      <section aria-labelledby="saved-heading" className="bg-surface rounded-card border border-slate-200/90 shadow-card p-5 sm:p-6">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 id="saved-heading" className="text-base font-bold text-text-primary">Saved Commutes</h2>
            <p className="text-xs text-text-secondary">Monitored automatically around your schedule</p>
          </div>
          <button
            onClick={onNewCommuteClick}
            className="inline-flex items-center gap-1 text-xs font-semibold text-accent hover:text-accent-hover"
          >
            <Plus className="w-4 h-4" />
            <span>Add Commute</span>
          </button>
        </div>

        {savedCommutes.length === 0 ? (
          <p className="text-xs text-slate-500 py-3">No saved commutes yet.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {savedCommutes.map((c) => {
              const evalData = c.lastEvaluation;
              return (
                <div key={c.id} className="py-3.5 flex items-center justify-between gap-3 first:pt-0 last:pb-0">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 mb-0.5">
                      <span className="font-semibold text-sm text-text-primary truncate">{c.label}</span>
                      {evalData && <StatusChip status={evalData.status} />}
                    </div>
                    <div className="text-xs text-text-secondary truncate">
                      {c.origin.name.split('/')[0]} → {c.destination.name.split('/')[0]}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1 flex items-center gap-2 flex-wrap">
                      <span>Target: {c.schedule.targetArrivalTime}</span>
                      <span>•</span>
                      <span>
                        {c.schedule.isRecurring 
                          ? (c.schedule.daysOfWeek.length === 5 ? 'Mon–Fri' : `${c.schedule.daysOfWeek.length} days/wk`)
                          : `One-time (${c.schedule.oneTimeDate})`}
                      </span>
                      {evalData && (
                        <>
                          <span>•</span>
                          <span className="font-semibold text-text-primary">Leave by {evalData.recommendedLeaveTime}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() => onToggleCommute(c.id)}
                      className={`p-2 rounded-full smooth-transition ${c.isActive ? 'text-emerald-700 bg-emerald-50 hover:bg-emerald-100' : 'text-slate-400 bg-slate-100 hover:bg-slate-200'}`}
                      title={c.isActive ? 'Pause commute monitoring' : 'Resume commute monitoring'}
                      aria-label={c.isActive ? `Pause ${c.label}` : `Resume ${c.label}`}
                    >
                      {c.isActive ? <Play className="w-3.5 h-3.5 fill-current" /> : <Pause className="w-3.5 h-3.5" />}
                    </button>
                    <button
                      onClick={() => onEditCommute(c)}
                      className="px-2.5 py-1.5 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-subtle smooth-transition"
                    >
                      Edit
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 4. RELEVANT ALERTS ONLY (Contextual, No Wall of Noise) */}
      {activeAlerts.length > 0 && (
        <section aria-labelledby="alerts-heading" className="bg-surface rounded-card border border-slate-200/90 shadow-card p-5 sm:p-6">
          <div className="flex items-center gap-2 mb-3">
            <AlertTriangle className="w-4 h-4 text-amber-600" />
            <h2 id="alerts-heading" className="text-base font-bold text-text-primary">Relevant Transit Advisories</h2>
          </div>
          <div className="space-y-3">
            {activeAlerts.slice(0, 3).map((alert) => (
              <div key={alert.id} className="p-3 rounded-lg bg-amber-50/60 border border-amber-200/80 text-xs">
                <div className="flex items-center gap-2 mb-1">
                  <div className="flex items-center gap-1">
                    {alert.affectedLines.map((line) => (
                      <SubwayBullet key={line} line={line} size="sm" />
                    ))}
                  </div>
                  <span className="font-bold text-amber-900">{alert.headerText}</span>
                </div>
                <p className="text-amber-800 leading-relaxed">{alert.descriptionText}</p>
                <div className="mt-2 text-[10px] text-amber-700 font-medium flex items-center justify-between">
                  <span>Cause: {alert.cause}</span>
                  <span>Updated: {new Date(alert.lastUpdated).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
