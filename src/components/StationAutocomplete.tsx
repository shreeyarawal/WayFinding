import React, { useState, useEffect, useRef } from 'react';
import { StationSearchResult } from '@shared/types.js';
import { api } from '../lib/api.js';
import { SubwayBullet } from './SubwayBullet.js';
import { Search, MapPin, X } from 'lucide-react';

interface StationAutocompleteProps {
  id?: string;
  label: string;
  placeholder?: string;
  value: string;
  selectedStationId?: string;
  onChange: (stationName: string, stationId?: string) => void;
  required?: boolean;
}

export const StationAutocomplete: React.FC<StationAutocompleteProps> = ({
  id,
  label,
  placeholder = 'Search subway station...',
  value,
  onChange,
  required = false,
}) => {
  const [query, setQuery] = useState(value);
  const [results, setResults] = useState<StationSearchResult[]>([]);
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
        const matches = await api.searchStations(query);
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

  // Click outside listener
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSelect = (station: StationSearchResult) => {
    setQuery(station.name);
    onChange(station.name, station.id);
    setIsOpen(false);
    setSelectedIndex(-1);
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
      <label htmlFor={id} className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1.5">
        {label}
      </label>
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
            aria-label="Clear station selection"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {isOpen && results.length > 0 && (
        <div className="absolute z-50 w-full mt-1.5 bg-white border border-slate-200 rounded-card shadow-lifted max-h-64 overflow-y-auto overflow-x-hidden py-1">
          {results.map((station, idx) => (
            <button
              key={station.id}
              type="button"
              onClick={() => handleSelect(station)}
              onMouseEnter={() => setSelectedIndex(idx)}
              className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-2 smooth-transition ${
                idx === selectedIndex ? 'bg-slate-50' : 'hover:bg-slate-50'
              }`}
            >
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-text-primary truncate">{station.name}</div>
                <div className="text-xs text-text-secondary">{station.borough}</div>
              </div>
              <div className="flex items-center gap-1 shrink-0 flex-wrap justify-end">
                {station.lines.slice(0, 5).map(line => (
                  <SubwayBullet key={line} line={line} size="sm" />
                ))}
                {station.lines.length > 5 && (
                  <span className="text-[10px] text-slate-500 font-medium">+{station.lines.length - 5}</span>
                )}
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
