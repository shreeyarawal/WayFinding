import React, { useState } from 'react';
import { PlaceSearchResult, SavedPlace } from '@shared/types.js';
import { getPlaceCategoryMeta, normalizePlaceType, PLACE_CATEGORIES, PlaceCategory } from '@shared/placeCategories.js';
import { LocationAutocomplete } from '../../components/LocationAutocomplete.js';
import { PlaceCategoryIcon } from '../../components/PlaceCategoryIcon.js';
import { 
  Sliders, 
  Shield, 
  Bell, 
  FlaskConical, 
  CheckCircle2, 
  AlertTriangle, 
  RefreshCw, 
  Home,
  Briefcase,
  MapPin,
  Plus,
  Trash2,
  Edit2,
  Check,
  X,
  CloudSnow
} from 'lucide-react';

interface SettingsViewProps {
  settings: any;
  savedPlaces?: SavedPlace[];
  onUpdateSettings: (updates: any) => Promise<void>;
  onSavePlace?: (place: Partial<SavedPlace>) => Promise<void>;
  onDeletePlace?: (id: string) => Promise<void>;
  onTriggerDisruptionTest: () => Promise<void>;
  onTriggerWeatherSimulation?: () => Promise<void>;
  onResolveDisruptions: () => Promise<void>;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  savedPlaces = [],
  onUpdateSettings,
  onSavePlace,
  onDeletePlace,
  onTriggerDisruptionTest,
  onTriggerWeatherSimulation,
  onResolveDisruptions,
}) => {
  const [isSimulating, setIsSimulating] = useState(false);
  const [simMessage, setSimMessage] = useState<string | null>(null);

  // Edit / Add Place Modal state
  const [editingPlace, setEditingPlace] = useState<SavedPlace | null>(null);
  const [isPlaceModalOpen, setIsPlaceModalOpen] = useState(false);
  const [placeName, setPlaceName] = useState('');
  const [placeAddress, setPlaceAddress] = useState('');
  const [placeType, setPlaceType] = useState<PlaceCategory>('other');
  const [hasChosenPlaceType, setHasChosenPlaceType] = useState(false);
  const [resolvedCoords, setResolvedCoords] = useState<{ latitude: number; longitude: number } | undefined>();
  const [resolvedStationId, setResolvedStationId] = useState<string | undefined>();
  const [resolvedNeighborhood, setResolvedNeighborhood] = useState<string | undefined>();
  const [resolvedBorough, setResolvedBorough] = useState<string | undefined>();
  const [placeError, setPlaceError] = useState<string | null>(null);
  const [isSavingPlace, setIsSavingPlace] = useState(false);

  const handleOpenEditPlace = (place: SavedPlace) => {
    setEditingPlace(place);
    setPlaceName(place.name);
    setPlaceAddress(place.address || place.name);
    setPlaceType(normalizePlaceType(place.type, place.name));
    setHasChosenPlaceType(true);
    setResolvedCoords({ latitude: place.latitude, longitude: place.longitude });
    setResolvedStationId(place.stationId);
    setResolvedNeighborhood(place.neighborhood);
    setResolvedBorough(place.borough);
    setPlaceError(null);
    setIsPlaceModalOpen(true);
  };

  const handleOpenNewPlace = () => {
    setEditingPlace(null);
    setPlaceName('');
    setPlaceAddress('');
    setPlaceType('other');
    setHasChosenPlaceType(false);
    setResolvedCoords(undefined);
    setResolvedStationId(undefined);
    setResolvedNeighborhood(undefined);
    setResolvedBorough(undefined);
    setPlaceError(null);
    setIsPlaceModalOpen(true);
  };

  const handleSelectAutocompletePlace = (selected: PlaceSearchResult) => {
    const cleanAddress = selected.address ? selected.address.split(' · ~')[0].trim() : selected.name;
    // Construct full readable address combining venue name if distinct from street address
    const fullDisplayAddress =
      cleanAddress.toLowerCase().includes(selected.name.toLowerCase())
        ? cleanAddress
        : `${selected.name}, ${cleanAddress}`;

    setPlaceAddress(fullDisplayAddress);
    setResolvedCoords({ latitude: selected.latitude, longitude: selected.longitude });
    setResolvedStationId(selected.stationId);
    setResolvedNeighborhood(selected.neighborhood || selected.borough);
    setResolvedBorough(selected.borough);
    setPlaceError(null);

    // Preserve user-defined Place Name (e.g. "College", "Gym", "Mom's House") if already typed;
    // only pre-fill if currently blank.
    if (!placeName.trim()) {
      setPlaceName(selected.name);
    }

    // Suggest category when adding a new place if user hasn't picked one yet
    if (!hasChosenPlaceType && selected.suggestedPlaceType) {
      setPlaceType(selected.suggestedPlaceType);
    }
  };

  const handleSavePlaceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSavePlace) return;

    const trimmedName = placeName.trim();
    const trimmedAddress = placeAddress.trim();

    if (!trimmedName) {
      setPlaceError('Please enter a place name (e.g. College, Gym, Office, Mom\'s House).');
      return;
    }

    if (!trimmedAddress || !resolvedCoords) {
      setPlaceError('Please select a verified location from the search suggestions before saving.');
      return;
    }

    setIsSavingPlace(true);
    setPlaceError(null);
    try {
      await onSavePlace({
        id: editingPlace?.id,
        name: trimmedName,
        address: trimmedAddress,
        neighborhood: resolvedNeighborhood,
        borough: resolvedBorough,
        stationId: resolvedStationId,
        latitude: resolvedCoords.latitude,
        longitude: resolvedCoords.longitude,
        type: placeType,
      });
      setIsPlaceModalOpen(false);
    } catch (err: any) {
      setPlaceError(err.message || 'Could not save this place.');
    } finally {
      setIsSavingPlace(false);
    }
  };

  const handleToggleDemoMode = async (enabled: boolean) => {
    await onUpdateSettings({ demoMode: enabled });
  };

  const handleSimulateDisruption = async () => {
    setIsSimulating(true);
    setSimMessage(null);
    try {
      await onTriggerDisruptionTest();
      setSimMessage('Simulated delay triggered on the 1 Train! Saved commutes re-evaluated with alternative recommendations.');
    } catch (err: any) {
      setSimMessage(`Error: ${err.message}`);
    } finally {
      setIsSimulating(false);
    }
  };

  const handleResolve = async () => {
    setIsSimulating(true);
    try {
      await onResolveDisruptions();
      setSimMessage('All synthetic disruptions and demo weather alerts cleared.');
    } catch (err: any) {
      setSimMessage(`Error: ${err.message}`);
    } finally {
      setIsSimulating(false);
    }
  };

  const handleSimulateWeather = async () => {
    if (!onTriggerWeatherSimulation) return;
    setIsSimulating(true);
    setSimMessage(null);
    try {
      await onTriggerWeatherSimulation();
      setSimMessage('Demo-only Snow Advisory triggered! Return to Home to view the simulated weather alert above Next Commute.');
    } catch (err: any) {
      setSimMessage(`Error: ${err.message}`);
    } finally {
      setIsSimulating(false);
    }
  };

  return (
    <div className="space-y-6 pb-20 md:pb-8">
      <div>
        <span className="text-xs font-semibold uppercase tracking-wider text-text-secondary">App Configuration</span>
        <h1 className="text-xl font-bold text-text-primary tracking-tight">Settings & Saved Places</h1>
      </div>

      {/* SAVED PLACES (Home, Work, Custom Locations) */}
      <section className="bg-surface rounded-card border border-slate-200/90 shadow-card p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="p-1.5 rounded-lg bg-blue-50 text-accent">
              <MapPin className="w-5 h-5" />
            </span>
            <div>
              <h2 className="text-base font-bold text-text-primary">Saved Places</h2>
              <p className="text-xs text-text-secondary">
                Save your home, workplaces, colleges, gyms, and frequent destinations for Trip Planner shortcuts and commute alarms
              </p>
            </div>
          </div>

          <button
            onClick={handleOpenNewPlace}
            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-accent hover:bg-accent-hover text-white rounded-subtle smooth-transition shadow-sm"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Place</span>
          </button>
        </div>

        <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
          {savedPlaces.map((place) => {
            const catMeta = getPlaceCategoryMeta(place.type, place.name);
            const isProtectedDefault = place.id === 'place_home_default' || place.id === 'place_work_default';

            return (
              <div key={place.id} className="p-4 flex items-center justify-between gap-3 bg-white hover:bg-slate-50/50">
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <div className={`p-2 rounded-full shrink-0 ${catMeta.iconBgClass}`}>
                    <PlaceCategoryIcon type={place.type} placeName={place.name} className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold text-text-primary truncate">{place.name}</span>
                      <span className={`text-[10px] font-bold px-1.5 py-0.2 rounded uppercase tracking-wider ${catMeta.badgeClass}`}>
                        {catMeta.label}
                      </span>
                    </div>
                    <p className="text-xs text-text-secondary truncate mt-0.5">
                      {place.address || 'Address not configured'}
                    </p>
                    {(place.neighborhood || place.borough) && (
                      <p className="text-[11px] text-slate-400 truncate">
                        {place.neighborhood && place.borough && place.neighborhood !== place.borough
                          ? `${place.neighborhood}, ${place.borough}`
                          : place.neighborhood || place.borough}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={() => handleOpenEditPlace(place)}
                    className="p-1.5 text-slate-500 hover:text-text-primary hover:bg-slate-100 rounded smooth-transition"
                    title="Edit place"
                    aria-label={`Edit ${place.name}`}
                  >
                    <Edit2 className="w-4 h-4" />
                  </button>
                  {onDeletePlace && !isProtectedDefault && (
                    <button
                      onClick={() => onDeletePlace(place.id)}
                      className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded smooth-transition"
                      title="Delete place"
                      aria-label={`Delete ${place.name}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* DEMO MODE & TESTING CONTROLS */}
      <section className="bg-surface rounded-card border border-accent/30 shadow-card p-5 sm:p-6 bg-gradient-to-br from-white to-blue-50/30">
        <div className="flex items-start justify-between gap-3 mb-3">
          <div className="flex items-center gap-2">
            <span className="p-1.5 rounded-lg bg-accent/10 text-accent">
              <FlaskConical className="w-5 h-5" />
            </span>
            <div>
              <h2 className="text-base font-bold text-text-primary">Demo Mode & Disruption Testing</h2>
              <p className="text-xs text-text-secondary">
                Test smart commute alarm re-evaluations and alternative comparisons
              </p>
            </div>
          </div>

          <label className="relative inline-flex items-center cursor-pointer">
            <input
              type="checkbox"
              checked={settings?.demoMode ?? true}
              onChange={(e) => handleToggleDemoMode(e.target.checked)}
              className="sr-only peer"
            />
            <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-accent"></div>
          </label>
        </div>

        <p className="text-xs text-slate-600 leading-relaxed mb-4">
          Demo Mode uses realistic NYC subway incident scenarios to evaluate commute monitoring and alternative routing without waiting for real-world transit breakdowns.
        </p>

        {/* Synthetic Disruption & Weather Simulation Actions (Demo-Only) */}
        <div className="p-4 rounded-lg bg-white border border-slate-200/90 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="text-xs font-bold text-text-primary">Demo-Only Simulations (Synthetic):</div>
            <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-200">
              Never Shown as Real Data
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleSimulateDisruption}
              disabled={isSimulating || !(settings?.demoMode ?? true)}
              className="px-3.5 py-2 bg-red-600 hover:bg-red-700 active:bg-red-800 disabled:opacity-50 text-white text-xs font-semibold rounded-subtle smooth-transition shadow-sm flex items-center gap-1.5"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>Simulate 1 Train Delay (+18m)</span>
            </button>

            {onTriggerWeatherSimulation && (
              <button
                type="button"
                onClick={handleSimulateWeather}
                disabled={isSimulating || !(settings?.demoMode ?? true)}
                className="px-3.5 py-2 bg-amber-600 hover:bg-amber-700 active:bg-amber-800 disabled:opacity-50 text-white text-xs font-semibold rounded-subtle smooth-transition shadow-sm flex items-center gap-1.5"
              >
                <CloudSnow className="w-3.5 h-3.5" />
                <span>Simulate Snow Advisory</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleResolve}
              disabled={isSimulating}
              className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-subtle smooth-transition flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Restore Good Service &amp; Clear Demo Alerts</span>
            </button>
          </div>

          {!(settings?.demoMode ?? true) && (
            <p className="text-[11px] text-slate-500">
              Demo Mode is currently disabled. Turn Demo Mode ON above to run synthetic transit or snow simulations.
            </p>
          )}

          {simMessage && (
            <div className="text-xs font-medium text-slate-800 bg-slate-50 p-2.5 rounded border border-slate-200">
              {simMessage}
            </div>
          )}
        </div>
      </section>

      {/* USER PREFERENCES */}
      <section className="bg-surface rounded-card border border-slate-200/90 shadow-card p-5 sm:p-6 space-y-4">
        <h2 className="text-base font-bold text-text-primary">Commuter Preferences</h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1.5">
              Default Safety Buffer
            </label>
            <select
              value={settings?.bufferMinutesDefault ?? 15}
              onChange={(e) => onUpdateSettings({ bufferMinutesDefault: Number(e.target.value) })}
              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-subtle text-xs font-medium text-text-primary focus:outline-none focus:ring-2 focus:ring-accent"
            >
              <option value={5}>5 minutes</option>
              <option value={10}>10 minutes</option>
              <option value={15}>15 minutes (Standard NYC)</option>
              <option value={20}>20 minutes (High Reliability)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1.5">
              Distance Units
            </label>
            <select
              value={settings?.units ?? 'miles'}
              onChange={(e) => onUpdateSettings({ units: e.target.value })}
              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-subtle text-xs font-medium text-text-primary focus:outline-none focus:ring-2 focus:ring-accent"
            >
              <option value="miles">Miles / Feet</option>
              <option value="km">Kilometers / Meters</option>
            </select>
          </div>
        </div>

        {/* Accessibility Toggles */}
        <div className="pt-2 border-t border-slate-100 space-y-3">
          <label className="flex items-center justify-between cursor-pointer">
            <div>
              <div className="text-xs font-semibold text-text-primary">High Contrast State Badges</div>
              <div className="text-[11px] text-text-secondary">Reinforces color chips with explicit text labels</div>
            </div>
            <input
              type="checkbox"
              checked={settings?.highContrast ?? false}
              onChange={(e) => onUpdateSettings({ highContrast: e.target.checked })}
              className="w-4 h-4 text-accent rounded border-slate-300 focus:ring-accent"
            />
          </label>

          <label className="flex items-center justify-between cursor-pointer">
            <div>
              <div className="text-xs font-semibold text-text-primary">Reduced Motion</div>
              <div className="text-[11px] text-text-secondary">Eliminates micro-animations and transitions</div>
            </div>
            <input
              type="checkbox"
              checked={settings?.reducedMotion ?? false}
              onChange={(e) => onUpdateSettings({ reducedMotion: e.target.checked })}
              className="w-4 h-4 text-accent rounded border-slate-300 focus:ring-accent"
            />
          </label>

          {/* Quiet Hours for noncritical alerts */}
          <div className="pt-2 border-t border-slate-100 space-y-2">
            <label className="flex items-center justify-between cursor-pointer">
              <div>
                <div className="text-xs font-semibold text-text-primary">Quiet Hours (Noncritical Alerts)</div>
                <div className="text-[11px] text-text-secondary">
                  Suppresses routine leave-by or advisory alerts overnight; critical route disruptions still notify
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings?.quietHoursEnabled ?? false}
                onChange={(e) => onUpdateSettings({ quietHoursEnabled: e.target.checked })}
                className="w-4 h-4 text-accent rounded border-slate-300 focus:ring-accent"
              />
            </label>

            {settings?.quietHoursEnabled && (
              <div className="flex items-center gap-3 text-xs pt-1">
                <label className="flex items-center gap-1.5 text-text-secondary">
                  <span>From</span>
                  <input
                    type="time"
                    value={settings?.quietHoursStart ?? '22:00'}
                    onChange={(e) => onUpdateSettings({ quietHoursStart: e.target.value })}
                    className="px-2 py-1 border border-slate-200 rounded bg-white text-text-primary font-medium"
                  />
                </label>
                <label className="flex items-center gap-1.5 text-text-secondary">
                  <span>Until</span>
                  <input
                    type="time"
                    value={settings?.quietHoursEnd ?? '06:30'}
                    onChange={(e) => onUpdateSettings({ quietHoursEnd: e.target.value })}
                    className="px-2 py-1 border border-slate-200 rounded bg-white text-text-primary font-medium"
                  />
                </label>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* PRIVACY & TRUTHFULNESS GUARANTEE */}
      <section className="bg-surface rounded-card border border-slate-200/90 shadow-card p-5 sm:p-6 space-y-3">
        <div className="flex items-center gap-2">
          <Shield className="w-4 h-4 text-emerald-600" />
          <h2 className="text-base font-bold text-text-primary">Truthfulness & Privacy Guarantees</h2>
        </div>

        <ul className="text-xs text-slate-600 space-y-2 list-disc list-inside leading-relaxed">
          <li>
            <span className="font-semibold text-text-primary">No simulated live data:</span> We never display synthetic or guessed positions as official real-time arrivals.
          </li>
          <li>
            <span className="font-semibold text-text-primary">Door-to-door precision:</span> Walking durations reflect real walking speeds (80 m/min) from your front door to the boarding station or bus stop.
          </li>
          <li>
            <span className="font-semibold text-text-primary">All NYC Transit:</span> Subways, Select Bus Service (SBS), local buses, and transfers calculated seamlessly.
          </li>
          <li>
            <span className="font-semibold text-text-primary">Zero location tracking:</span> Saved Home and Work addresses are access-controlled and never sold, shared, or uploaded to third parties.
          </li>
        </ul>
      </section>

      {/* Place Edit / Add Modal */}
      {isPlaceModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm animate-in fade-in">
          <div className="relative w-full max-w-md bg-surface rounded-card border border-slate-200 shadow-lifted">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/50 rounded-t-card">
              <h2 className="text-base font-bold text-text-primary">
                {editingPlace ? `Edit ${editingPlace.name}` : 'Add Saved Place'}
              </h2>
              <button
                type="button"
                onClick={() => setIsPlaceModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-full hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSavePlaceSubmit} className="p-5 space-y-4">
              <div>
                <label htmlFor="saved-place-name" className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1.5">
                  Place Name
                </label>
                <input
                  id="saved-place-name"
                  type="text"
                  value={placeName}
                  onChange={(e) => setPlaceName(e.target.value)}
                  placeholder="e.g. College, Gym, Office, Mom's House"
                  required
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-subtle text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-accent"
                />
              </div>

              <div>
                <LocationAutocomplete
                  id="saved-place-address"
                  label="Street Address, College, or Landmark"
                  placeholder="Search e.g. LaGuardia, 350 5th Ave, Times Sq..."
                  value={placeAddress}
                  showQuickShortcuts={true}
                  includeSavedPlaces={false}
                  onChange={(text, stId, coords) => {
                    setPlaceAddress(text);
                    if (coords) {
                      setResolvedCoords(coords);
                      setResolvedStationId(stId);
                      setPlaceError(null);
                    } else {
                      // Invalidate previous coordinates if user edits raw text without selecting suggestion
                      setResolvedCoords(undefined);
                      setResolvedStationId(undefined);
                    }
                  }}
                  onSelectPlace={handleSelectAutocompletePlace}
                  required
                />

                {resolvedCoords ? (
                  <div className="mt-1.5 px-2.5 py-1.5 rounded bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-800 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span className="truncate">
                      Verified location ({resolvedNeighborhood || resolvedBorough || 'NYC'}) · {resolvedCoords.latitude.toFixed(4)}, {resolvedCoords.longitude.toFixed(4)}
                    </span>
                  </div>
                ) : (
                  <p className="text-[11px] text-text-secondary mt-1">
                    Type at least 2 characters (e.g. 40-40 79, LaGuardia, Times Sq) and pick a verified location.
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="saved-place-type" className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1.5">
                  Place Type
                </label>
                <select
                  id="saved-place-type"
                  value={placeType}
                  onChange={(e) => {
                    setPlaceType(e.target.value as PlaceCategory);
                    setHasChosenPlaceType(true);
                  }}
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-subtle text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-accent"
                >
                  {PLACE_CATEGORIES.map(cat => (
                    <option key={cat.value} value={cat.value}>
                      {cat.label}
                    </option>
                  ))}
                </select>
              </div>

              {placeError && (
                <div className="p-2.5 rounded-subtle bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                  {placeError}
                </div>
              )}

              <div className="pt-4 flex items-center justify-end gap-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsPlaceModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-text-primary"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingPlace || !placeName.trim() || !resolvedCoords}
                  className="px-5 py-2 bg-accent hover:bg-accent-hover active:bg-blue-800 disabled:opacity-50 text-white text-xs font-semibold rounded-subtle smooth-transition shadow-sm flex items-center gap-1.5"
                >
                  <Check className="w-4 h-4" />
                  <span>{isSavingPlace ? 'Saving...' : 'Save Place'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
