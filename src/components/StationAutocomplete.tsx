import React from 'react';
import { LocationAutocomplete } from './LocationAutocomplete.js';

interface StationAutocompleteProps {
  id?: string;
  label: string;
  placeholder?: string;
  value: string;
  selectedStationId?: string;
  onChange: (stationName: string, stationId?: string, coords?: { latitude: number; longitude: number }) => void;
  required?: boolean;
}

export const StationAutocomplete: React.FC<StationAutocompleteProps> = (props) => {
  return <LocationAutocomplete {...props} />;
};
