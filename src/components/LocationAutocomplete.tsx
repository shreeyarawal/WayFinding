import React, { useState, useEffect, useRef, useId } from 'react';
import { PlaceSearchResult, SavedPlace } from '@shared/types.js';
import { api } from '../lib/api.js';
import { SubwayBullet } from './SubwayBullet.js';
import { BusBadge } from './BusBadge.js';
import { PlaceCategoryIcon } from './PlaceCategoryIcon.js';
import { getPlaceCategoryMeta } from '@shared/placeCategories.js';
import { 
  MapPin, 
  X, 
  Building2, 
  Bus, 
  Train,
  Navigation,
  LocateFixed,
  Loader2,
  AlertCircle
} from 'lucide-react';

// Client-side bounded LRU cache for instant backspace/re-type responsiveness (TTL: 5 min)
const CLIENT_CACHE_MAX = 150;
const CLIENT_CACHE_TTL_MS = 5 * 60 * 1000;
const clientAutocompleteCache = new Map<
  string,
  { results: PlaceSearchResult[]; providerError?: string; timestamp: number }
>();

interface LocationAutocompleteProps {
  id?: string;
  label: string;
  placeholder?: string;
  value: string;
  selectedStationId?: string;
  onChange: (placeName: string, stationId?: string, coords?: { latitude: number; longitude: number }) => void;
  onSelectPlace?: (place: PlaceSearchResult) => void;
  required?: boolean;
  savedPlaces?: SavedPlace[];
  showQuickShortcuts?: boolean;
  includeSavedPlaces?: boolean;
  focusCoordinates?: { latitude: number; longitude: number } | null;
  preferredBorough?: string;
}

export const LocationAutocomplete: React.FC<LocationAutocompleteProps> = ({
  id,
  label,
  placeholder = 'Address, landmark, or transit stop...',
  value,
  onChange,
  onSelectPlace,
  required = false,
  savedPlaces = [],
  showQuickShortcuts = true,
  includeSavedPlaces = true,
  focusCoordinates = null,
  preferredBorough,
}) => {
  const autoId = useId();
  const listboxId = `${id || autoId}-listbox`;
  const [query, setQuery] = useState(value);
  const [results, setResults] = useState<PlaceSearchResult[]>([]);
  const [isOpen, setIsOpen] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [retryCounter, setRetryCounter] = useState(0);
  const [isLocating, setIsLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    setQuery(value);
  }, [value]);

  useEffect(() => {
    if (!isOpen) return;

    const trimmed = query.trim();
    const focusKey =
      focusCoordinates && Number.isFinite(focusCoordinates.latitude)
        ? `${focusCoordinates.latitude.toFixed(2)},${focusCoordinates.longitude.toFixed(2)}`
        : 'none';
    const cacheKey = `${trimmed.toLowerCase()}|${focusKey}|${preferredBorough || ''}|${includeSavedPlaces ? '1' : '0'}`;

    const cached = retryCounter === 0 ? clientAutocompleteCache.get(cacheKey) : undefined;
    if (cached && Date.now() - cached.timestamp < CLIENT_CACHE_TTL_MS && trimmed.length >= 2) {
      setResults(cached.results);
      setSearchError(cached.providerError || null);
      setIsSearching(false);
      setSelectedIndex(-1);
      return;
    }

    const controller = new AbortController();
    const seq = ++requestSeqRef.current;

    const timer = setTimeout(async () => {
      setIsSearching(true);
      setSearchError(null);
      try {
        const res = await api.searchPlacesDetailed(
          query,
          8,
          controller.signal,
          focusCoordinates
            ? { focusLat: focusCoordinates.latitude, focusLon: focusCoordinates.longitude, borough: preferredBorough }
            : preferredBorough
            ? { borough: preferredBorough }
            : undefined
        );

        // Ignore outdated response if a newer query was already issued
        if (controller.signal.aborted || seq !== requestSeqRef.current) return;

        const filtered = includeSavedPlaces
          ? res.results
          : res.results.filter(m => m.type !== 'saved_place');
        setResults(filtered);
        setSelectedIndex(-1);
        setSearchError(res.providerError || null);

        if (trimmed.length >= 2 && (!res.providerError || filtered.length > 0)) {
          if (clientAutocompleteCache.size >= CLIENT_CACHE_MAX) {
            const oldestKey = clientAutocompleteCache.keys().next().value;
            if (oldestKey !== undefined) clientAutocompleteCache.delete(oldestKey);
          }
          clientAutocompleteCache.set(cacheKey, {
            results: filtered,
            providerError: res.providerError,
            timestamp: Date.now(),
          });
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError' && seq === requestSeqRef.current) {
          console.error(err);
          setResults([]);
          setSearchError(
            err?.message || 'Unable to contact location search provider. Please try again.'
          );
        }
      } finally {
        if (!controller.signal.aborted && seq === requestSeqRef.current) {
          setIsSearching(false);
        }
      }
    }, trimmed.length >= 2 ? 220 : 40);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, isOpen, includeSavedPlaces, retryCounter, focusCoordinates?.latitude, focusCoordinates?.longitude, preferredBorough]);

  useEffect(() => {
    if (selectedIndex >= 0 && optionRefs.current[selectedIndex]) {
      optionRefs.current[selectedIndex]?.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedIndex]);

  const handleUseCurrentLocation = () => {
    if (!navigator.geolocation) {
      setLocationError('Geolocation is not supported by your browser.');
      return;
    }
    setIsLocating(true);
    setLocationError(null);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const { latitude, longitude } = pos.coords;
          const place = await api.reverseGeocode(latitude, longitude);
          setQuery(place.name);
          onChange(place.name, place.stationId, { latitude, longitude });
          if (onSelectPlace) onSelectPlace(place);
          setIsOpen(false);
          setSelectedIndex(-1);
        } catch {
          setLocationError('Could not resolve street address for current position.');
        } finally {
          setIsLocating(false);
        }
      },
      (err) => {
        setIsLocating(false);
        setLocationError(
          err.code === 1
            ? 'Location permission denied. Enable browser location access or enter an address.'
            : 'Unable to determine current location.'
        );
      },
      { enableHighAccuracy: true, timeout: 7000 }
    );
  };

  useEffect(() => {
    const handleClickOutside = (e: PointerEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('pointerdown', handleClickOutside);
    return () => document.removeEventListener('pointerdown', handleClickOutside);
  }, []);

  const handleSelect = (place: PlaceSearchResult) => {
    setQuery(place.name);
    onChange(place.name, place.stationId, { latitude: place.latitude, longitude: place.longitude });
    if (onSelectPlace) onSelectPlace(place);
    setIsOpen(false);
    setSelectedIndex(-1);
  };

  const handleSelectSavedPreset = (place: SavedPlace) => {
    setQuery(place.name);
    onChange(place.name, place.stationId, { latitude: place.latitude, longitude: place.longitude });
    if (onSelectPlace) {
      onSelectPlace({
        id: place.id,
        name: place.name,
        address: place.address,
        neighborhood: place.neighborhood,
        borough: place.borough || 'Manhattan',
        suggestedPlaceType: (place.type as any) || 'other',
        type: 'saved_place',
        latitude: place.latitude,
        longitude: place.longitude,
        stationId: place.stationId,
        matchScore: 300,
      });
    }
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

  return (
    <div className="relative w-full" ref={dropdownRef}>
      <div className="flex flex-wrap items-center justify-between gap-1.5 mb-1.5">
        <label htmlFor={id} className="block text-xs font-semibold text-text-secondary uppercase tracking-wider">
          {label}
        </label>
        
        {/* Quick 1-click Preset Shortcuts for all Saved Places (Home, Work, College, Gym, etc.) */}
        {showQuickShortcuts && savedPlaces.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap justify-end">
            {savedPlaces.slice(0, 6).map(sp => {
              const catMeta = getPlaceCategoryMeta(sp.type, sp.name);
              return (
                <button
                  key={sp.id}
                  type="button"
                  onClick={() => handleSelectSavedPreset(sp)}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-accent bg-slate-100 hover:bg-blue-50 px-2 py-0.5 rounded smooth-transition border border-slate-200/80"
                  title={`${sp.name} (${catMeta.label}): ${sp.address || ''}`}
                >
                  <PlaceCategoryIcon type={sp.type} placeName={sp.name} className="w-3 h-3 shrink-0" />
                  <span className="max-w-[90px] truncate">{sp.name}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="relative flex items-center">
        <MapPin className="absolute left-3 w-4 h-4 text-slate-400 pointer-events-none" />
        <input
          id={id}
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={isOpen}
          aria-autocomplete="list"
          aria-controls={listboxId}
          aria-activedescendant={selectedIndex >= 0 ? `${listboxId}-opt-${selectedIndex}` : undefined}
          value={query}
          placeholder={placeholder}
          required={required}
          autoComplete="off"
          onChange={(e) => {
            setQuery(e.target.value);
            onChange(e.target.value, undefined, undefined);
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
              onChange('', undefined, undefined);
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
        <div
          id={listboxId}
          role="listbox"
          className="absolute z-50 w-full mt-1.5 bg-white border border-slate-200 rounded-card shadow-lifted max-h-80 overflow-y-auto overflow-x-hidden py-1 divide-y divide-slate-100"
        >
          {/* Current Location Option */}
          {showQuickShortcuts && (
            <button
              type="button"
              onClick={handleUseCurrentLocation}
              disabled={isLocating}
              className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 bg-blue-50/40 hover:bg-blue-50 transition text-xs font-semibold text-accent"
            >
              <div className="p-1 rounded-full bg-blue-100 text-accent shrink-0">
                {isLocating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <LocateFixed className="w-3.5 h-3.5" />}
              </div>
              <span>{isLocating ? 'Getting current location...' : 'Use current location (GPS)'}</span>
            </button>
          )}

          {locationError && (
            <div className="px-3.5 py-2 text-[11px] text-amber-800 bg-amber-50">
              {locationError}
            </div>
          )}

          {isSearching && (
            <div className="px-3.5 py-2.5 text-xs text-text-secondary flex items-center gap-2" role="status">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-accent shrink-0" />
              <span>Searching NYC addresses, landmarks & transit stops...</span>
            </div>
          )}

          {!isSearching && searchError && (
            <div className="p-3 bg-amber-50/90 text-xs text-amber-950 flex items-start justify-between gap-2" role="alert">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">Search provider issue</div>
                  <div className="text-[11px] text-amber-800">{searchError}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRetryCounter(c => c + 1)}
                className="px-2 py-1 text-[11px] font-semibold bg-white border border-amber-300 rounded hover:bg-amber-100 shrink-0"
              >
                Retry
              </button>
            </div>
          )}

          {results.map((place, idx) => {
            const isSaved = place.type === 'saved_place';
            const isSubway = place.type === 'station';
            const isBus = place.type === 'bus_stop';
            const isLandmark = place.type === 'landmark';
            const isAddress = place.type === 'address';
            const categoryText =
              place.categoryLabel ||
              (isSaved ? 'Saved Place' : isSubway ? 'Subway Station' : isBus ? 'Bus Stop' : isLandmark ? 'Landmark' : 'Street Address');
            const badgeColors = isSaved
              ? 'bg-blue-100 text-blue-800'
              : isSubway
              ? 'bg-indigo-100 text-indigo-800'
              : isBus
              ? 'bg-cyan-100 text-cyan-800'
              : isAddress
              ? 'bg-emerald-100 text-emerald-800'
              : 'bg-purple-100 text-purple-800';
            const areaText =
              place.neighborhood && place.neighborhood.toLowerCase() !== place.borough.toLowerCase()
                ? `${place.neighborhood}, ${place.borough}`
                : place.borough;

            return (
              <button
                key={`${place.type}-${place.id}-${idx}`}
                id={`${listboxId}-opt-${idx}`}
                role="option"
                aria-selected={idx === selectedIndex}
                ref={(el) => {
                  optionRefs.current[idx] = el;
                }}
                type="button"
                onClick={() => handleSelect(place)}
                onMouseEnter={() => setSelectedIndex(idx)}
                className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-2.5 smooth-transition touch-manipulation ${
                  idx === selectedIndex ? 'bg-blue-50/70' : 'hover:bg-slate-50 active:bg-blue-50/50'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  {/* Category / Mode Icon */}
                  <div className="shrink-0 p-1.5 rounded-full bg-slate-100 text-slate-600">
                    {isSaved || place.suggestedPlaceType && place.suggestedPlaceType !== 'other' ? (
                      <PlaceCategoryIcon type={place.suggestedPlaceType} placeName={place.name} className="w-4 h-4 text-accent" />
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
                      <span className={`text-[10px] font-bold px-1.5 py-0.2 rounded uppercase tracking-tight ${badgeColors}`}>
                        {categoryText}
                      </span>
                    </div>
                    <div className="text-xs text-text-secondary truncate mt-0.5">
                      {place.address || areaText}
                    </div>
                    {areaText && (
                      <div className="text-[10px] text-slate-400 font-medium truncate">
                        {areaText}
                      </div>
                    )}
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

          {!isSearching && !searchError && results.length === 0 && query.trim().length > 0 && (
            <div className="p-3.5 text-xs text-text-secondary space-y-1">
              <div className="font-semibold text-text-primary">No matching NYC location found for "{query.trim()}"</div>
              <div className="text-[11px]">
                Try a street address (e.g. "96-03 Liberty Ave" or "350 5th Ave"), landmark, bus stop, or subway station.
              </div>
            </div>
          )}

          {results.some(r => r.id.startsWith('geosearch_') || r.id.startsWith('nominatim_') || r.id.startsWith('photon_')) && (
            <div className="px-3.5 py-1.5 text-[10px] text-slate-400 bg-slate-50/70">
              NYC GeoSearch &amp; OpenStreetMap contributors
            </div>
          )}
        </div>
      )}
    </div>
  );
};
