import React, { useState } from 'react';
import { RouteOption, LegStep } from '@shared/types.js';
import { StatusChip } from '../../components/StatusChip.js';
import { SubwayBullet } from '../../components/SubwayBullet.js';
import { BusBadge } from '../../components/BusBadge.js';
import { DataSourceBadge } from '../../components/DataSourceBadge.js';
import { 
  ArrowLeft, 
  Clock, 
  Footprints, 
  ArrowRight, 
  Check, 
  AlertTriangle, 
  ShieldCheck, 
  Bus,
  Train
} from 'lucide-react';

interface TripPlannerViewProps {
  routes: RouteOption[];
  originName: string;
  destinationName: string;
  targetArrivalTime?: string;
  onBack: () => void;
  onSaveAsCommute?: (route: RouteOption) => void;
}

export const TripPlannerView: React.FC<TripPlannerViewProps> = ({
  routes,
  originName,
  destinationName,
  targetArrivalTime,
  onBack,
  onSaveAsCommute,
}) => {
  const [selectedRouteId, setSelectedRouteId] = useState<string>(routes[0]?.id || '');
  const selectedRoute = routes.find(r => r.id === selectedRouteId) || routes[0];

  return (
    <div className="space-y-6 pb-20 md:pb-8">
      {/* Top Header */}
      <div className="flex items-center gap-3">
        <button
          onClick={onBack}
          className="p-2 text-slate-500 hover:text-text-primary hover:bg-slate-100 rounded-full smooth-transition"
          aria-label="Back to dashboard"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div>
          <span className="text-xs font-semibold uppercase tracking-wider text-text-secondary">Route Options</span>
          <h1 className="text-lg sm:text-xl font-bold text-text-primary tracking-tight flex items-center gap-2">
            <span>{originName.split('/')[0]}</span>
            <ArrowRight className="w-4 h-4 text-slate-400" />
            <span>{destinationName.split('/')[0]}</span>
          </h1>
        </div>
      </div>

      {routes.length === 0 ? (
        <div className="bg-surface rounded-card border border-slate-200 p-8 text-center">
          <AlertTriangle className="w-8 h-8 text-amber-500 mx-auto mb-2" />
          <h2 className="text-base font-bold text-text-primary">No Viable Transit Routes Found</h2>
          <p className="text-xs text-text-secondary mt-1">
            Please verify the addresses or stations selected.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Column: 2–4 Comparable Route Cards */}
          <div className="lg:col-span-7 space-y-3.5">
            <div className="text-xs font-semibold text-text-secondary uppercase tracking-wider">
              {routes.length} Multimodal Options · Sorted by Deadline Reliability
            </div>

            {routes.map((route) => {
              const isSelected = route.id === selectedRouteId;
              const delta = route.minutesDifferenceFromDeadline;
              const isDisrupted = route.status === 'DISRUPTED';
              const hasBus = route.legs.some(l => l.type === 'BUS');
              const hasSubway = route.legs.some(l => l.type === 'SUBWAY');

              return (
                <div
                  key={route.id}
                  onClick={() => setSelectedRouteId(route.id)}
                  className={`cursor-pointer bg-surface rounded-card border p-4 sm:p-5 smooth-transition ${
                    isSelected
                      ? 'border-accent ring-2 ring-accent/20 shadow-card'
                      : 'border-slate-200/90 hover:border-slate-300 shadow-subtle'
                  }`}
                >
                  {/* Card Header & Badge */}
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      {route.isRecommended && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-white bg-accent px-2 py-0.5 rounded-full">
                          <ShieldCheck className="w-3 h-3" />
                          <span>Recommended</span>
                        </span>
                      )}
                      <StatusChip status={route.status} />
                      {hasBus && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-cyan-800 bg-cyan-50 border border-cyan-200 px-2 py-0.5 rounded-full">
                          <Bus className="w-3 h-3 text-cyan-600" />
                          <span>Bus Service</span>
                        </span>
                      )}
                    </div>
                    <DataSourceBadge source={route.dataSource} />
                  </div>

                  {/* Plain English Recommendation Reason */}
                  {route.recommendationReason && (
                    <p className="text-xs text-slate-700 font-medium mb-3 bg-slate-50 p-2.5 rounded border border-slate-100 leading-relaxed">
                      {route.recommendationReason}
                    </p>
                  )}

                  {/* Core Timing Numbers: Leave Time -> Arrival Time */}
                  <div className="flex items-baseline justify-between py-1">
                    <div>
                      <div className="text-xs font-semibold text-text-secondary uppercase tracking-wider">Leave by</div>
                      <div className="text-2xl font-extrabold text-accent">{route.departureTime}</div>
                    </div>

                    <div className="text-center px-2">
                      <div className="text-xs font-bold text-text-primary">{route.totalDurationMinutes} min</div>
                      <div className="text-[11px] text-text-secondary">door-to-door</div>
                    </div>

                    <div className="text-right">
                      <div className="text-xs font-semibold text-text-secondary uppercase tracking-wider">Arrive at destination</div>
                      <div className={`text-2xl font-extrabold ${isDisrupted ? 'text-red-600' : 'text-text-primary'}`}>
                        {route.arrivalTime}
                      </div>
                    </div>
                  </div>

                  {/* Deadline Difference & Metrics */}
                  <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-text-secondary flex-wrap gap-2">
                    <div className="flex items-center gap-2">
                      <span className={`font-semibold ${delta <= 0 ? 'text-[#15803D]' : 'text-[#DC2626]'}`}>
                        {delta <= 0 ? `${Math.abs(delta)} min safety buffer` : `${delta} min late`}
                      </span>
                      <span>•</span>
                      <span className="flex items-center gap-1">
                        <Footprints className="w-3.5 h-3.5" />
                        <span>{route.walkingMinutes} min walk</span>
                      </span>
                      <span>•</span>
                      <span>{route.transferCount === 0 ? 'Direct trip' : `${route.transferCount} transfer`}</span>
                    </div>

                    {/* Transit Line Badges (Subway Bullets & Bus Badges) */}
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {route.legs
                        .filter(l => l.lineId)
                        .map((l, i) => (
                          l.type === 'BUS' ? (
                            <BusBadge key={i} line={l.lineId!} size="sm" />
                          ) : (
                            <SubwayBullet key={i} line={l.lineId!} size="sm" />
                          )
                        ))}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Right Column: Detailed Itinerary Breakdown */}
          <div className="lg:col-span-5">
            <div className="bg-surface rounded-card border border-slate-200/90 shadow-card p-5 sm:p-6 sticky top-20">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-base font-bold text-text-primary">Door-to-Door Itinerary</h2>
                <span className="text-xs font-semibold text-accent">{selectedRoute.totalDurationMinutes} mins total</span>
              </div>

              {/* Step-by-Step Leg Breakdown */}
              <div className="space-y-4 relative before:absolute before:left-3.5 before:top-4 before:bottom-4 before:w-0.5 before:bg-slate-200">
                {selectedRoute.legs.map((leg, index) => {
                  const isSubway = leg.type === 'SUBWAY';
                  const isBus = leg.type === 'BUS';
                  const isTransfer = leg.type === 'TRANSFER';
                  const isWalk = leg.type === 'WALK';

                  return (
                    <div key={index} className="relative flex items-start gap-3 pl-1">
                      {/* Icon / Bullet Node */}
                      <div className="relative z-10 shrink-0">
                        {isSubway && leg.lineId ? (
                          <SubwayBullet line={leg.lineId} size="sm" />
                        ) : isBus && leg.lineId ? (
                          <div className="w-6 h-6 rounded bg-cyan-600 text-white flex items-center justify-center text-xs font-bold shadow-sm">
                            <Bus className="w-3.5 h-3.5" />
                          </div>
                        ) : isTransfer ? (
                          <div className="w-5 h-5 rounded-full bg-slate-200 text-slate-600 flex items-center justify-center text-[10px] font-bold">
                            ⇄
                          </div>
                        ) : (
                          <div className="w-5 h-5 rounded-full bg-slate-100 border border-slate-300 text-slate-500 flex items-center justify-center">
                            <Footprints className="w-3 h-3" />
                          </div>
                        )}
                      </div>

                      {/* Leg Details */}
                      <div className="flex-1 min-w-0 pt-0.5">
                        <div className="flex items-baseline justify-between text-xs">
                          <span className="font-bold text-text-primary flex items-center gap-1.5">
                            {isSubway && <span>{leg.lineId} Subway Train</span>}
                            {isBus && <span>{leg.lineId} Bus</span>}
                            {isTransfer && <span>Transit Transfer Walk</span>}
                            {isWalk && <span>Walk</span>}
                          </span>
                          <span className="text-text-secondary font-medium">
                            {leg.durationMinutes} min {leg.distanceMeters ? `(${leg.distanceMeters}m)` : ''}
                          </span>
                        </div>

                        <div className="text-xs text-text-secondary mt-0.5">
                          {leg.fromStationName}
                          {leg.fromStationName !== leg.toStationName && (
                            <> → {leg.toStationName}</>
                          )}
                        </div>

                        {leg.departureTime && leg.arrivalTime && (
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {leg.departureTime} – {leg.arrivalTime}
                          </div>
                        )}

                        {leg.disrupted && (
                          <div className="mt-1.5 p-2 rounded bg-red-50 text-red-700 text-[11px] border border-red-200 font-medium">
                            Disruption: {leg.disruptionReason}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Save As Commute Action */}
              {onSaveAsCommute && (
                <div className="mt-6 pt-4 border-t border-slate-100">
                  <button
                    onClick={() => onSaveAsCommute(selectedRoute)}
                    className="w-full py-2.5 px-4 bg-slate-100 hover:bg-slate-200 active:bg-slate-300 text-text-primary text-xs font-semibold rounded-subtle smooth-transition"
                  >
                    Save This Route as a Commute
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
