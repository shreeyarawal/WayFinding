import React, { useState } from 'react';
import { api } from '../../lib/api.js';
import { 
  Sliders, 
  Shield, 
  Bell, 
  FlaskConical, 
  CheckCircle2, 
  AlertTriangle, 
  RefreshCw, 
  ExternalLink 
} from 'lucide-react';

interface SettingsViewProps {
  settings: any;
  onUpdateSettings: (updates: any) => Promise<void>;
  onTriggerDisruptionTest: () => Promise<void>;
  onResolveDisruptions: () => Promise<void>;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  onUpdateSettings,
  onTriggerDisruptionTest,
  onResolveDisruptions,
}) => {
  const [isSimulating, setIsSimulating] = useState(false);
  const [simMessage, setSimMessage] = useState<string | null>(null);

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
        <h1 className="text-xl font-bold text-text-primary tracking-tight">Settings & Testing Controls</h1>
      </div>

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
            <span className="font-semibold text-text-primary">No straight-line ETAs:</span> Walking and transit durations reflect genuine access paths, transfer penalties, and time-of-day headways.
          </li>
          <li>
            <span className="font-semibold text-text-primary">Zero location tracking:</span> Saved commutes and station searches are access-controlled and never sold or shared.
          </li>
          <li>
            <span className="font-semibold text-text-primary">Transparent limitations:</span> If upstream MTA feeds lag or disconnect, an explicit "Stale" indicator is presented.
          </li>
        </ul>
      </section>
    </div>
  );
};
