import React, { useState, useEffect, useRef } from 'react';
import { PlaceSearchResult, SavedPlace } from '@shared/types.js';
import { api } from '../lib/api.js';
import { SubwayBullet } from './SubwayBullet.js';
import { BusBadge } from './BusBadge.js';
import { 
  Search, 
  MapPin, 
  X, 
  Home, 
  Briefcase, 
  Building2, 
  Bus, 
  Train,
  Navigation,
  Compass
} from 'lucide-react';

interface LocationAutocompleteProps {
  id?: string;
  label: string;
  placeholder?: string;
  value: string;
  selectedStationId?: string;
  onChange: (placeName: string, stationId?: string, coords?: { latitude: number; longitude: number }) => void;
  required?: boolean;
  savedPlaces?: SavedPlace[];
  showQuickShortcuts?: boolean;
}

export const LocationAutocomplete: React.FC<LocationAutocompleteProps> = ({
  id,
  label,
  placeholder = 'Address, landmark, or transit stop...',
  value,
  onChange,
  required = false,
  savedPlaces = [],
  showQuickShortcuts = true,
}) => {
  const [query, setQuery] = useState(value);
  const [results, setResults] = useState<PlaceSearchResult[]>([]);
  const [isOpen, setIsOpen] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setQuery(value);
  }, [value]);

  useEffect(() => {
    let active = true;
    const fetchResults = async () => {
      try {
        const matches = await api.searchPlaces(query);
        if (active) {
          setResults(matches);
        }
      } catch (err) {
        console.error(err);
      }
    };

    if (isOpen) {
      fetchResults();
    }

    return () => {
      active = false;
    };
  }, [query, isOpen]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSelect = (place: PlaceSearchResult) => {
    setQuery(place.name);
    onChange(place.name, place.stationId, { latitude: place.latitude, longitude: place.longitude });
    setIsOpen(false);
    setSelectedIndex(-1);
  };

  const handleSelectSavedPreset = (place: SavedPlace) => {
    setQuery(place.name);
    onChange(place.name, place.stationId, { latitude: place.latitude, longitude: place.longitude });
    setIsOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!isOpen || results.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex(prev => (prev < results.length - 1 ? prev + 1 : prev));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex(prev => (prev > 0 ? prev - 1 : prev));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (selectedIndex >= 0 && selectedIndex < results.length) {
        handleSelect(results[selectedIndex]);
      }
    } else if (e.key === 'Escape') {
      setIsOpen(false);
    }
  };

  // Find Home & Work from saved places if available
  const homePlace = savedPlaces.find(p => p.type === 'home' || p.name.toLowerCase() === 'home');
  const workPlace = savedPlaces.find(p => p.type === 'work' || p.name.toLowerCase() === 'work');

  return (
    <div className="relative w-full" ref={dropdownRef}>
      <div className="flex items-center justify-between mb-1.5">
        <label htmlFor={id} className="block text-xs font-semibold text-text-secondary uppercase tracking-wider">
          {label}
        </label>
        
        {/* Quick 1-click Preset Shortcuts (Home / Work) */}
        {showQuickShortcuts && (homePlace || workPlace) && (
          <div className="flex items-center gap-1.5">
            {homePlace && (
              <button
                type="button"
                onClick={() => handleSelectSavedPreset(homePlace)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-accent bg-slate-100 hover:bg-blue-50 px-2 py-0.5 rounded smooth-transition border border-slate-200/80"
                title={`Set to Home: ${homePlace.address || homePlace.name}`}
              >
                <Home className="w-3 h-3 text-accent" />
                <span>Home</span>
              </button>
            )}
            {workPlace && (
              <button
                type="button"
                onClick={() => handleSelectSavedPreset(workPlace)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-accent bg-slate-100 hover:bg-blue-50 px-2 py-0.5 rounded smooth-transition border border-slate-200/80"
                title={`Set to Work: ${workPlace.address || workPlace.name}`}
              >
                <Briefcase className="w-3 h-3 text-amber-600" />
                <span>Work</span>
              </button>
            )}
          </div>
        )}
      </div>

      <div className="relative flex items-center">
        <MapPin className="absolute left-3 w-4 h-4 text-slate-400 pointer-events-none" />
        <input
          id={id}
          ref={inputRef}
          type="text"
          value={query}
          placeholder={placeholder}
          required={required}
          autoComplete="off"
          onChange={(e) => {
            setQuery(e.target.value);
            onChange(e.target.value, undefined);
            setIsOpen(true);
          }}
          onFocus={() => setIsOpen(true)}
          onKeyDown={handleKeyDown}
          className="w-full pl-9 pr-8 py-2.5 bg-white border border-slate-200 rounded-subtle text-sm text-text-primary placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-accent/20 focus:border-accent smooth-transition shadow-sm"
        />
        {query && (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              onChange('', undefined);
              setIsOpen(false);
              inputRef.current?.focus();
            }}
            className="absolute right-2.5 p-1 text-slate-400 hover:text-slate-600 rounded-full"
            aria-label="Clear location selection"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {isOpen && (
        <div className="absolute z-50 w-full mt-1.5 bg-white border border-slate-200 rounded-card shadow-lifted max-h-80 overflow-y-auto overflow-x-hidden py-1 divide-y divide-slate-100">
          {results.map((place, idx) => {
            const isSaved = place.type === 'saved_place';
            const isSubway = place.type === 'station';
            const isBus = place.type === 'bus_stop';
            const isLandmark = place.type === 'landmark';
            const isAddress = place.type === 'address';

            return (
              <button
                key={`${place.type}-${place.id}-${idx}`}
                type="button"
                onClick={() => handleSelect(place)}
                onMouseEnter={() => setSelectedIndex(idx)}
                className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-2.5 smooth-transition ${
                  idx === selectedIndex ? 'bg-slate-50' : 'hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  {/* Type Icon */}
                  <div className="shrink-0 p-1.5 rounded-full bg-slate-100 text-slate-600">
                    {isSaved ? (
                      place.name.toLowerCase().includes('home') ? (
                        <Home className="w-4 h-4 text-accent" />
                      ) : (
                        <Briefcase className="w-4 h-4 text-amber-600" />
                      )
                    ) : isSubway ? (
                      <Train className="w-4 h-4 text-blue-600" />
                    ) : isBus ? (
                      <Bus className="w-4 h-4 text-cyan-600" />
                    ) : isAddress ? (
                      <Navigation className="w-4 h-4 text-emerald-600" />
                    ) : (
                      <Building2 className="w-4 h-4 text-slate-600" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-text-primary truncate">{place.name}</span>
                      {isSaved && (
                        <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-blue-100 text-blue-800 uppercase tracking-tight">
                          Saved
                        </span>
                      )}
                      {isBus && (
                        <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-cyan-100 text-cyan-800 uppercase tracking-tight">
                          Bus Stop
                        </span>
                      )}
                      {isAddress && (
                        <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-emerald-100 text-emerald-800 uppercase tracking-tight">
                          Street Address
                        </span>
                      )}
                      {isLandmark && (
                        <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-purple-100 text-purple-800 uppercase tracking-tight">
                          Landmark
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-text-secondary truncate mt-0.5">
                      {place.address || place.borough}
                    </div>
                  </div>
                </div>

                {/* Badges / Bullets */}
                <div className="flex items-center gap-1 shrink-0 flex-wrap justify-end">
                  {isSubway && place.lines && (
                    <>
                      {place.lines.slice(0, 4).map(line => (
                        <SubwayBullet key={line} line={line} size="sm" />
                      ))}
                      {place.lines.length > 4 && (
                        <span className="text-[10px] text-slate-500 font-medium">+{place.lines.length - 4}</span>
                      )}
                    </>
                  )}

                  {isBus && place.lines && (
                    <>
                      {place.lines.slice(0, 2).map(line => (
                        <BusBadge key={line} line={line} size="sm" />
                      ))}
                    </>
                  )}
                </div>
              </button>
            );
          })}

          {results.length === 0 && query.trim().length > 0 && (
            <div className="p-3">
              <button
                type="button"
                onClick={() => {
                  onChange(query.trim(), undefined);
                  setIsOpen(false);
                }}
                className="w-full text-left p-2.5 rounded-lg bg-slate-50 hover:bg-blue-50/80 transition flex items-center gap-2.5 border border-slate-100"
              >
                <div className="p-1.5 rounded-full bg-blue-100 text-accent shrink-0">
                  <Navigation className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-bold text-text-primary">Use exact location: "{query.trim()}"</div>
                  <div className="text-[11px] text-text-secondary">Direct address geocoding with walking directions to nearest transit</div>
                </div>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
