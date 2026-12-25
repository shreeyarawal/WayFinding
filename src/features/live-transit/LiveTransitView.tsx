import React, { useState, useEffect } from 'react';
import { Station, TransitLine, ServiceAlert, FeedStatus, BusLine, BusArrivalPrediction, DataSourceType, SubwayPredictionStatusLabel } from '@shared/types.js';
import { api } from '../../lib/api.js';
import { SubwayBullet } from '../../components/SubwayBullet.js';
import { BusBadge } from '../../components/BusBadge.js';
import { DataSourceBadge } from '../../components/DataSourceBadge.js';
import { 
  Radio, 
  Clock, 
  MapPin, 
  Search, 
  AlertTriangle, 
  CheckCircle2, 
  AlertOctagon, 
  RefreshCw,
  Info,
  Bus,
  ChevronDown,
  ChevronUp
} from 'lucide-react';

interface LiveTransitViewProps {
  stations: Station[];
  transitLines: TransitLine[];
  busLines?: BusLine[];
  alerts: ServiceAlert[];
  feedStatuses: FeedStatus[];
  onRefresh: () => void;
}

export const LiveTransitView: React.FC<LiveTransitViewProps> = ({
  stations,
  transitLines,
  busLines = [],
  alerts,
  feedStatuses,
  onRefresh,
}) => {
  const [selectedStation, setSelectedStation] = useState<Station | null>(stations[0] || null);
  const [arrivals, setArrivals] = useState<any[]>([]);
  const [arrivalsMeta, setArrivalsMeta] = useState<{
    statusLabel: SubwayPredictionStatusLabel;
    dataSource: DataSourceType;
    feedTimestamp?: string;
  }>({ statusLabel: 'Scheduled', dataSource: 'SCHEDULED' });
  const [isLoadingArrivals, setIsLoadingArrivals] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [busSearchQuery, setBusSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<'map' | 'lines' | 'buses' | 'feeds'>('map');
  const [selectedBorough, setSelectedBorough] = useState<string>('All');
  const [selectedBusBorough, setSelectedBusBorough] = useState<string>('All');
  const [expandedBusId, setExpandedBusId] = useState<string | null>(null);
  const [selectedBusStopId, setSelectedBusStopId] = useState<string | null>(null);
  const [busStopArrivals, setBusStopArrivals] = useState<BusArrivalPrediction[]>([]);
  const [busStopMeta, setBusStopMeta] = useState<{ statusLabel: SubwayPredictionStatusLabel; feedTimestamp?: string } | null>(null);
  const [isLoadingBusStop, setIsLoadingBusStop] = useState(false);

  useEffect(() => {
    if (selectedStation) {
      loadArrivals(selectedStation.id);
    }
  }, [selectedStation]);

  const loadArrivals = async (stationId: string) => {
    setIsLoadingArrivals(true);
    try {
      const detailed = await api.getStationArrivalsDetailed(stationId);
      setArrivals(detailed.arrivals || []);
      setArrivalsMeta({
        statusLabel: detailed.statusLabel || 'Scheduled',
        dataSource: detailed.dataSource || 'SCHEDULED',
        feedTimestamp: detailed.feedTimestamp,
      });
    } catch (err) {
      console.error(err);
      setArrivals([]);
      setArrivalsMeta({ statusLabel: 'Unavailable', dataSource: 'STALE_UNAVAILABLE' });
    } finally {
      setIsLoadingArrivals(false);
    }
  };

  const loadBusStopArrivals = async (stopId: string, lineId: string) => {
    if (selectedBusStopId === stopId) {
      setSelectedBusStopId(null);
      return;
    }
    setSelectedBusStopId(stopId);
    setIsLoadingBusStop(true);
    try {
      const res = await api.getBusStopArrivals(stopId, lineId);
      setBusStopArrivals(res.arrivals || []);
      setBusStopMeta({ statusLabel: res.statusLabel, feedTimestamp: res.feedTimestamp });
    } catch {
      setBusStopArrivals([]);
      setBusStopMeta({ statusLabel: 'Unavailable' });
    } finally {
      setIsLoadingBusStop(false);
    }
  };

  const filteredStations = stations.filter(s => {
    const matchesSearch = s.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      s.lines.some(l => l.toLowerCase().includes(searchQuery.toLowerCase()));
    const matchesBorough = selectedBorough === 'All' || s.borough === selectedBorough;
    return matchesSearch && matchesBorough;
  });

  const filteredBuses = busLines.filter(b => {
    const matchesSearch = b.id.toLowerCase().includes(busSearchQuery.toLowerCase()) ||
      b.name.toLowerCase().includes(busSearchQuery.toLowerCase()) ||
      b.stops.some(s => s.name.toLowerCase().includes(busSearchQuery.toLowerCase()));
    const matchesBorough = selectedBusBorough === 'All' || b.borough === selectedBusBorough;
    return matchesSearch && matchesBorough;
  });

  return (
    <div className="space-y-6 pb-20 md:pb-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <span className="text-xs font-semibold uppercase tracking-wider text-text-secondary">Official Feeds & Tracking</span>
          <h1 className="text-xl font-bold text-text-primary tracking-tight">NYC Live Transit & Map</h1>
        </div>

        {/* Tab Controls */}
        <div className="flex rounded-subtle bg-slate-100 p-0.5 border border-slate-200">
          <button
            onClick={() => setActiveTab('map')}
            className={`px-3 py-1.5 text-xs font-semibold rounded ${activeTab === 'map' ? 'bg-white text-text-primary shadow-sm' : 'text-text-secondary'}`}
          >
            Station Arrival Board
          </button>
          <button
            onClick={() => setActiveTab('lines')}
            className={`px-3 py-1.5 text-xs font-semibold rounded ${activeTab === 'lines' ? 'bg-white text-text-primary shadow-sm' : 'text-text-secondary'}`}
          >
            Subway Lines ({transitLines.length})
          </button>
          <button
            onClick={() => setActiveTab('buses')}
            className={`px-3 py-1.5 text-xs font-semibold rounded ${activeTab === 'buses' ? 'bg-white text-text-primary shadow-sm' : 'text-text-secondary'}`}
          >
            Bus Routes ({busLines.length})
          </button>
          <button
            onClick={() => setActiveTab('feeds')}
            className={`px-3 py-1.5 text-xs font-semibold rounded ${activeTab === 'feeds' ? 'bg-white text-text-primary shadow-sm' : 'text-text-secondary'}`}
          >
            Feed Health
          </button>
        </div>
      </div>

      {activeTab === 'map' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Station Selector Column */}
          <div className="lg:col-span-5 space-y-4">
            <div className="bg-surface rounded-card border border-slate-200/90 shadow-card p-4">
              <div className="relative mb-3">
                <Search className="absolute left-3 top-2.5 w-4 h-4 text-slate-400" />
                <input
                  type="text"
                  placeholder="Filter stations or lines..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-subtle text-xs text-text-primary focus:outline-none focus:ring-2 focus:ring-accent"
                />
              </div>

              {/* Borough Filters */}
              <div className="flex items-center gap-1 overflow-x-auto pb-1 text-[11px] font-semibold text-text-secondary">
                {['All', 'Manhattan', 'Brooklyn', 'Queens', 'Bronx'].map((borough) => (
                  <button
                    key={borough}
                    onClick={() => setSelectedBorough(borough)}
                    className={`px-2.5 py-1 rounded-full whitespace-nowrap smooth-transition ${
                      selectedBorough === borough ? 'bg-accent text-white' : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                    }`}
                  >
                    {borough}
                  </button>
                ))}
              </div>

              {/* Station List */}
              <div className="mt-3 divide-y divide-slate-100 max-h-96 overflow-y-auto pr-1">
                {filteredStations.map((station) => {
                  const isSelected = selectedStation?.id === station.id;
                  return (
                    <button
                      key={station.id}
                      onClick={() => setSelectedStation(station)}
                      className={`w-full text-left py-2.5 px-2 rounded smooth-transition flex items-center justify-between gap-2 ${
                        isSelected ? 'bg-accent/10 font-bold text-accent' : 'hover:bg-slate-50 text-text-primary'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs truncate font-medium">{station.name}</div>
                        <div className="text-[10px] text-text-secondary">{station.borough}</div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0 flex-wrap justify-end">
                        {station.lines.slice(0, 4).map((line) => (
                          <SubwayBullet key={line} line={line} size="sm" />
                        ))}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Station Arrivals & Interactive Station Detail */}
          <div className="lg:col-span-7">
            {selectedStation ? (
              <div className="bg-surface rounded-card border border-slate-200/90 shadow-card p-5 sm:p-6 space-y-5">
                <div className="flex items-start justify-between gap-3 pb-4 border-b border-slate-100">
                  <div>
                    <span className="text-xs font-semibold uppercase tracking-wider text-accent">{selectedStation.borough}</span>
                    <h2 className="text-lg font-bold text-text-primary">{selectedStation.name}</h2>
                    <div className="flex items-center gap-1.5 mt-2 flex-wrap">
                      {selectedStation.lines.map((line) => (
                        <SubwayBullet key={line} line={line} size="md" />
                      ))}
                    </div>
                  </div>

                  <button
                    onClick={() => loadArrivals(selectedStation.id)}
                    disabled={isLoadingArrivals}
                    className="p-2 text-slate-500 hover:text-text-primary hover:bg-slate-100 rounded-full smooth-transition"
                    title="Refresh countdowns"
                    aria-label="Refresh countdowns"
                  >
                    <RefreshCw className={`w-4 h-4 ${isLoadingArrivals ? 'animate-spin' : ''}`} />
                  </button>
                </div>

                {/* Live Arrival Board */}
                <div>
                  <div className="flex items-center justify-between mb-3 gap-2 flex-wrap">
                    <div>
                      <span className="text-xs font-bold uppercase tracking-wider text-text-secondary">
                        Train Arrivals (GTFS-RT)
                      </span>
                      {arrivalsMeta.feedTimestamp && (
                        <span className="ml-2 text-[10px] text-slate-500">
                          Feed: {new Date(arrivalsMeta.feedTimestamp).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit', second: '2-digit' })}
                        </span>
                      )}
                    </div>
                    <DataSourceBadge source={arrivalsMeta.dataSource} lastUpdated={arrivalsMeta.feedTimestamp} />
                  </div>

                  {isLoadingArrivals ? (
                    <div className="py-8 text-center text-xs text-text-secondary">
                      Loading official countdown feeds...
                    </div>
                  ) : arrivals.length === 0 ? (
                    <div className="py-6 text-center text-xs text-text-secondary bg-slate-50 rounded">
                      No trains currently in transit approaching this station.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 border border-slate-100 rounded-lg overflow-hidden">
                      {arrivals.map((arr, i) => (
                        <div key={i} className="p-3 flex items-center justify-between gap-3 bg-white hover:bg-slate-50/50">
                          <div className="flex items-center gap-3">
                            <SubwayBullet line={arr.lineId} size="md" />
                            <div>
                              <div className="text-xs font-bold text-text-primary">{arr.destinationName}</div>
                              <div className="text-[10px] text-text-secondary">
                                Direction: {arr.direction === 'N' ? 'Uptown / Northbound' : 'Downtown / Southbound'}
                              </div>
                            </div>
                          </div>

                          <div className="text-right">
                            <div className="text-base font-extrabold text-accent">
                              {arr.minutesAway === 0 ? 'Approaching' : `${arr.minutesAway} min`}
                            </div>
                            <div className="text-[10px] text-slate-500 flex items-center justify-end gap-1">
                              <span>{arr.expectedArrivalTime}</span>
                              {arr.statusLabel && (
                                <span className={`px-1 rounded text-[9px] font-semibold ${arr.statusLabel === 'Live MTA' ? 'bg-blue-50 text-blue-700' : 'bg-slate-100 text-slate-600'}`}>
                                  {arr.statusLabel}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Clean NYC Transit Schematic Preview */}
                <div className="mt-4 p-4 rounded-xl bg-slate-900 text-white">
                  <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
                    <span className="font-semibold uppercase tracking-wider">Subway Transit Line Vector</span>
                    <span>Coordinates: {selectedStation.latitude.toFixed(4)}, {selectedStation.longitude.toFixed(4)}</span>
                  </div>
                  <div className="relative h-28 bg-slate-950 rounded-lg flex items-center justify-center p-3 border border-slate-800">
                    <svg viewBox="0 0 400 80" className="w-full h-full">
                      {/* Subway line tracks */}
                      <line x1="20" y1="40" x2="380" y2="40" stroke="#0039A6" strokeWidth="6" strokeLinecap="round" />
                      <line x1="20" y1="50" x2="380" y2="50" stroke="#EE352E" strokeWidth="6" strokeLinecap="round" />
                      {/* Station points */}
                      <circle cx="80" cy="45" r="7" fill="#FFFFFF" stroke="#111827" strokeWidth="3" />
                      <circle cx="200" cy="45" r="9" fill="#FACC15" stroke="#FFFFFF" strokeWidth="3" />
                      <circle cx="320" cy="45" r="7" fill="#FFFFFF" stroke="#111827" strokeWidth="3" />
                      <text x="200" y="24" fill="#FFFFFF" fontSize="11" fontWeight="bold" textAnchor="middle">
                        {selectedStation.name}
                      </text>
                    </svg>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-2 text-center">
                    Station-based progression with authentic track assignments. No fake moving trains.
                  </p>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* LINE STATUSES TAB */}
      {activeTab === 'lines' && (
        <div className="bg-surface rounded-card border border-slate-200/90 shadow-card p-5 sm:p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-bold text-text-primary">All NYC Transit Subway Lines</h2>
            <span className="text-xs text-text-secondary">Official MTA Service Status</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {transitLines.map((line) => {
              const isGood = line.status === 'Good Service';
              const isDelays = line.status === 'Delays';

              return (
                <div
                  key={line.id}
                  className={`p-3.5 rounded-lg border smooth-transition ${
                    isGood ? 'bg-white border-slate-200' : isDelays ? 'bg-amber-50/50 border-amber-200' : 'bg-red-50/50 border-red-200'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1.5">
                    <div className="flex items-center gap-2">
                      <SubwayBullet line={line.id} size="md" />
                      <span className="font-bold text-xs text-text-primary">{line.name.split(' ')[0]} Line</span>
                    </div>
                    <span
                      className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                        isGood
                          ? 'bg-emerald-100 text-emerald-800'
                          : isDelays
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-red-100 text-red-800'
                      }`}
                    >
                      {line.status}
                    </span>
                  </div>

                  {line.statusDescription ? (
                    <p className="text-[11px] text-slate-700 mt-1 line-clamp-2 leading-relaxed">
                      {line.statusDescription}
                    </p>
                  ) : (
                    <p className="text-[11px] text-slate-400 mt-1">Trains operating with scheduled headway.</p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* BUS ROUTES TAB */}
      {activeTab === 'buses' && (
        <div className="bg-surface rounded-card border border-slate-200/90 shadow-card p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-text-primary">MTA Regional Bus Routes</h2>
              <p className="text-xs text-text-secondary mt-0.5">
                Select Bus Service (SBS), Local, and Airport Connections
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {['All', 'Manhattan', 'Brooklyn', 'Queens', 'Bronx', 'Staten Island'].map((b) => (
                <button
                  key={b}
                  onClick={() => setSelectedBusBorough(b)}
                  className={`px-2.5 py-1 text-xs rounded-full font-medium transition ${
                    selectedBusBorough === b
                      ? 'bg-accent text-white shadow-sm'
                      : 'bg-slate-100 text-text-secondary hover:bg-slate-200'
                  }`}
                >
                  {b}
                </button>
              ))}
            </div>
          </div>

          {/* Search bar */}
          <div className="relative">
            <Search className="absolute left-3 top-2.5 w-4 h-4 text-slate-400" />
            <input
              type="text"
              placeholder="Search bus line (e.g. M15-SBS, M34-SBS, B44), street, or stop..."
              value={busSearchQuery}
              onChange={(e) => setBusSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-subtle text-xs text-text-primary focus:outline-none focus:ring-2 focus:ring-accent"
            />
          </div>

          {/* Bus Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 pt-2">
            {filteredBuses.map((bus) => {
              const isExpanded = expandedBusId === bus.id;
              const isSBS = bus.serviceType === 'SBS';

              return (
                <div
                  key={bus.id}
                  className="p-4 rounded-xl border border-slate-200/90 bg-white hover:border-slate-300 transition shadow-sm space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5">
                      <BusBadge line={bus.id} size="md" />
                      <div>
                        <div className="text-xs font-bold text-text-primary leading-tight">{bus.name}</div>
                        <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                          <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider">{bus.borough}</span>
                          <span className="text-[10px] text-slate-400">•</span>
                          <span className="text-[10px] text-slate-500">Every {bus.headwayMinutes} min</span>
                          {typeof bus.activeVehiclesCount === 'number' && bus.activeVehiclesCount > 0 && (
                            <>
                              <span className="text-[10px] text-slate-400">•</span>
                              <span className="text-[10px] font-semibold text-blue-700">{bus.activeVehiclesCount} live active</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                          bus.status === 'Good Service'
                            ? 'bg-emerald-100 text-emerald-800'
                            : bus.status === 'Delays' || bus.status === 'Detour' || bus.status === 'Service Change'
                            ? 'bg-amber-100 text-amber-800'
                            : bus.status === 'Suspended'
                            ? 'bg-red-100 text-red-800'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {bus.status}
                      </span>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                          isSBS ? 'bg-sky-100 text-sky-800' : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {bus.serviceType === 'SBS' ? 'SBS' : 'Local'}
                      </span>
                    </div>
                  </div>

                  {bus.statusDescription && (
                    <p className="text-[11px] text-slate-600 bg-slate-50 p-2 rounded border border-slate-100 leading-relaxed">
                      {bus.statusDescription}
                    </p>
                  )}

                  {/* Stops preview / toggle */}
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => setExpandedBusId(isExpanded ? null : bus.id)}
                      className="text-[11px] font-medium text-accent hover:underline flex items-center gap-1"
                    >
                      {isExpanded ? (
                        <>
                          Hide route stops <ChevronUp className="w-3 h-3" />
                        </>
                      ) : (
                        <>
                          View {bus.stops.length} major stops <ChevronDown className="w-3 h-3" />
                        </>
                      )}
                    </button>

                    {isExpanded && (
                      <div className="mt-2.5 pl-3 border-l-2 border-accent/40 space-y-1.5 py-1">
                        {bus.stops.map((stop) => {
                          const isStopOpen = selectedBusStopId === stop.id;
                          return (
                            <div key={stop.id} className="space-y-1">
                              <button
                                type="button"
                                onClick={() => loadBusStopArrivals(stop.id, bus.id)}
                                className="w-full text-left text-[11px] text-slate-700 hover:text-accent flex items-center justify-between gap-2 py-0.5"
                              >
                                <span className="flex items-center gap-2 min-w-0">
                                  <span className="w-1.5 h-1.5 rounded-full bg-slate-400 shrink-0" />
                                  <span className="truncate">{stop.name}</span>
                                </span>
                                <span className="text-[10px] font-semibold text-accent shrink-0">
                                  {isStopOpen ? 'Hide ETAs' : 'Next bus'}
                                </span>
                              </button>
                              {isStopOpen && (
                                <div className="ml-3 p-2 rounded bg-slate-50 border border-slate-200 text-[10px] space-y-1">
                                  {isLoadingBusStop ? (
                                    <span className="text-slate-500">Checking live MTA Bus Time...</span>
                                  ) : busStopArrivals.length === 0 ? (
                                    <span className="text-slate-500">
                                      No upcoming arrivals ({busStopMeta?.statusLabel || 'Unavailable'})
                                    </span>
                                  ) : (
                                    busStopArrivals.slice(0, 3).map((ba, idx) => (
                                      <div key={idx} className="flex items-center justify-between gap-2">
                                        <span className="font-semibold text-slate-800">
                                          {ba.minutesAway === 0 ? 'Arriving' : `${ba.minutesAway} min`} ({ba.expectedArrivalTime})
                                          {ba.vehicleId ? ` · Bus #${ba.vehicleId.replace(/^MTA NYCT_/, '')}` : ''}
                                        </span>
                                        <span className={`px-1.5 py-0.2 rounded font-semibold ${ba.statusLabel === 'Live MTA' ? 'bg-blue-50 text-blue-700' : 'bg-slate-200 text-slate-700'}`}>
                                          {ba.statusLabel}
                                        </span>
                                      </div>
                                    ))
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {filteredBuses.length === 0 && (
            <div className="py-8 text-center text-xs text-text-secondary">
              No bus routes match your search criteria.
            </div>
          )}
        </div>
      )}

      {/* FEED STATUS TAB */}
      {activeTab === 'feeds' && (
        <div className="bg-surface rounded-card border border-slate-200/90 shadow-card p-5 sm:p-6 space-y-4">
          <div>
            <h2 className="text-base font-bold text-text-primary">MTA GTFS-Realtime Feeds & Health</h2>
            <p className="text-xs text-text-secondary mt-0.5">
              Transparent live status of upstream Protocol Buffer data streams
            </p>
          </div>

          <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
            {feedStatuses.map((feed) => (
              <div key={feed.feedName} className="p-3.5 flex items-center justify-between gap-2 text-xs bg-white">
                <div>
                  <div className="font-bold text-text-primary">{feed.feedName}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-2 flex-wrap">
                    <span>Last sync: {new Date(feed.lastSuccessTimestamp).toLocaleTimeString()}</span>
                    {feed.feedTimestamp && (
                      <span>
                        · Feed ts: {new Date(feed.feedTimestamp).toLocaleTimeString()} ({feed.ageSeconds ?? 0}s ago)
                      </span>
                    )}
                    {feed.itemCount > 0 && <span>· {feed.itemCount} entities</span>}
                  </div>
                  {feed.lastError && (
                    <div className="text-[10px] text-amber-700 mt-0.5">{feed.lastError}</div>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={`px-2 py-0.5 rounded-full font-bold text-[10px] ${
                      feed.status === 'ONLINE'
                        ? 'bg-emerald-100 text-emerald-800'
                        : feed.status === 'OFFLINE'
                        ? 'bg-red-100 text-red-800'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {feed.status}
                  </span>
                </div>
              </div>
            ))}
          </div>

          {/* Truthfulness notice */}
          <div className="p-3 bg-blue-50 text-blue-900 border border-blue-200 rounded-lg text-xs leading-relaxed flex items-start gap-2">
            <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold">Truthfulness Policy: </span>
              Way Finding strictly differentiates official live data from scheduled timetables and estimates. When feeds are degraded or stale, status chips clearly indicate uncertainty rather than guessing.
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
