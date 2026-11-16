import React, { useState } from 'react';
import { SavedPlace } from '@shared/types.js';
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
  X
} from 'lucide-react';

interface SettingsViewProps {
  settings: any;
  savedPlaces?: SavedPlace[];
  onUpdateSettings: (updates: any) => Promise<void>;
  onSavePlace?: (place: Partial<SavedPlace>) => Promise<void>;
  onDeletePlace?: (id: string) => Promise<void>;
  onTriggerDisruptionTest: () => Promise<void>;
  onResolveDisruptions: () => Promise<void>;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  savedPlaces = [],
  onUpdateSettings,
  onSavePlace,
  onDeletePlace,
  onTriggerDisruptionTest,
  onResolveDisruptions,
}) => {
  const [isSimulating, setIsSimulating] = useState(false);
  const [simMessage, setSimMessage] = useState<string | null>(null);

  // Edit / Add Place Modal state
  const [editingPlace, setEditingPlace] = useState<SavedPlace | null>(null);
  const [isPlaceModalOpen, setIsPlaceModalOpen] = useState(false);
  const [placeName, setPlaceName] = useState('Home');
  const [placeAddress, setPlaceAddress] = useState('');
  const [placeType, setPlaceType] = useState<'home' | 'work' | 'custom'>('home');
  const [isSavingPlace, setIsSavingPlace] = useState(false);

  const handleOpenEditPlace = (place: SavedPlace) => {
    setEditingPlace(place);
    setPlaceName(place.name);
    setPlaceAddress(place.address || '');
    setPlaceType((place.type as any) || 'custom');
    setIsPlaceModalOpen(true);
  };

  const handleOpenNewPlace = () => {
    setEditingPlace(null);
    setPlaceName('Gym');
    setPlaceAddress('');
    setPlaceType('custom');
    setIsPlaceModalOpen(true);
  };

  const handleSavePlaceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!placeName || !placeAddress || !onSavePlace) return;

    setIsSavingPlace(true);
    try {
      await onSavePlace({
        id: editingPlace?.id,
        name: placeName,
        address: placeAddress,
        type: placeType,
      });
      setIsPlaceModalOpen(false);
    } catch (err: any) {
      alert(`Error saving place: ${err.message}`);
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
      setSimMessage('All synthetic disruptions resolved. Service restored.');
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
              <h2 className="text-base font-bold text-text-primary">Saved Places (Home & Work)</h2>
              <p className="text-xs text-text-secondary">
                Keep your home and work addresses for instant 1-click door-to-door transit planning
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
            const isHome = place.type === 'home' || place.name.toLowerCase() === 'home';
            const isWork = place.type === 'work' || place.name.toLowerCase() === 'work';

            return (
              <div key={place.id} className="p-4 flex items-center justify-between gap-3 bg-white hover:bg-slate-50/50">
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <div className={`p-2 rounded-full shrink-0 ${isHome ? 'bg-blue-100 text-accent' : isWork ? 'bg-amber-100 text-amber-600' : 'bg-slate-100 text-slate-600'}`}>
                    {isHome ? <Home className="w-4 h-4" /> : isWork ? <Briefcase className="w-4 h-4" /> : <MapPin className="w-4 h-4" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-text-primary truncate">{place.name}</span>
                      <span className={`text-[10px] font-bold px-1.5 py-0.2 rounded uppercase tracking-wider ${isHome ? 'bg-blue-100 text-accent' : isWork ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-700'}`}>
                        {place.type || 'Custom'}
                      </span>
                    </div>
                    <p className="text-xs text-text-secondary truncate mt-0.5">
                      {place.address || 'Address not configured'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={() => handleOpenEditPlace(place)}
                    className="p-1.5 text-slate-500 hover:text-text-primary hover:bg-slate-100 rounded smooth-transition"
                    title="Edit place address"
                    aria-label={`Edit ${place.name}`}
                  >
                    <Edit2 className="w-4 h-4" />
                  </button>
                  {onDeletePlace && !isHome && !isWork && (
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

        {/* Synthetic Disruption Actions */}
        <div className="p-4 rounded-lg bg-white border border-slate-200/90 space-y-3">
          <div className="text-xs font-bold text-text-primary">Simulate Service Changes:</div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={handleSimulateDisruption}
              disabled={isSimulating}
              className="px-3.5 py-2 bg-red-600 hover:bg-red-700 active:bg-red-800 disabled:opacity-50 text-white text-xs font-semibold rounded-subtle smooth-transition shadow-sm flex items-center gap-1.5"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>Simulate 1 Train Delay (+18m)</span>
            </button>

            <button
              onClick={handleResolve}
              disabled={isSimulating}
              className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-subtle smooth-transition"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Restore Good Service</span>
            </button>
          </div>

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
          <div className="relative w-full max-w-md bg-surface rounded-card border border-slate-200 shadow-lifted overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/50">
              <h2 className="text-base font-bold text-text-primary">
                {editingPlace ? `Edit ${editingPlace.name}` : 'Add Saved Place'}
              </h2>
              <button
                onClick={() => setIsPlaceModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-full hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSavePlaceSubmit} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1.5">
                  Place Name
                </label>
                <input
                  type="text"
                  value={placeName}
                  onChange={(e) => setPlaceName(e.target.value)}
                  placeholder="e.g. Home, Work, Gym, College"
                  required
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-subtle text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-accent"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1.5">
                  Street Address or Landmark
                </label>
                <input
                  type="text"
                  value={placeAddress}
                  onChange={(e) => setPlaceAddress(e.target.value)}
                  placeholder="e.g. 740 West End Ave, New York, NY 10025"
                  required
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-subtle text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-accent"
                />
                <p className="text-[11px] text-text-secondary mt-1">
                  Full door-to-door transit walking times are calculated from this address.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1.5">
                  Place Type
                </label>
                <select
                  value={placeType}
                  onChange={(e) => setPlaceType(e.target.value as any)}
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-subtle text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-accent"
                >
                  <option value="home">Home (Primary Residence)</option>
                  <option value="work">Work (Office / Workplace)</option>
                  <option value="custom">Custom Location (Gym, School, Partner)</option>
                </select>
              </div>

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
                  disabled={isSavingPlace || !placeName || !placeAddress}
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
