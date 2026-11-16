import { PlaceSearchResult, SavedPlace, Station } from '@shared/types.js';
import { NYC_SUBWAY_STATIONS } from './stations.js';
import { getAllBusStops } from './buses.js';

export interface NYCLocation {
  id: string;
  name: string;
  address?: string;
  type: 'saved_place' | 'address' | 'landmark' | 'station' | 'bus_stop';
  borough: 'Manhattan' | 'Brooklyn' | 'Queens' | 'Bronx' | 'Staten Island';
  latitude: number;
  longitude: number;
  lines?: string[];
  associatedStationId?: string;
}

/**
 * Curated high-precision NYC landmarks, civic hubs, campuses, and parks
 */
export const NYC_CURATED_PLACES: NYCLocation[] = [
  // Major Landmarks & Work Centers
  {
    id: "loc_esb",
    name: "Empire State Building",
    address: "350 5th Ave, New York, NY 10118",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.748441,
    longitude: -73.985664,
  },
  {
    id: "loc_wtc",
    name: "One World Trade Center",
    address: "285 Fulton St, New York, NY 10007",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.712743,
    longitude: -74.013379,
  },
  {
    id: "loc_rock_center",
    name: "Rockefeller Center",
    address: "45 Rockefeller Plaza, New York, NY 10111",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.758740,
    longitude: -73.978674,
  },
  {
    id: "loc_chrysler",
    name: "Chrysler Building",
    address: "405 Lexington Ave, New York, NY 10174",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.751621,
    longitude: -73.975502,
  },
  {
    id: "loc_msg",
    name: "Madison Square Garden",
    address: "4 Pennsylvania Plaza, New York, NY 10001",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.750504,
    longitude: -73.993439,
  },
  {
    id: "loc_columbia",
    name: "Columbia University Morningside Campus",
    address: "116th St & Broadway, New York, NY 10027",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.807536,
    longitude: -73.962573,
  },
  {
    id: "loc_nyu",
    name: "New York University (NYU)",
    address: "70 Washington Square S, New York, NY 10012",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.729513,
    longitude: -73.996461,
  },
  {
    id: "loc_central_park",
    name: "Central Park (Bethesda Terrace)",
    address: "72nd St Transverse, New York, NY 10024",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.773820,
    longitude: -73.970820,
  },
  {
    id: "loc_met_museum",
    name: "The Metropolitan Museum of Art (The Met)",
    address: "1000 5th Ave, New York, NY 10028",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.779437,
    longitude: -73.963244,
  },
  {
    id: "loc_lincoln_center",
    name: "Lincoln Center for the Performing Arts",
    address: "10 Lincoln Center Plaza, New York, NY 10023",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.772520,
    longitude: -73.983520,
  },
  {
    id: "loc_chelsea_market",
    name: "Chelsea Market / High Line",
    address: "75 9th Ave, New York, NY 10011",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.742520,
    longitude: -74.006120,
  },
  {
    id: "loc_barclays",
    name: "Barclays Center",
    address: "620 Atlantic Ave, Brooklyn, NY 11217",
    type: "landmark",
    borough: "Brooklyn",
    latitude: 40.682650,
    longitude: -73.975416,
  },
  {
    id: "loc_dumbo",
    name: "DUMBO / Brooklyn Bridge Park",
    address: "1 Water St, Brooklyn, NY 11201",
    type: "landmark",
    borough: "Brooklyn",
    latitude: 40.703210,
    longitude: -73.993420,
  },
  {
    id: "loc_williamsburg",
    name: "Williamsburg Waterfront",
    address: "Kent Ave & N 6th St, Brooklyn, NY 11249",
    type: "landmark",
    borough: "Brooklyn",
    latitude: 40.719820,
    longitude: -73.964820,
  },
  {
    id: "loc_prospect_park",
    name: "Prospect Park Grand Army Plaza",
    address: "Grand Army Plaza, Brooklyn, NY 11238",
    type: "landmark",
    borough: "Brooklyn",
    latitude: 40.673820,
    longitude: -73.970120,
  },
  {
    id: "loc_lga",
    name: "LaGuardia Airport (LGA)",
    address: "Queens, NY 11371",
    type: "landmark",
    borough: "Queens",
    latitude: 40.776927,
    longitude: -73.873966,
  },
  {
    id: "loc_jfk",
    name: "John F. Kennedy International Airport (JFK)",
    address: "Queens, NY 11430",
    type: "landmark",
    borough: "Queens",
    latitude: 40.641311,
    longitude: -73.778139,
  },
  {
    id: "loc_citi_field",
    name: "Citi Field",
    address: "41 Seaver Way, Queens, NY 11368",
    type: "landmark",
    borough: "Queens",
    latitude: 40.757088,
    longitude: -73.845821,
  },
  {
    id: "loc_yankee_stadium",
    name: "Yankee Stadium",
    address: "1 E 161 St, Bronx, NY 10451",
    type: "landmark",
    borough: "Bronx",
    latitude: 40.829643,
    longitude: -73.926175,
  },
];

/**
 * Intelligent NYC Street Address Geocoder
 * Parses street number and street name to approximate coordinates within NYC grid
 */
export function geocodeNYCAddress(input: string): { latitude: number; longitude: number; borough: string; name: string } | null {
  const clean = input.trim().toLowerCase();
  
  // 1. Check exact curated places
  const curated = NYC_CURATED_PLACES.find(p => 
    p.name.toLowerCase().includes(clean) || (p.address && p.address.toLowerCase().includes(clean))
  );
  if (curated) {
    return {
      latitude: curated.latitude,
      longitude: curated.longitude,
      borough: curated.borough,
      name: curated.name,
    };
  }

  // 2. Check subway stations
  const station = NYC_SUBWAY_STATIONS.find(s => s.name.toLowerCase().includes(clean));
  if (station) {
    return {
      latitude: station.latitude,
      longitude: station.longitude,
      borough: station.borough,
      name: station.name,
    };
  }

  // 2.5 Check intersections (e.g. "12th Ave & W 34th St", "1st Ave & E 34th St")
  const intersectMatch = clean.match(/(\d+)(?:st|nd|rd|th)?\s*ave.*?(?:&|and|\/)\s*(?:w|e|west|east)?\s*(\d+)(?:st|nd|rd|th)?\s*st/i)
    || clean.match(/(?:w|e|west|east)?\s*(\d+)(?:st|nd|rd|th)?\s*st.*?(?:&|and|\/)\s*(\d+)(?:st|nd|rd|th)?\s*ave/i);
  if (intersectMatch) {
    const aveNum = parseInt(intersectMatch[1], 10);
    const streetNum = parseInt(intersectMatch[2], 10);
    const lat = 40.723 + (streetNum * 0.00078);
    // 1st Ave is east (~-73.97), 12th Ave is west (~-74.005)
    const lon = -73.968 - (aveNum * 0.0032);
    return {
      latitude: Math.min(40.88, Math.max(40.70, lat)),
      longitude: Math.max(-74.02, Math.min(-73.93, lon)),
      borough: "Manhattan",
      name: input,
    };
  }

  // 3. Numbered Street in Manhattan (e.g. "125 W 14th St", "350 W 42 St", "200 E 86 St", "100 W 116 St")
  const stMatch = clean.match(/(\d+)\s+(w|e|west|east)?\s*(\d{1,3})(?:st|nd|rd|th)?\s*st/i);
  if (stMatch) {
    const streetNum = parseInt(stMatch[3], 10);
    const isWest = (stMatch[2] || '').toLowerCase().startsWith('w');
    // Manhattan numbered streets roughly span from 1st St (~40.723) to 220th St (~40.873)
    // ~0.00078 degrees latitude per street block
    const lat = 40.723 + (streetNum * 0.00078);
    const lon = isWest ? -73.985 - (parseInt(stMatch[1], 10) * 0.00004) : -73.975 + (parseInt(stMatch[1], 10) * 0.00004);
    return {
      latitude: Math.min(40.88, Math.max(40.70, lat)),
      longitude: Math.max(-74.02, Math.min(-73.93, lon)),
      borough: "Manhattan",
      name: input,
    };
  }

  // 4. Numbered Avenue in Manhattan (e.g. "500 8th Ave", "740 West End Ave", "100 5th Ave", "250 Broadway")
  if (clean.includes('broadway')) {
    const num = parseInt(clean.replace(/\D/g, '') || '100', 10);
    // Broadway spans from Bowling Green (40.704) through Times Sq (40.755) to Columbia (40.808)
    const ratio = Math.min(1, num / 3000);
    return {
      latitude: 40.704 + ratio * 0.14,
      longitude: -74.01 + ratio * 0.05,
      borough: "Manhattan",
      name: input,
    };
  }

  if (clean.includes('west end ave')) {
    return {
      latitude: 40.795,
      longitude: -73.973,
      borough: "Manhattan",
      name: input,
    };
  }

  // Default NYC Center (Midtown Manhattan fallback)
  return {
    latitude: 40.7580,
    longitude: -73.9855,
    borough: "Manhattan",
    name: input,
  };
}

/**
 * Searches across Saved Places (Home, Work), Addresses, Landmarks, Subway Stations, and Bus Stops
 */
export function searchAllPlaces(query: string, savedPlaces: SavedPlace[] = [], limit: number = 8): PlaceSearchResult[] {
  const trimmed = query.trim().toLowerCase();
  const results: PlaceSearchResult[] = [];

  // 1. Saved Places (Home, Work, etc.) - Top Priority!
  for (const sp of savedPlaces) {
    const matchName = sp.name.toLowerCase().includes(trimmed);
    const matchAddress = sp.address ? sp.address.toLowerCase().includes(trimmed) : false;
    if (!trimmed || matchName || matchAddress || trimmed === 'home' || trimmed === 'work') {
      let score = 200;
      if (sp.type === 'home' && (trimmed === 'home' || trimmed === 'h')) score = 300;
      if (sp.type === 'work' && (trimmed === 'work' || trimmed === 'w')) score = 300;

      results.push({
        id: sp.id,
        name: sp.name,
        address: sp.address || 'Saved Custom Location',
        type: 'saved_place',
        borough: 'Manhattan',
        latitude: sp.latitude,
        longitude: sp.longitude,
        stationId: sp.stationId,
        matchScore: score,
      });
    }
  }

  // 2. Curated Landmarks & Civic Hubs
  for (const loc of NYC_CURATED_PLACES) {
    const matchName = loc.name.toLowerCase().includes(trimmed);
    const matchAddress = loc.address ? loc.address.toLowerCase().includes(trimmed) : false;

    if (!trimmed || matchName || matchAddress) {
      let score = 100;
      if (loc.name.toLowerCase().startsWith(trimmed)) score += 50;

      results.push({
        id: loc.id,
        name: loc.name,
        address: loc.address,
        type: loc.type,
        borough: loc.borough,
        latitude: loc.latitude,
        longitude: loc.longitude,
        matchScore: score,
      });
    }
  }

  // 3. Subway Stations
  for (const station of NYC_SUBWAY_STATIONS) {
    const matchName = station.name.toLowerCase().includes(trimmed);
    const matchLine = station.lines.some(l => l.toLowerCase() === trimmed);
    const matchBorough = station.borough.toLowerCase().includes(trimmed);

    if (!trimmed || matchName || matchLine || matchBorough) {
      let score = 80;
      if (station.name.toLowerCase().startsWith(trimmed)) score += 40;
      if (matchLine) score += 50;
      if (station.isTransferPoint) score += 15;

      results.push({
        id: station.id,
        name: station.name,
        address: `${station.borough}, NY (${station.lines.join(', ')} Trains)`,
        type: 'station',
        borough: station.borough,
        latitude: station.latitude,
        longitude: station.longitude,
        lines: station.lines,
        stationId: station.id,
        matchScore: score,
      });
    }
  }

  // 4. Bus Stops (Major hubs & SBS stations)
  const allBusStops = getAllBusStops();
  for (const busStop of allBusStops) {
    const matchName = busStop.name.toLowerCase().includes(trimmed);
    const matchLine = busStop.busLines.some(l => l.toLowerCase().includes(trimmed));

    if (matchName || matchLine) {
      results.push({
        id: busStop.id,
        name: `${busStop.name} (${busStop.busLines.join(', ')})`,
        address: `Bus Stop · ${busStop.borough}`,
        type: 'bus_stop',
        borough: busStop.borough,
        latitude: busStop.latitude,
        longitude: busStop.longitude,
        lines: busStop.busLines,
        matchScore: matchLine ? 90 : 70,
      });
    }
  }

  // 5. If query looks like a street address and didn't match curated list
  if (results.length === 0 && trimmed.length > 2) {
    const geocoded = geocodeNYCAddress(query);
    if (geocoded) {
      results.push({
        id: `geo_${Date.now()}`,
        name: query,
        address: `${geocoded.borough}, New York, NY`,
        type: 'address',
        borough: geocoded.borough,
        latitude: geocoded.latitude,
        longitude: geocoded.longitude,
        matchScore: 95,
      });
    }
  }

  results.sort((a, b) => b.matchScore - a.matchScore);
  return results.slice(0, limit);
}

/**
 * Finds the closest subway station to coordinates
 */
export function findNearestSubwayStation(lat: number, lon: number): {
  station: Station;
  distanceMeters: number;
  walkMinutes: number;
} {
  let nearest = NYC_SUBWAY_STATIONS[0];
  let minDistance = Infinity;

  for (const st of NYC_SUBWAY_STATIONS) {
    const distKm = haversineKm(lat, lon, st.latitude, st.longitude);
    if (distKm < minDistance) {
      minDistance = distKm;
      nearest = st;
    }
  }

  const distanceMeters = Math.round(minDistance * 1000);
  const walkMinutes = Math.max(1, Math.round(distanceMeters / 80)); // 80 m/min

  return {
    station: nearest,
    distanceMeters,
    walkMinutes,
  };
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}
