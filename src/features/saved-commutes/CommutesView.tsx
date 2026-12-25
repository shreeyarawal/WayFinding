import React, { useState, useEffect } from 'react';
import { SavedCommute, DayOfWeek, ScheduleRule, SavedPlace, PlaceSearchResult } from '@shared/types.js';
import { LocationAutocomplete } from '../../components/LocationAutocomplete.js';
import { StatusChip } from '../../components/StatusChip.js';
import { SubwayBullet } from '../../components/SubwayBullet.js';
import { BusBadge } from '../../components/BusBadge.js';
import { 
  Plus, 
  Trash2, 
  Edit3, 
  Play, 
  Pause, 
  Bell, 
  Calendar, 
  Clock, 
  X, 
  Check, 
  ArrowRight,
  Home,
  Briefcase,
  Bus,
  Train,
  Footprints,
  AlertCircle,
  CheckCircle2,
  Loader2
} from 'lucide-react';

interface CommutesViewProps {
  commutes: SavedCommute[];
  savedPlaces?: SavedPlace[];
  onSaveCommute: (commute: Partial<SavedCommute>) => Promise<void>;
  onDeleteCommute: (id: string) => Promise<void>;
  onToggleCommute: (id: string) => Promise<void>;
}

const DAY_SHORT_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function formatScheduleSummary(schedule: ScheduleRule): string {
  if (!schedule?.isRecurring) {
    return `One-time on ${schedule?.oneTimeDate || 'selected date'}`;
  }
  const sorted = Array.from(new Set(schedule.daysOfWeek || [])).sort((a, b) => a - b);
  if (sorted.length === 5 && sorted.every((d, i) => d === i + 1)) return 'Mon–Fri';
  if (sorted.length === 2 && sorted[0] === 0 && sorted[1] === 6) return 'Sat–Sun';
  if (sorted.length === 7) return 'Daily';
  if (sorted.length === 0) return 'No days selected';
  return sorted.map((d) => DAY_SHORT_NAMES[d] ?? '').filter(Boolean).join(', ');
}

function approxMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export const CommutesView: React.FC<CommutesViewProps> = ({
  commutes,
  savedPlaces = [],
  onSaveCommute,
  onDeleteCommute,
  onToggleCommute,
}) => {
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [editingCommute, setEditingCommute] = useState<SavedCommute | null>(null);

  // Form State
  const [label, setLabel] = useState('Home to Work');
  const [originName, setOriginName] = useState('Home');
  const [originPlaceId, setOriginPlaceId] = useState<string | undefined>();
  const [originAddress, setOriginAddress] = useState<string | undefined>();
  const [originStationId, setOriginStationId] = useState<string | undefined>();
  const [originCoords, setOriginCoords] = useState<{ latitude: number; longitude: number } | undefined>();
  const [destName, setDestName] = useState('Work');
  const [destPlaceId, setDestPlaceId] = useState<string | undefined>();
  const [destAddress, setDestAddress] = useState<string | undefined>();
  const [destStationId, setDestStationId] = useState<string | undefined>();
  const [destCoords, setDestCoords] = useState<{ latitude: number; longitude: number } | undefined>();
  const [isRecurring, setIsRecurring] = useState(true);
  const [daysOfWeek, setDaysOfWeek] = useState<DayOfWeek[]>([1, 2, 3, 4, 5]);
  const [oneTimeDate, setOneTimeDate] = useState(new Date().toISOString().split('T')[0]);
  const [targetArrivalTime, setTargetArrivalTime] = useState('09:00');
  const [bufferMinutes, setBufferMinutes] = useState(15);
  const [notificationsEnabled, setNotificationsEnabled] = useState(true);
  const [preferredModes, setPreferredModes] = useState<('subway' | 'bus' | 'walk')[]>(['subway', 'bus', 'walk']);
  const [isSaving, setIsSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!successNotice) return;
    const timer = setTimeout(() => setSuccessNotice(null), 5000);
    return () => clearTimeout(timer);
  }, [successNotice]);

  const daysLabels: Array<{ day: DayOfWeek; label: string }> = [
    { day: 1, label: 'M' },
    { day: 2, label: 'T' },
    { day: 3, label: 'W' },
    { day: 4, label: 'T' },
    { day: 5, label: 'F' },
    { day: 6, label: 'S' },
    { day: 0, label: 'S' },
  ];

  const handleOpenNew = () => {
    const defaultHome = savedPlaces.find(p => p.type === 'home' || p.name.toLowerCase() === 'home');
    const defaultWork =
      savedPlaces.find(p => p.type === 'work' || p.name.toLowerCase() === 'work') ||
      savedPlaces.find(p => p.id !== defaultHome?.id);

    setEditingCommute(null);
    setFormError(null);
    setLabel(defaultHome && defaultWork ? `${defaultHome.name} to ${defaultWork.name}` : 'My Commute');
    setOriginName(defaultHome?.name || '');
    setOriginPlaceId(defaultHome?.id);
    setOriginAddress(defaultHome?.address);
    setOriginStationId(defaultHome?.stationId);
    setOriginCoords(
      defaultHome ? { latitude: defaultHome.latitude, longitude: defaultHome.longitude } : undefined
    );
    setDestName(defaultWork?.name || '');
    setDestPlaceId(defaultWork?.id);
    setDestAddress(defaultWork?.address);
    setDestStationId(defaultWork?.stationId);
    setDestCoords(
      defaultWork ? { latitude: defaultWork.latitude, longitude: defaultWork.longitude } : undefined
    );
    setIsRecurring(true);
    setDaysOfWeek([1, 2, 3, 4, 5]);
    setOneTimeDate(new Date().toISOString().split('T')[0]);
    setTargetArrivalTime('09:00');
    setBufferMinutes(15);
    setNotificationsEnabled(true);
    setPreferredModes(['subway', 'bus', 'walk']);
    setIsEditorOpen(true);
  };

  const handleOpenEdit = (c: SavedCommute) => {
    setEditingCommute(c);
    setFormError(null);
    setLabel(c.label);
    setOriginName(c.origin.name);
    setOriginPlaceId(c.origin.id);
    setOriginAddress(c.origin.address);
    setOriginStationId(c.origin.stationId);
    setOriginCoords({ latitude: c.origin.latitude, longitude: c.origin.longitude });
    setDestName(c.destination.name);
    setDestPlaceId(c.destination.id);
    setDestAddress(c.destination.address);
    setDestStationId(c.destination.stationId);
    setDestCoords({ latitude: c.destination.latitude, longitude: c.destination.longitude });
    setIsRecurring(c.schedule.isRecurring);
    setDaysOfWeek(c.schedule.daysOfWeek || [1, 2, 3, 4, 5]);
    setOneTimeDate(c.schedule.oneTimeDate || new Date().toISOString().split('T')[0]);
    setTargetArrivalTime(c.schedule.targetArrivalTime);
    setBufferMinutes(c.schedule.safetyBufferMinutes);
    setNotificationsEnabled(c.notificationsEnabled);
    setPreferredModes(c.preferredModes || ['subway', 'bus', 'walk']);
    setIsEditorOpen(true);
  };

  const toggleDay = (day: DayOfWeek) => {
    setFormError(null);
    if (daysOfWeek.includes(day)) {
      if (daysOfWeek.length > 1) {
        setDaysOfWeek(daysOfWeek.filter(d => d !== day));
      }
    } else {
      setDaysOfWeek([...daysOfWeek, day]);
    }
  };

  const toggleMode = (mode: 'subway' | 'bus' | 'walk') => {
    setFormError(null);
    if (preferredModes.includes(mode)) {
      if (preferredModes.length > 1) {
        setPreferredModes(preferredModes.filter(m => m !== mode));
      }
    } else {
      setPreferredModes([...preferredModes, mode]);
    }
  };

  const resolveEndpointPlace = (
    name: string,
    placeId: string | undefined,
    address: string | undefined,
    stationId: string | undefined,
    coords: { latitude: number; longitude: number } | undefined,
    fallbackPrefix: 'origin' | 'dest'
  ): SavedPlace | null => {
    const trimmed = name.trim();
    if (!trimmed) return null;

    // 1. Match saved place by explicit selected ID
    if (placeId) {
      const byId = savedPlaces.find((p) => p.id === placeId);
      if (byId && Number.isFinite(byId.latitude) && Number.isFinite(byId.longitude)) {
        return { ...byId };
      }
    }

    // 2. Match saved place by display name or address without unnecessary re-geocoding
    const lower = trimmed.toLowerCase();
    const byName = savedPlaces.find(
      (p) =>
        p.name.trim().toLowerCase() === lower ||
        (p.address && p.address.trim().toLowerCase() === lower)
    );
    if (byName && Number.isFinite(byName.latitude) && Number.isFinite(byName.longitude)) {
      return { ...byName };
    }

    // 3. Use verified coordinates from autocomplete / editing state
    if (coords && Number.isFinite(coords.latitude) && Number.isFinite(coords.longitude)) {
      return {
        id: placeId || `${fallbackPrefix}_${Date.now()}`,
        name: trimmed,
        address,
        stationId,
        latitude: coords.latitude,
        longitude: coords.longitude,
      };
    }

    return null;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;

    setFormError(null);
    const trimmedLabel = label.trim();
    if (!trimmedLabel) {
      setFormError('Please enter a name for this commute (e.g., Home to College).');
      return;
    }

    const resolvedOrigin = resolveEndpointPlace(
      originName,
      originPlaceId,
      originAddress,
      originStationId,
      originCoords,
      'origin'
    );
    if (!resolvedOrigin) {
      setFormError('Please select a valid Origin from saved places or search suggestions.');
      return;
    }

    const resolvedDest = resolveEndpointPlace(
      destName,
      destPlaceId,
      destAddress,
      destStationId,
      destCoords,
      'dest'
    );
    if (!resolvedDest) {
      setFormError('Please select a valid Destination from saved places or search suggestions.');
      return;
    }

    if (
      approxMeters(
        resolvedOrigin.latitude,
        resolvedOrigin.longitude,
        resolvedDest.latitude,
        resolvedDest.longitude
      ) < 50
    ) {
      setFormError('Origin and destination cannot be the same location. Please choose a different destination.');
      return;
    }

    if (preferredModes.length === 0) {
      setFormError('Select at least one allowed transportation mode.');
      return;
    }

    if (isRecurring && daysOfWeek.length === 0) {
      setFormError('Select at least one recurring day of the week.');
      return;
    }

    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(targetArrivalTime)) {
      setFormError('Please choose a valid arrival deadline time.');
      return;
    }

    setIsSaving(true);
    try {
      const schedule: ScheduleRule = {
        isRecurring,
        daysOfWeek: isRecurring ? daysOfWeek : [],
        oneTimeDate: !isRecurring ? oneTimeDate : undefined,
        targetArrivalTime,
        safetyBufferMinutes: bufferMinutes,
      };

      const payload: Partial<SavedCommute> & {
        originPlaceId?: string;
        destinationPlaceId?: string;
      } = {
        id: editingCommute ? editingCommute.id : undefined,
        label: trimmedLabel,
        originPlaceId: resolvedOrigin.id,
        destinationPlaceId: resolvedDest.id,
        origin: resolvedOrigin,
        destination: resolvedDest,
        schedule,
        preferredModes,
        notificationsEnabled,
        isActive: editingCommute ? editingCommute.isActive : true,
      };

      await onSaveCommute(payload);
      setIsEditorOpen(false);
      setSuccessNotice(
        editingCommute
          ? `Updated "${trimmedLabel}" commute.`
          : `Saved "${trimmedLabel}" commute.`
      );
    } catch (err: any) {
      console.error('[CommutesView] Save commute failed:', err);
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Could not save commute. Please verify your route details and try again.';
      setFormError(message);
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleSafe = async (c: SavedCommute) => {
    setActionError(null);
    try {
      await onToggleCommute(c.id);
      setSuccessNotice(
        c.isActive ? `Paused monitoring for "${c.label}".` : `Resumed monitoring for "${c.label}".`
      );
    } catch (err: any) {
      setActionError(err?.message || 'Failed to update commute monitoring status.');
    }
  };

  const handleDeleteSafe = async (c: SavedCommute) => {
    setActionError(null);
    try {
      await onDeleteCommute(c.id);
      setSuccessNotice(`Deleted "${c.label}".`);
    } catch (err: any) {
      setActionError(err?.message || 'Failed to delete commute.');
    }
  };

  return (
    <div className="space-y-6 pb-20 md:pb-8">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <span className="text-xs font-semibold uppercase tracking-wider text-text-secondary">Smart Monitoring</span>
          <h1 className="text-xl font-bold text-text-primary tracking-tight">Saved Commutes</h1>
        </div>
        <button
          onClick={handleOpenNew}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-accent hover:bg-accent-hover text-white text-xs font-semibold rounded-subtle smooth-transition shadow-sm"
        >
          <Plus className="w-4 h-4" />
          <span>New Commute</span>
        </button>
      </div>

      {/* Subtle Success Notification */}
      {successNotice && (
        <div
          role="status"
          className="px-4 py-2.5 rounded-card bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-900 flex items-center justify-between gap-2 animate-in fade-in"
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{successNotice}</span>
          </span>
          <button
            type="button"
            onClick={() => setSuccessNotice(null)}
            className="text-emerald-700 hover:text-emerald-900 font-semibold"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Action Error Banner */}
      {actionError && (
        <div
          role="alert"
          className="px-4 py-2.5 rounded-card bg-red-50 border border-red-200 text-xs font-medium text-red-900 flex items-center justify-between gap-2"
        >
          <span className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
            <span>{actionError}</span>
          </span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="text-red-700 hover:text-red-900 font-semibold"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Commutes List */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {commutes.map((c) => {
          const evalData = c.lastEvaluation;
          const isDisrupted = evalData?.status === 'DISRUPTED';
          const isHome = c.origin.name.toLowerCase().includes('home');
          const isWork = c.destination.name.toLowerCase().includes('work');

          return (
            <div
              key={c.id}
              className={`bg-surface rounded-card border p-5 shadow-card smooth-transition flex flex-col justify-between ${
                c.isActive ? 'border-slate-200/90' : 'border-slate-200/50 opacity-75'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-2 mb-2">
                  <div className="min-w-0">
                    <span className="text-xs font-bold text-accent uppercase tracking-wider">{c.label}</span>
                    <h3 className="text-base font-bold text-text-primary truncate mt-0.5 flex items-center gap-1.5">
                      {isHome && <Home className="w-3.5 h-3.5 text-accent shrink-0" />}
                      <span>{c.origin.name.split('/')[0]}</span>
                      <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      {isWork && <Briefcase className="w-3.5 h-3.5 text-amber-600 shrink-0" />}
                      <span>{c.destination.name.split('/')[0]}</span>
                    </h3>
                    {c.origin.address && (
                      <p className="text-[11px] text-text-secondary truncate mt-0.5">
                        {c.origin.address}
                      </p>
                    )}
                  </div>
                  <StatusChip status={evalData?.status || 'NO_DATA'} />
                </div>

                {/* Recurrence, Modes, and Timing Badges */}
                <div className="flex items-center gap-2 text-xs text-text-secondary mt-2 flex-wrap">
                  <span className="inline-flex items-center gap-1 bg-slate-100 px-2 py-0.5 rounded font-medium">
                    <Calendar className="w-3 h-3" />
                    <span>{formatScheduleSummary(c.schedule)}</span>
                  </span>

                  <span className="inline-flex items-center gap-1 bg-slate-100 px-2 py-0.5 rounded font-medium">
                    <Clock className="w-3 h-3" />
                    <span>Arrive by {c.schedule.targetArrivalTime}</span>
                  </span>

                  <span className="text-[11px] text-slate-500">
                    {c.schedule.safetyBufferMinutes}m buffer
                  </span>
                </div>

                {/* Modes enabled icons */}
                <div className="flex items-center gap-2 mt-2 text-[11px] text-slate-500 font-medium flex-wrap">
                  <span>Modes:</span>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {c.preferredModes?.includes('subway') && (
                      <span className="inline-flex items-center gap-1 text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded">
                        <Train className="w-3 h-3" /> Subway
                      </span>
                    )}
                    {c.preferredModes?.includes('bus') && (
                      <span className="inline-flex items-center gap-1 text-cyan-700 bg-cyan-50 px-1.5 py-0.5 rounded">
                        <Bus className="w-3 h-3" /> Bus
                      </span>
                    )}
                    {c.preferredModes?.includes('walk') && (
                      <span className="inline-flex items-center gap-1 text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">
                        <Footprints className="w-3 h-3" /> Walk
                      </span>
                    )}
                  </div>
                </div>

                {/* Leave by & ETA Display */}
                {evalData && (
                  <div className="my-4 p-3 rounded-lg bg-slate-50 border border-slate-100 grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <div className="text-[11px] font-semibold text-text-secondary uppercase">Recommended Leave</div>
                      <div className="text-lg font-extrabold text-accent">{evalData.recommendedLeaveTime}</div>
                    </div>
                    <div>
                      <div className="text-[11px] font-semibold text-text-secondary uppercase">Expected Arrival</div>
                      <div className={`text-lg font-extrabold ${isDisrupted ? 'text-red-600' : 'text-text-primary'}`}>
                        {evalData.estimatedArrivalTime}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Bottom Actions */}
              <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
                <button
                  type="button"
                  onClick={() => handleToggleSafe(c)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded font-semibold smooth-transition ${
                    c.isActive
                      ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {c.isActive ? <Play className="w-3.5 h-3.5 fill-current" /> : <Pause className="w-3.5 h-3.5" />}
                  <span>{c.isActive ? 'Active Monitoring' : 'Paused'}</span>
                </button>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => handleOpenEdit(c)}
                    className="p-1.5 text-slate-500 hover:text-text-primary hover:bg-slate-100 rounded smooth-transition"
                    aria-label={`Edit ${c.label}`}
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteSafe(c)}
                    className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded smooth-transition"
                    aria-label={`Delete ${c.label}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Commute Editor Modal */}
      {isEditorOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm animate-in fade-in">
          <div className="relative w-full max-w-lg bg-surface rounded-card border border-slate-200 shadow-lifted overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/50">
              <h2 className="text-base font-bold text-text-primary">
                {editingCommute ? 'Edit Commute' : 'Save New Commute'}
              </h2>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => setIsEditorOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-full hover:bg-slate-100 disabled:opacity-40"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
              {/* Inline Validation & API Error Banner */}
              {formError && (
                <div
                  role="alert"
                  className="p-3 rounded-subtle bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{formError}</span>
                </div>
              )}

              {/* Label */}
              <div>
                <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1.5">
                  Commute Name
                </label>
                <input
                  type="text"
                  value={label}
                  onChange={(e) => {
                    setLabel(e.target.value);
                    setFormError(null);
                  }}
                  placeholder="e.g. Home to Work, Campus, Airport"
                  required
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-subtle text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-accent"
                />
              </div>

              {/* Origin & Destination */}
              <LocationAutocomplete
                label="Origin (Home, Address, Landmark, or Stop)"
                value={originName}
                savedPlaces={savedPlaces}
                onChange={(name, id, coords) => {
                  setFormError(null);
                  setOriginName(name);
                  setOriginStationId(id);
                  setOriginCoords(coords);
                  if (!coords) {
                    setOriginPlaceId(undefined);
                    setOriginAddress(undefined);
                  }
                }}
                onSelectPlace={(place: PlaceSearchResult) => {
                  setFormError(null);
                  setOriginName(place.name);
                  setOriginPlaceId(place.id);
                  setOriginAddress(place.address);
                  setOriginStationId(place.stationId);
                  setOriginCoords({ latitude: place.latitude, longitude: place.longitude });
                }}
                required
              />

              <LocationAutocomplete
                label="Destination (Work, Address, Landmark, or Stop)"
                value={destName}
                savedPlaces={savedPlaces}
                focusCoordinates={originCoords}
                onChange={(name, id, coords) => {
                  setFormError(null);
                  setDestName(name);
                  setDestStationId(id);
                  setDestCoords(coords);
                  if (!coords) {
                    setDestPlaceId(undefined);
                    setDestAddress(undefined);
                  }
                }}
                onSelectPlace={(place: PlaceSearchResult) => {
                  setFormError(null);
                  setDestName(place.name);
                  setDestPlaceId(place.id);
                  setDestAddress(place.address);
                  setDestStationId(place.stationId);
                  setDestCoords({ latitude: place.latitude, longitude: place.longitude });
                }}
                required
              />

              {/* Transportation Modes Allowed */}
              <div>
                <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1.5">
                  Allowed Transportation Modes
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => toggleMode('subway')}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-subtle text-xs font-semibold border smooth-transition ${
                      preferredModes.includes('subway')
                        ? 'bg-blue-50 border-blue-200 text-blue-800'
                        : 'bg-white border-slate-200 text-slate-500'
                    }`}
                  >
                    <Train className="w-3.5 h-3.5 text-blue-600" />
                    <span>Subway</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleMode('bus')}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-subtle text-xs font-semibold border smooth-transition ${
                      preferredModes.includes('bus')
                        ? 'bg-cyan-50 border-cyan-200 text-cyan-800'
                        : 'bg-white border-slate-200 text-slate-500'
                    }`}
                  >
                    <Bus className="w-3.5 h-3.5 text-cyan-600" />
                    <span>Bus</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleMode('walk')}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-subtle text-xs font-semibold border smooth-transition ${
                      preferredModes.includes('walk')
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-white border-slate-200 text-slate-500'
                    }`}
                  >
                    <Footprints className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Walk</span>
                  </button>
                </div>
              </div>

              {/* One-time vs Recurring Toggle */}
              <div>
                <div className="flex rounded-subtle bg-slate-100 p-0.5 border border-slate-200 mb-3">
                  <button
                    type="button"
                    onClick={() => setIsRecurring(true)}
                    className={`flex-1 py-1.5 text-xs font-semibold rounded ${isRecurring ? 'bg-white text-text-primary shadow-sm' : 'text-text-secondary'}`}
                  >
                    Recurring Weekly
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsRecurring(false)}
                    className={`flex-1 py-1.5 text-xs font-semibold rounded ${!isRecurring ? 'bg-white text-text-primary shadow-sm' : 'text-text-secondary'}`}
                  >
                    One-Time Event / Flight
                  </button>
                </div>

                {isRecurring ? (
                  <div>
                    <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1.5">
                      Active Days
                    </label>
                    <div className="flex items-center justify-between gap-1">
                      {daysLabels.map((d) => {
                        const active = daysOfWeek.includes(d.day);
                        return (
                          <button
                            key={d.day}
                            type="button"
                            onClick={() => toggleDay(d.day)}
                            className={`w-9 h-9 rounded-full text-xs font-bold smooth-transition ${
                              active
                                ? 'bg-accent text-white shadow-sm'
                                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                            }`}
                          >
                            {d.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1.5">
                      Event Date
                    </label>
                    <input
                      type="date"
                      value={oneTimeDate}
                      onChange={(e) => setOneTimeDate(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-slate-200 rounded-subtle text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-accent"
                    />
                  </div>
                )}
              </div>

              {/* Target Arrival Time & Buffer */}
              <div className="grid grid-cols-2 gap-3 pt-2">
                <div>
                  <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1.5">
                    Required Arrival Time
                  </label>
                  <input
                    type="time"
                    value={targetArrivalTime}
                    onChange={(e) => setTargetArrivalTime(e.target.value)}
                    required
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-subtle text-sm font-semibold text-text-primary focus:outline-none focus:ring-2 focus:ring-accent"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1.5">
                    Safety Buffer
                  </label>
                  <select
                    value={bufferMinutes}
                    onChange={(e) => setBufferMinutes(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-subtle text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-accent"
                  >
                    <option value={5}>5 minutes</option>
                    <option value={10}>10 minutes</option>
                    <option value={15}>15 minutes (Standard NYC)</option>
                    <option value={20}>20 minutes</option>
                  </select>
                </div>
              </div>

              {/* Notifications Toggle */}
              <div className="pt-2">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={notificationsEnabled}
                    onChange={(e) => setNotificationsEnabled(e.target.checked)}
                    className="w-4 h-4 text-accent rounded border-slate-300 focus:ring-accent"
                  />
                  <span className="text-xs font-medium text-text-primary">
                    Notify me when transit delays or disruptions threaten my arrival deadline
                  </span>
                </label>
              </div>

              {/* Submit Buttons */}
              <div className="pt-4 flex items-center justify-end gap-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => setIsEditorOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-text-primary disabled:opacity-40"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving || !originName.trim() || !destName.trim()}
                  className="px-5 py-2 bg-accent hover:bg-accent-hover active:bg-blue-800 disabled:opacity-50 text-white text-xs font-semibold rounded-subtle smooth-transition shadow-sm flex items-center gap-1.5"
                >
                  {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  <span>
                    {isSaving
                      ? (editingCommute ? 'Updating...' : 'Saving...')
                      : (editingCommute ? 'Update Commute' : 'Save Commute')}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
