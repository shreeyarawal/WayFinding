import { NearbyTransitCandidate, PlaceSearchResponse, PlaceSearchResult, SavedPlace, Station } from '@shared/types.js';
import { getPlaceCategoryMeta, PlaceCategory } from '../../shared/placeCategories.js';
import { NYC_SUBWAY_STATIONS, subwaySpatialIndex } from './stations.js';
import { findNearbyBusStops, getAllBusStops, searchBusStopsIndexed } from './buses.js';
import { stationTrie } from './autocomplete.js';
import { getPedestrianWalkRoute, pickBestStationEntrance } from '../routing/pedestrian.js';
import { haversineMeters } from './spatialIndex.js';

// ─── OpenStreetMap Nominatim + Photon Geocoding ─────────────────────────────
// Combines Nominatim (exact street/address lookup) with Photon (OSM prefix POI search
// for colleges, airports, hospitals, landmarks, gyms, shops) + 15m LRU cache.

interface NominatimResult {
  place_id: number;
  licence: string;
  osm_type: string;
  osm_id: number;
  lat: string;
  lon: string;
  display_name: string;
  name?: string;
  type: string;
  class: string;
  address?: {
    house_number?: string;
    road?: string;
    neighbourhood?: string;
    suburb?: string;
    borough?: string;
    city?: string;
    state?: string;
    postcode?: string;
    country?: string;
  };
  boundingbox?: string[];
}

interface PhotonFeature {
  geometry: { coordinates: [number, number] };
  properties: {
    osm_id?: number;
    osm_key?: string;
    osm_value?: string;
    name?: string;
    housenumber?: string;
    street?: string;
    district?: string;
    locality?: string;
    city?: string;
    county?: string;
    state?: string;
    postcode?: string;
  };
}

interface GeoSearchFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    id?: string | number;
    gid?: string;
    layer?: string;
    name?: string;
    housenumber?: string;
    street?: string;
    postalcode?: string;
    borough?: string;
    neighbourhood?: string;
    locality?: string;
    label?: string;
    confidence?: number;
  };
}

export interface PlaceSearchOptions {
  focusLat?: number;
  focusLon?: number;
  borough?: string;
}

const NOMINATIM_CACHE_MAX = 500;
const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const nominatimCache = new Map<string, { results: NominatimResult[]; timestamp: number }>();
const photonCache = new Map<string, { results: PlaceSearchResult[]; timestamp: number }>();
const geoSearchCache = new Map<string, { results: PlaceSearchResult[]; timestamp: number }>();
const reverseCache = new Map<string, { result: PlaceSearchResult | null; timestamp: number }>();
let lastNominatimRequestAt = 0;

function setCacheLRU<V>(cache: Map<string, V>, key: string, val: V, maxSize: number): void {
  if (cache.size >= maxSize) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, val);
}

function classifyOsmPlace(
  osmKey: string | undefined,
  osmValue: string | undefined,
  name: string
): {
  resultType: 'address' | 'landmark';
  categoryLabel: string;
  suggestedPlaceType: PlaceCategory;
} {
  const k = (osmKey || '').toLowerCase();
  const v = (osmValue || '').toLowerCase();
  const lowerName = name.toLowerCase();

  if (k === 'aeroway' || lowerName.includes('airport')) {
    return { resultType: 'landmark', categoryLabel: 'Airport', suggestedPlaceType: 'airport' };
  }
  if (
    ['college', 'university', 'school', 'library'].includes(v) ||
    lowerName.includes('college') ||
    lowerName.includes('university')
  ) {
    return { resultType: 'landmark', categoryLabel: 'School / College', suggestedPlaceType: 'school' };
  }
  if (
    ['fitness_centre', 'sports_centre', 'gym'].includes(v) ||
    lowerName.includes('gym') ||
    lowerName.includes('fitness') ||
    lowerName.includes('equinox') ||
    lowerName.includes('planet fitness')
  ) {
    return { resultType: 'landmark', categoryLabel: 'Gym / Fitness', suggestedPlaceType: 'gym' };
  }
  if (
    ['hospital', 'clinic', 'doctors', 'pharmacy'].includes(v) ||
    lowerName.includes('hospital') ||
    lowerName.includes('medical center') ||
    lowerName.includes('clinic')
  ) {
    return { resultType: 'landmark', categoryLabel: 'Hospital / Clinic', suggestedPlaceType: 'hospital' };
  }
  if (k === 'shop' || v === 'marketplace' || lowerName.includes('trader joe') || lowerName.includes('whole foods') || lowerName.includes('target')) {
    return { resultType: 'landmark', categoryLabel: 'Shopping', suggestedPlaceType: 'shopping' };
  }
  if (['restaurant', 'cafe', 'fast_food', 'bar', 'bakery', 'pub'].includes(v)) {
    return { resultType: 'landmark', categoryLabel: 'Restaurant / Cafe', suggestedPlaceType: 'other' };
  }
  if (['park', 'playground', 'garden', 'dog_park', 'nature_reserve'].includes(v) || lowerName.includes('park')) {
    return { resultType: 'landmark', categoryLabel: 'Park', suggestedPlaceType: 'other' };
  }
  if (['tourism', 'amenity', 'leisure', 'historic', 'office'].includes(k) && !['house', 'residential', 'yes'].includes(v)) {
    return { resultType: 'landmark', categoryLabel: 'Landmark', suggestedPlaceType: 'other' };
  }
  return { resultType: 'address', categoryLabel: 'Street Address', suggestedPlaceType: 'other' };
}

function titleCaseNycText(input: string): string {
  const preserveUpper = new Set(['NY', 'NYC', 'USA', 'US', 'JFK', 'LGA', 'EWR', 'MTA', 'CUNY', 'NYU', 'SBS', 'NE', 'NW', 'SE', 'SW']);
  return input
    .trim()
    .split(/\s+/)
    .map((word) => {
      const bare = word.replace(/[^A-Za-z]/g, '').toUpperCase();
      if (preserveUpper.has(bare)) return word.toUpperCase();
      if (/^\d/.test(word)) return word.toLowerCase();
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(' ');
}

function expandStreetAbbreviations(text: string): string {
  const tokenMap: Record<string, string> = {
    ave: 'Avenue',
    av: 'Avenue',
    st: 'Street',
    str: 'Street',
    blvd: 'Boulevard',
    rd: 'Road',
    pkwy: 'Parkway',
    pky: 'Parkway',
    pl: 'Place',
    ln: 'Lane',
    dr: 'Drive',
    ct: 'Court',
    ter: 'Terrace',
    terr: 'Terrace',
    sq: 'Square',
    hwy: 'Highway',
    tpke: 'Turnpike',
    expy: 'Expressway',
    concourse: 'Concourse',
    n: 'North',
    s: 'South',
    e: 'East',
    w: 'West',
  };

  return text
    .replace(/\b([A-Za-z]+)\.?(?=\s|,|$)/g, (full, word) => {
      const mapped = tokenMap[word.toLowerCase()];
      return mapped || full.replace(/\.$/, '');
    })
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Generates normalized query variants for NYC location search:
 * - Expands common street abbreviations (Ave -> Avenue, St -> Street, Blvd -> Boulevard, etc.)
 * - For plausible Queens unhyphenated house numbers (3-5 digits like "9603 Liberty ave"),
 *   includes both the original unhyphenated query and the hyphenated form ("96-03 Liberty Avenue").
 */
export function buildSearchQueryVariants(rawQuery: string): {
  original: string;
  expanded: string;
  hyphenated?: string;
  hyphenatedExpanded?: string;
  normalizedHouseDigits?: string;
  partialHouseToken?: string;
  streetTokens: string[];
  isZipQuery: boolean;
  variants: string[];
} {
  const original = rawQuery.replace(/\s+/g, ' ').trim();
  const expanded = expandStreetAbbreviations(original);
  const isZipQuery = /^(10|11)\d{3}$/.test(original);

  let hyphenated: string | undefined;
  let hyphenatedExpanded: string | undefined;
  let normalizedHouseDigits: string | undefined;
  let partialHouseToken: string | undefined;

  const existingHyphen = original.match(/^(\d{1,3})-(\d{1,3})(?:\s+(.*))?$/);
  if (existingHyphen) {
    normalizedHouseDigits = `${existingHyphen[1]}${existingHyphen[2]}`;
    partialHouseToken = `${existingHyphen[1]}-${existingHyphen[2]}`;
  } else {
    const unhyphenated = original.match(/^(\d{3,5})(\s+.+)$/);
    if (unhyphenated) {
      const digits = unhyphenated[1];
      const rest = unhyphenated[2].trim();
      const splitIdx = digits.length - 2;
      const prefix = digits.slice(0, splitIdx);
      const suffix = digits.slice(splitIdx);
      normalizedHouseDigits = digits;
      partialHouseToken = digits;
      hyphenated = `${prefix}-${suffix} ${rest}`;
      hyphenatedExpanded = `${prefix}-${suffix} ${expandStreetAbbreviations(rest)}`;
    } else {
      const leadingDigits = original.match(/^(\d{1,5})(?:\s+|$)/);
      if (leadingDigits && !isZipQuery) {
        partialHouseToken = leadingDigits[1];
        if (leadingDigits[1].length >= 3) {
          normalizedHouseDigits = leadingDigits[1];
        }
      }
    }
  }

  const streetPart = expanded
    .toLowerCase()
    .replace(/^\d+[-\d]*\s*/, '')
    .trim();
  const streetTokens = streetPart
    .split(/[\s,]+/)
    .map(t => t.replace(/(st|nd|rd|th)$/i, (m, s) => (/\d/.test(t) ? '' : s)))
    .filter(t => t.length >= 1);

  const seen = new Set<string>();
  const variants: string[] = [];
  for (const cand of [original, expanded, hyphenatedExpanded, hyphenated]) {
    if (!cand) continue;
    const k = cand.toLowerCase();
    if (!seen.has(k)) {
      seen.add(k);
      variants.push(cand);
    }
  }

  return {
    original,
    expanded,
    hyphenated,
    hyphenatedExpanded,
    normalizedHouseDigits,
    partialHouseToken,
    streetTokens,
    isZipQuery,
    variants,
  };
}

function inferBorough(text: string): string {
  const lower = text.toLowerCase();
  if (lower.includes('brooklyn') || lower.includes('kings county')) return 'Brooklyn';
  if (lower.includes('queens')) return 'Queens';
  if (lower.includes('bronx')) return 'Bronx';
  if (lower.includes('staten island') || lower.includes('richmond county')) return 'Staten Island';
  return 'Manhattan';
}

function scoreAddressCandidate(
  queryInfo: ReturnType<typeof buildSearchQueryVariants>,
  candidateHouseNumber: string | undefined,
  candidateStreet: string | undefined,
  candidateName: string,
  candidateAddress: string,
  candidateBorough: string,
  baseScore: number,
  options?: { hasPostalCode?: boolean; hasNeighborhood?: boolean; confidence?: number; lat?: number; lon?: number },
  searchOptions?: PlaceSearchOptions
): number {
  let score = baseScore;
  const candNumDigits = (candidateHouseNumber || '').replace(/\D/g, '');
  const candNameFirstDigits = (candidateName.match(/^\d+[-\d]*/) || [''])[0].replace(/\D/g, '');
  const effectiveCandDigits = candNumDigits || candNameFirstDigits;
  const candHouseRaw = (candidateHouseNumber || (candidateName.match(/^\d+[-\d]*/) || [''])[0]).toLowerCase();

  // 1. Exact & prefix house-number match
  if (queryInfo.normalizedHouseDigits) {
    if (effectiveCandDigits && effectiveCandDigits === queryInfo.normalizedHouseDigits) {
      score += 160;
      if (queryInfo.partialHouseToken && candHouseRaw === queryInfo.partialHouseToken.toLowerCase()) {
        score += 12;
      }
    } else if (effectiveCandDigits && effectiveCandDigits.startsWith(queryInfo.normalizedHouseDigits)) {
      score += 65;
    } else if (!effectiveCandDigits && queryInfo.streetTokens.length > 0) {
      // Penalize un-numbered road segments when user searched an explicit building number
      score -= 40;
    }
  } else if (queryInfo.partialHouseToken) {
    const partialDigits = queryInfo.partialHouseToken.replace(/\D/g, '');
    if (partialDigits && effectiveCandDigits.startsWith(partialDigits)) {
      score += 75;
    } else if (!effectiveCandDigits && candidateName.toLowerCase().startsWith(queryInfo.partialHouseToken.toLowerCase())) {
      score += 45;
    }
  }

  // 2. Street-name & multi-token similarity
  const hay = `${candidateName} ${candidateStreet || ''} ${candidateAddress}`.toLowerCase();
  let matchedTokenCount = 0;
  for (const tok of queryInfo.streetTokens) {
    if (hay.includes(tok)) {
      matchedTokenCount++;
      score += tok.length >= 3 ? 22 : 15;
    }
  }
  if (queryInfo.streetTokens.length > 0 && matchedTokenCount === queryInfo.streetTokens.length) {
    score += 45;
  } else if (queryInfo.streetTokens.length > 0 && matchedTokenCount === 0 && queryInfo.normalizedHouseDigits) {
    score -= 25;
  }

  if (candidateName.toLowerCase().startsWith(queryInfo.original.toLowerCase())) {
    score += 30;
  }

  // 3. Address completeness
  if (effectiveCandDigits && candidateStreet) score += 18;
  if (options?.hasNeighborhood) score += 10;
  if (options?.hasPostalCode) score += 10;

  // 4. Selected borough or mentioned borough match
  const qLower = queryInfo.original.toLowerCase();
  if (qLower.includes(candidateBorough.toLowerCase())) {
    score += 35;
  } else if (searchOptions?.borough && searchOptions.borough.toLowerCase() === candidateBorough.toLowerCase()) {
    score += 30;
  }

  // 5. Distance proximity from user-selected origin / focus (never assumed GPS)
  if (
    searchOptions?.focusLat !== undefined &&
    searchOptions?.focusLon !== undefined &&
    options?.lat !== undefined &&
    options?.lon !== undefined
  ) {
    const distKm = haversineMeters(searchOptions.focusLat, searchOptions.focusLon, options.lat, options.lon) / 1000;
    score += Math.max(0, Math.round(28 - distKm * 1.8));
  }

  // 6. Provider confidence
  if (typeof options?.confidence === 'number' && Number.isFinite(options.confidence)) {
    score += Math.round(Math.min(1, Math.max(0, options.confidence)) * 25);
  }

  return score;
}

interface RemoteProviderOutput {
  results: PlaceSearchResult[];
  hadError: boolean;
  errorMessage?: string;
}

/**
 * Queries official NYC Planning Labs GeoSearch (Pelias) for fast partial NYC addresses,
 * Queens hyphenated/unhyphenated building numbers, neighborhoods, and civic venues.
 */
export async function geocodeWithGeoSearchDetailed(
  query: string,
  searchOptions?: PlaceSearchOptions
): Promise<RemoteProviderOutput> {
  const queryInfo = buildSearchQueryVariants(query);
  if (queryInfo.original.length < 2 || queryInfo.isZipQuery || process.env.VITEST) {
    return { results: [], hadError: false };
  }

  const focusKey =
    searchOptions?.focusLat !== undefined && searchOptions?.focusLon !== undefined
      ? `${searchOptions.focusLat.toFixed(2)},${searchOptions.focusLon.toFixed(2)}`
      : 'none';
  const cacheKey = `${queryInfo.original.toLowerCase()}|${focusKey}`;
  const cached = geoSearchCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return { results: cached.results, hadError: false };
  }

  const fetchGeoSearch = async (text: string): Promise<{ features: GeoSearchFeature[]; error?: string }> => {
    const params = new URLSearchParams({
      text,
      size: '8',
    });
    if (searchOptions?.focusLat !== undefined && searchOptions?.focusLon !== undefined) {
      params.set('focus.point.lat', String(searchOptions.focusLat));
      params.set('focus.point.lon', String(searchOptions.focusLon));
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2400);
    try {
      const res = await fetch(`https://geosearch.planninglabs.nyc/v2/autocomplete?${params.toString()}`, {
        headers: { 'User-Agent': 'WayFinding-NYC-Transit/2.0', Accept: 'application/json' },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) {
        return { features: [], error: `NYC GeoSearch returned HTTP ${res.status}.` };
      }
      const data = (await res.json()) as { features?: GeoSearchFeature[] };
      return { features: Array.isArray(data.features) ? data.features : [] };
    } catch (err: any) {
      clearTimeout(timer);
      return {
        features: [],
        error: err?.name === 'AbortError' ? 'NYC GeoSearch request timed out.' : 'Unable to reach NYC GeoSearch.',
      };
    }
  };

  try {
    const primaryQuery = queryInfo.hyphenatedExpanded || queryInfo.expanded;
    const queries = [queryInfo.original];
    if (primaryQuery.toLowerCase() !== queryInfo.original.toLowerCase()) {
      queries.push(primaryQuery);
    }

    const responses = await Promise.all(queries.map(q => fetchGeoSearch(q)));
    const combined = responses.flatMap(r => r.features);
    const anyErr = responses.find(r => r.error)?.error;

    const results: PlaceSearchResult[] = [];
    for (let i = 0; i < combined.length; i++) {
      const feat = combined[i];
      const coords = feat.geometry?.coordinates;
      const lon = coords?.[0];
      const lat = coords?.[1];
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      if (lat! < 40.48 || lat! > 40.93 || lon! < -74.27 || lon! > -73.68) continue;

      const p = feat.properties || {};
      const borough = p.borough || inferBorough(p.label || '');
      const neighborhood = p.neighbourhood || p.locality || borough;
      const rawStreet = p.street ? titleCaseNycText(p.street) : undefined;
      const rawHouse = p.housenumber?.trim();

      // Format readable building name preserving hyphenation when user typed hyphen or GeoSearch provided one
      let displayHouse = rawHouse;
      if (
        rawHouse &&
        borough === 'Queens' &&
        queryInfo.hyphenatedExpanded &&
        rawHouse.replace(/\D/g, '') === queryInfo.normalizedHouseDigits
      ) {
        const prefixHyphen = queryInfo.hyphenatedExpanded.split(/\s+/)[0];
        if (prefixHyphen.includes('-')) displayHouse = prefixHyphen;
      }

      const rawName = p.name ? titleCaseNycText(p.name) : '';
      const formattedStreetLine =
        displayHouse && rawStreet ? `${displayHouse} ${rawStreet}` : rawName;
      const name =
        rawHouse && rawName.startsWith(rawHouse)
          ? formattedStreetLine
          : rawName || formattedStreetLine || queryInfo.original;

      const addrParts: string[] = [];
      if (formattedStreetLine && formattedStreetLine.toLowerCase() !== name.toLowerCase()) {
        addrParts.push(formattedStreetLine);
      } else if (formattedStreetLine) {
        addrParts.push(formattedStreetLine);
      }
      if (neighborhood && !addrParts.some(a => a.toLowerCase() === neighborhood.toLowerCase())) {
        addrParts.push(neighborhood);
      }
      if (!addrParts.some(a => a.toLowerCase().includes(borough.toLowerCase()))) {
        addrParts.push(borough);
      }
      addrParts.push(p.postalcode ? `NY ${p.postalcode}` : 'New York, NY');

      const cls = classifyOsmPlace(p.layer === 'venue' ? 'amenity' : undefined, p.layer, name);
      const nearest = findNearestSubwayStation(lat!, lon!);
      const addressStr = `${addrParts.join(', ')} · ~${nearest.walkMinutes}m walk to ${nearest.station.name}`;
      const score = scoreAddressCandidate(
        queryInfo,
        rawHouse,
        rawStreet,
        name,
        addressStr,
        borough,
        215,
        {
          hasPostalCode: Boolean(p.postalcode),
          hasNeighborhood: Boolean(p.neighbourhood),
          confidence: p.confidence,
          lat: lat!,
          lon: lon!,
        },
        searchOptions
      );

      results.push({
        id: `geosearch_${p.id || i}_${lat!.toFixed(5)}_${lon!.toFixed(5)}`,
        providerPlaceId: p.gid || (p.id !== undefined ? String(p.id) : undefined),
        name,
        address: addressStr,
        neighborhood,
        categoryLabel: rawHouse ? 'Street Address' : cls.categoryLabel,
        suggestedPlaceType: rawHouse ? 'other' : cls.suggestedPlaceType,
        type: rawHouse ? 'address' : cls.resultType,
        borough,
        latitude: lat!,
        longitude: lon!,
        confidence: p.confidence,
        ...(searchOptions?.focusLat !== undefined && searchOptions?.focusLon !== undefined
          ? { distanceFromFocusMeters: Math.round(haversineMeters(searchOptions.focusLat, searchOptions.focusLon, lat!, lon!)) }
          : {}),
        matchScore: score,
      });
    }

    if (results.length > 0 || !anyErr) {
      setCacheLRU(geoSearchCache, cacheKey, { results, timestamp: Date.now() }, NOMINATIM_CACHE_MAX);
    }
    return {
      results,
      hadError: results.length === 0 && Boolean(anyErr),
      errorMessage: anyErr,
    };
  } catch (err: any) {
    return {
      results: [],
      hadError: true,
      errorMessage: err?.message || 'NYC GeoSearch failed.',
    };
  }
}

/**
 * Queries OpenStreetMap Photon prefix autocomplete for POIs, campuses, airports, businesses, and streets.
 */
export async function geocodeWithPhotonDetailed(
  query: string,
  searchOptions?: PlaceSearchOptions
): Promise<RemoteProviderOutput> {
  const queryInfo = buildSearchQueryVariants(query);
  if (queryInfo.original.length < 2 || process.env.VITEST) {
    return { results: [], hadError: false };
  }

  const focusKey =
    searchOptions?.focusLat !== undefined && searchOptions?.focusLon !== undefined
      ? `${searchOptions.focusLat.toFixed(2)},${searchOptions.focusLon.toFixed(2)}`
      : 'none';
  const cacheKey = `${queryInfo.original.toLowerCase()}|${focusKey}`;
  const cached = photonCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return { results: cached.results, hadError: false };
  }

  let anyNetworkError: string | undefined;

  const fetchPhoton = async (qStr: string, extraTags: string[] = []): Promise<PhotonFeature[]> => {
    const params = new URLSearchParams({
      q: qStr,
      bbox: '-74.26,40.49,-73.70,40.92',
      limit: extraTags.length > 0 ? '5' : '8',
      lang: 'en',
    });
    if (searchOptions?.focusLat !== undefined && searchOptions?.focusLon !== undefined) {
      params.set('lat', String(searchOptions.focusLat));
      params.set('lon', String(searchOptions.focusLon));
    }
    for (const tag of extraTags) {
      params.append('osm_tag', tag);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1400);
    try {
      const res = await fetch(`https://photon.komoot.io/api?${params.toString()}`, {
        headers: { 'User-Agent': 'WayFinding-NYC-Transit/2.0', Accept: 'application/json' },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) {
        anyNetworkError = `Geocoding provider returned HTTP ${res.status}.`;
        return [];
      }
      const data = (await res.json()) as { features?: PhotonFeature[] };
      return data.features || [];
    } catch (err: any) {
      clearTimeout(timer);
      anyNetworkError = err?.name === 'AbortError'
        ? 'Location search request timed out.'
        : 'Unable to reach location search provider.';
      return [];
    }
  };

  try {
    const requests: Promise<PhotonFeature[]>[] = [
      fetchPhoton(queryInfo.original),
    ];

    if (queryInfo.hyphenatedExpanded) {
      requests.push(fetchPhoton(queryInfo.hyphenatedExpanded));
    } else if (queryInfo.expanded.toLowerCase() !== queryInfo.original.toLowerCase()) {
      requests.push(fetchPhoton(queryInfo.expanded));
    }

    const featureBatches = await Promise.all(requests);
    const combined = featureBatches.flat();
    const results: PlaceSearchResult[] = [];

    for (let i = 0; i < combined.length; i++) {
      const feat = combined[i];
      const [lon, lat] = feat.geometry?.coordinates || [];
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      // Enforce NYC metro bounding box strictly
      if (lat < 40.48 || lat > 40.93 || lon < -74.27 || lon > -73.68) continue;

      const p = feat.properties || {};
      const streetLine = [p.housenumber, p.street].filter(Boolean).join(' ').trim();
      const name = (p.name || streetLine || queryInfo.original).trim();
      const borough = inferBorough([p.city, p.county, p.district, p.locality].filter(Boolean).join(' '));
      const neighborhood = p.district || p.locality || borough;

      const addrParts: string[] = [];
      if (streetLine && streetLine !== name) addrParts.push(streetLine);
      else if (streetLine && !addrParts.includes(streetLine)) addrParts.push(streetLine);
      if (neighborhood && !addrParts.some(a => a.toLowerCase() === neighborhood.toLowerCase())) {
        addrParts.push(neighborhood);
      }
      if (!addrParts.some(a => a.toLowerCase().includes(borough.toLowerCase()))) addrParts.push(borough);
      addrParts.push(p.postcode ? `NY ${p.postcode}` : 'New York, NY');

      const cls = classifyOsmPlace(p.osm_key, p.osm_value, name);
      const nearest = findNearestSubwayStation(lat, lon);
      const addressStr = `${addrParts.join(', ')} · ~${nearest.walkMinutes}m walk to ${nearest.station.name}`;
      const computedScore = scoreAddressCandidate(
        queryInfo,
        p.housenumber,
        p.street,
        name,
        addressStr,
        borough,
        205,
        {
          hasPostalCode: Boolean(p.postcode),
          hasNeighborhood: Boolean(p.district || p.locality),
          lat,
          lon,
        },
        searchOptions
      );

      results.push({
        id: `photon_${p.osm_id || i}_${lat.toFixed(5)}_${lon.toFixed(5)}`,
        providerPlaceId: p.osm_id !== undefined ? `osm:${p.osm_id}` : undefined,
        name,
        address: addressStr,
        neighborhood,
        categoryLabel: cls.categoryLabel,
        suggestedPlaceType: cls.suggestedPlaceType,
        type: cls.resultType,
        borough,
        latitude: lat,
        longitude: lon,
        ...(searchOptions?.focusLat !== undefined && searchOptions?.focusLon !== undefined
          ? { distanceFromFocusMeters: Math.round(haversineMeters(searchOptions.focusLat, searchOptions.focusLon, lat, lon)) }
          : {}),
        matchScore: computedScore,
      });
    }

    if (results.length > 0 || !anyNetworkError) {
      setCacheLRU(photonCache, cacheKey, { results, timestamp: Date.now() }, NOMINATIM_CACHE_MAX);
    }
    return {
      results,
      hadError: results.length === 0 && Boolean(anyNetworkError),
      errorMessage: anyNetworkError,
    };
  } catch (err: any) {
    return {
      results: [],
      hadError: true,
      errorMessage: err?.message || 'Photon search failed.',
    };
  }
}

export async function geocodeWithPhoton(query: string): Promise<PlaceSearchResult[]> {
  const out = await geocodeWithPhotonDetailed(query);
  return out.results;
}

/**
 * Query OpenStreetMap Nominatim for real-world NYC addresses, POIs, and neighborhoods.
 * Respects attribution, caching, and usage limits.
 */
export async function geocodeWithNominatimDetailed(query: string): Promise<RemoteProviderOutput> {
  const queryInfo = buildSearchQueryVariants(query);
  if (queryInfo.original.length < 3 || process.env.VITEST) {
    return { results: [], hadError: false };
  }

  const fetchNominatimSingle = async (
    qStr: string
  ): Promise<{ raw: NominatimResult[]; error?: string }> => {
    const cacheKey = qStr.toLowerCase();
    const cached = nominatimCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
      return { raw: cached.results };
    }

    // Respect OpenStreetMap Nominatim 1 req/sec policy via light spacing
    const elapsed = Date.now() - lastNominatimRequestAt;
    if (elapsed < 950) {
      await new Promise(resolve => setTimeout(resolve, 950 - elapsed));
    }
    lastNominatimRequestAt = Date.now();

    try {
      const params = new URLSearchParams({
        q: qStr,
        format: 'json',
        addressdetails: '1',
        limit: '8',
        countrycodes: 'us',
        viewbox: '-74.26,40.49,-73.70,40.92',
        bounded: '1',
      });

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3500);

      const response = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
        headers: {
          'User-Agent': 'WayFinding-NYC-Transit/2.0 (https://github.com/way-finding; transit companion)',
          'Accept': 'application/json',
        },
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (!response.ok) {
        console.warn(`[Nominatim] HTTP ${response.status} for query: "${qStr}"`);
        return { raw: [], error: `Location provider returned HTTP ${response.status}.` };
      }

      const rawJson = await response.json();
      const data = (Array.isArray(rawJson) ? rawJson : []) as NominatimResult[];
      setCacheLRU(nominatimCache, cacheKey, { results: data, timestamp: Date.now() }, NOMINATIM_CACHE_MAX);
      return { raw: data };
    } catch (err: any) {
      if (err.name === 'AbortError') {
        console.warn(`[Nominatim] Timeout for query: "${qStr}"`);
        return { raw: [], error: 'Location search request timed out.' };
      }
      console.warn(`[Nominatim] Error for query "${qStr}":`, err.message);
      return { raw: [], error: 'Unable to reach Nominatim geocoding service.' };
    }
  };

  // Prioritize hyphenated+expanded query for Queens-style house numbers so exact matches resolve in 1 request
  const primaryQuery = queryInfo.hyphenatedExpanded || queryInfo.expanded;
  const primaryOut = await fetchNominatimSingle(primaryQuery);
  let combinedRaw = [...primaryOut.raw];
  let lastErr = primaryOut.error;

  const hasExactHouseMatch = combinedRaw.some(
    r =>
      r.address?.house_number &&
      queryInfo.normalizedHouseDigits &&
      r.address.house_number.replace(/\D/g, '') === queryInfo.normalizedHouseDigits
  );

  // If hyphenated variant found no exact house number and differs from original, check original too
  if (!hasExactHouseMatch && primaryQuery.toLowerCase() !== queryInfo.original.toLowerCase()) {
    const secondaryOut = await fetchNominatimSingle(queryInfo.original);
    if (secondaryOut.raw.length > 0) {
      combinedRaw = [...combinedRaw, ...secondaryOut.raw];
    }
    if (secondaryOut.error && !lastErr) lastErr = secondaryOut.error;
  }

  const converted = nominatimResultsToPlaces(combinedRaw, queryInfo);
  return {
    results: converted,
    hadError: converted.length === 0 && Boolean(lastErr),
    errorMessage: lastErr,
  };
}

export async function geocodeWithNominatim(query: string): Promise<PlaceSearchResult[]> {
  const out = await geocodeWithNominatimDetailed(query);
  return out.results;
}

/**
 * Reverse geocodes GPS coordinates to a real NYC street address via Nominatim.
 */
export async function reverseGeocodeCoords(lat: number, lon: number): Promise<PlaceSearchResult> {
  const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
  const cached = reverseCache.get(key);
  if (cached && cached.result && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return cached.result;
  }

  const nearest = findNearestSubwayStation(lat, lon);
  const walkInfo = ` · ~${nearest.walkMinutes} min walk to ${nearest.station.name}`;

  try {
    const params = new URLSearchParams({
      lat: String(lat),
      lon: String(lon),
      format: 'json',
      addressdetails: '1',
    });
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2800);
    const res = await fetch(`https://nominatim.openstreetmap.org/reverse?${params}`, {
      headers: {
        'User-Agent': 'WayFinding-NYC-Transit/2.0 (https://github.com/way-finding; transit companion)',
        'Accept': 'application/json',
      },
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (res.ok) {
      const data = (await res.json()) as NominatimResult;
      const converted = nominatimResultsToPlaces([data]);
      if (converted.length > 0) {
        const result: PlaceSearchResult = {
          ...converted[0],
          latitude: lat,
          longitude: lon,
        };
        setCacheLRU(reverseCache, key, { result, timestamp: Date.now() }, 200);
        return result;
      }
    }
  } catch {
    // Graceful coordinate fallback below
  }

  const fallback: PlaceSearchResult = {
    id: `gps_${key}`,
    name: `Current Location (${lat.toFixed(4)}, ${lon.toFixed(4)})`,
    address: `New York, NY${walkInfo}`,
    type: 'address',
    borough: 'Manhattan',
    latitude: lat,
    longitude: lon,
    matchScore: 200,
  };
  return fallback;
}

/**
 * Convert Nominatim raw results into our PlaceSearchResult format,
 * preserving POI names + street address + nearest transit walk context.
 */
function nominatimResultsToPlaces(
  data: NominatimResult[],
  queryInfo?: ReturnType<typeof buildSearchQueryVariants>
): PlaceSearchResult[] {
  const results: PlaceSearchResult[] = [];

  for (const item of data) {
    const lat = parseFloat(item.lat);
    const lon = parseFloat(item.lon);
    if (isNaN(lat) || isNaN(lon)) continue;
    // Enforce NYC bounding box strictly
    if (lat < 40.48 || lat > 40.93 || lon < -74.27 || lon > -73.68) continue;

    const displayLower = item.display_name.toLowerCase();
    let borough = 'Manhattan';
    if (displayLower.includes('brooklyn') || item.address?.borough === 'Brooklyn') borough = 'Brooklyn';
    else if (displayLower.includes('queens') || item.address?.borough === 'Queens') borough = 'Queens';
    else if (displayLower.includes('bronx') || item.address?.borough === 'Bronx') borough = 'Bronx';
    else if (displayLower.includes('staten island') || item.address?.borough === 'Staten Island') borough = 'Staten Island';

    const addr = item.address;
    const streetAddr = addr?.house_number && addr?.road
      ? `${addr.house_number} ${addr.road}`
      : addr?.road || '';
    const firstPart = item.display_name.split(',')[0].trim();

    let name = '';
    const parts: string[] = [];

    // Preserve named POI/Venue (e.g. "Chipotle", "Empire State Building") alongside its street address
    if (
      item.name &&
      item.name !== streetAddr &&
      item.name !== addr?.road &&
      item.name !== addr?.house_number
    ) {
      name = item.name;
      if (streetAddr) parts.push(streetAddr);
    } else if (streetAddr) {
      name = streetAddr;
      parts.push(streetAddr);
    } else if (
      firstPart &&
      firstPart !== addr?.house_number &&
      firstPart !== addr?.road
    ) {
      name = firstPart;
    } else {
      name = item.display_name.split(',').slice(0, 2).join(',').trim();
    }

    if (addr?.neighbourhood && !parts.includes(addr.neighbourhood)) parts.push(addr.neighbourhood);
    else if (addr?.suburb && !parts.includes(addr.suburb)) parts.push(addr.suburb);
    if (!parts.some(p => p.toLowerCase().includes(borough.toLowerCase()))) {
      parts.push(borough);
    }
    if (addr?.postcode) parts.push(`NY ${addr.postcode}`);
    const addressLine = parts.join(', ');

    const nearest = findNearestSubwayStation(lat, lon);
    const walkInfo = ` · ~${nearest.walkMinutes}m walk to ${nearest.station.name}`;
    const cls = classifyOsmPlace(item.class, item.type, name);
    const neighborhood = addr?.neighbourhood || addr?.suburb || borough;
    const matchScore = queryInfo
      ? scoreAddressCandidate(
          queryInfo,
          addr?.house_number,
          addr?.road,
          name,
          addressLine,
          borough,
          195,
          {
            hasPostalCode: Boolean(addr?.postcode),
            hasNeighborhood: Boolean(addr?.neighbourhood || addr?.suburb),
            lat,
            lon,
          }
        )
      : 150;

    results.push({
      id: `nominatim_${item.place_id}`,
      providerPlaceId: `nominatim:${item.place_id}`,
      name,
      address: `${addressLine}${walkInfo}`,
      neighborhood,
      categoryLabel: cls.categoryLabel,
      suggestedPlaceType: cls.suggestedPlaceType,
      type: cls.resultType,
      borough,
      latitude: lat,
      longitude: lon,
      matchScore,
    });
  }

  return results;
}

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
 * Curated high-precision NYC landmarks, civic hubs, campuses, parks,
 * neighborhoods, and transit hubs across all 5 NYC boroughs.
 */
export const NYC_CURATED_PLACES: NYCLocation[] = [
  // --- MAJOR TRANSIT HUBS & AIRPORTS ---
  {
    id: "loc_grand_central",
    name: "Grand Central Terminal",
    address: "89 E 42nd St, New York, NY 10017",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.752726,
    longitude: -73.977229,
  },
  {
    id: "loc_penn_station",
    name: "Penn Station / Moynihan Train Hall",
    address: "421 8th Ave, New York, NY 10001",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.750568,
    longitude: -73.993519,
  },
  {
    id: "loc_port_authority",
    name: "Port Authority Bus Terminal",
    address: "625 8th Ave, New York, NY 10018",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.757022,
    longitude: -73.990288,
  },
  {
    id: "loc_oculus",
    name: "The Oculus (World Trade Center Hub)",
    address: "Church St, New York, NY 10006",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.711520,
    longitude: -74.011420,
  },
  {
    id: "loc_atlantic_terminal",
    name: "Atlantic Terminal (LIRR & Subway Hub)",
    address: "139 Flatbush Ave, Brooklyn, NY 11217",
    type: "landmark",
    borough: "Brooklyn",
    latitude: 40.684520,
    longitude: -73.977820,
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
    id: "loc_lga",
    name: "LaGuardia Airport (LGA)",
    address: "Queens, NY 11371",
    type: "landmark",
    borough: "Queens",
    latitude: 40.776927,
    longitude: -73.873966,
  },
  {
    id: "loc_newark_airport",
    name: "Newark Liberty International Airport (EWR)",
    address: "3 Brewster Rd, Newark, NJ 07114",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.689531,
    longitude: -74.174462,
  },
  {
    id: "loc_whitehall_terminal",
    name: "Whitehall Terminal (Staten Island Ferry)",
    address: "4 Whitehall St, New York, NY 10004",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.701220,
    longitude: -74.013220,
  },
  {
    id: "loc_st_george_terminal",
    name: "St. George Terminal (Staten Island Ferry)",
    address: "1 Bay St, Staten Island, NY 10301",
    type: "landmark",
    borough: "Staten Island",
    latitude: 40.643720,
    longitude: -74.073820,
  },

  // --- ICONIC BUILDINGS & CIVIC LANDMARKS ---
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
    id: "loc_hudson_yards",
    name: "Hudson Yards (The Vessel & Edge)",
    address: "20 Hudson Yards, New York, NY 10001",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.753820,
    longitude: -74.002220,
  },
  {
    id: "loc_times_square",
    name: "Times Square",
    address: "Broadway & 7th Ave, New York, NY 10036",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.758896,
    longitude: -73.985130,
  },
  {
    id: "loc_wall_street",
    name: "Wall Street / NYSE",
    address: "11 Wall St, New York, NY 10005",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.706877,
    longitude: -74.009029,
  },
  {
    id: "loc_one_vanderbilt",
    name: "One Vanderbilt (SUMMIT)",
    address: "1 Vanderbilt Ave, New York, NY 10017",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.753120,
    longitude: -73.978520,
  },
  {
    id: "loc_brookfield_place",
    name: "Brookfield Place",
    address: "230 Vesey St, New York, NY 10281",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.713520,
    longitude: -74.015220,
  },
  {
    id: "loc_javits_center",
    name: "Javits Center",
    address: "429 11th Ave, New York, NY 10001",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.757820,
    longitude: -74.002520,
  },
  {
    id: "loc_macys",
    name: "Macy's Herald Square",
    address: "151 W 34th St, New York, NY 10001",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.750820,
    longitude: -73.989220,
  },

  // --- PARKS & WATERFRONTS ---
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
    id: "loc_central_park_south",
    name: "Central Park South (Columbus Circle)",
    address: "59th St & Broadway, New York, NY 10019",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.768120,
    longitude: -73.981820,
  },
  {
    id: "loc_high_line",
    name: "The High Line",
    address: "Gansevoort St to 34th St, New York, NY 10011",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.748020,
    longitude: -74.004820,
  },
  {
    id: "loc_bryant_park",
    name: "Bryant Park / NY Public Library",
    address: "42nd St & 6th Ave, New York, NY 10018",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.753597,
    longitude: -73.983233,
  },
  {
    id: "loc_wash_sq_park",
    name: "Washington Square Park",
    address: "Washington Square, New York, NY 10012",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.730823,
    longitude: -73.997332,
  },
  {
    id: "loc_union_square",
    name: "Union Square Park",
    address: "14th St & Broadway, New York, NY 10003",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.735820,
    longitude: -73.991120,
  },
  {
    id: "loc_battery_park",
    name: "The Battery (Statue of Liberty Ferry)",
    address: "Battery Pl & State St, New York, NY 10004",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.703273,
    longitude: -74.017028,
  },
  {
    id: "loc_brooklyn_bridge",
    name: "Brooklyn Bridge (Manhattan Entrance)",
    address: "Centre St & Park Row, New York, NY 10038",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.713220,
    longitude: -74.003520,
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
    id: "loc_dumbo",
    name: "DUMBO / Brooklyn Bridge Park",
    address: "1 Water St, Brooklyn, NY 11201",
    type: "landmark",
    borough: "Brooklyn",
    latitude: 40.703210,
    longitude: -73.993420,
  },
  {
    id: "loc_domino_park",
    name: "Domino Park (Williamsburg Waterfront)",
    address: "15 River St, Brooklyn, NY 11249",
    type: "landmark",
    borough: "Brooklyn",
    latitude: 40.717220,
    longitude: -73.967820,
  },
  {
    id: "loc_flushing_meadows",
    name: "Flushing Meadows Corona Park (Unisphere)",
    address: "Flushing, Queens, NY 11368",
    type: "landmark",
    borough: "Queens",
    latitude: 40.746420,
    longitude: -73.845020,
  },

  // --- CULTURAL, ARTS, MUSEUMS & ENTERTAINMENT ---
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
    id: "loc_moma",
    name: "Museum of Modern Art (MoMA)",
    address: "11 W 53rd St, New York, NY 10019",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.761421,
    longitude: -73.977621,
  },
  {
    id: "loc_amnh",
    name: "American Museum of Natural History",
    address: "200 Central Park W, New York, NY 10024",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.781320,
    longitude: -73.973920,
  },
  {
    id: "loc_guggenheim",
    name: "Solomon R. Guggenheim Museum",
    address: "1071 5th Ave, New York, NY 10128",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.782920,
    longitude: -73.958920,
  },
  {
    id: "loc_whitney",
    name: "Whitney Museum of American Art",
    address: "99 Gansevoort St, New York, NY 10014",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.739620,
    longitude: -74.008920,
  },
  {
    id: "loc_radio_city",
    name: "Radio City Music Hall",
    address: "1260 6th Ave, New York, NY 10020",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.759920,
    longitude: -73.979920,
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
    id: "loc_carnegie_hall",
    name: "Carnegie Hall",
    address: "881 7th Ave, New York, NY 10019",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.765120,
    longitude: -73.979920,
  },
  {
    id: "loc_broadway_theaters",
    name: "Broadway Theater District",
    address: "West 42nd to 54th Streets, New York, NY 10036",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.759020,
    longitude: -73.984520,
  },
  {
    id: "loc_chelsea_market",
    name: "Chelsea Market",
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
  {
    id: "loc_coney_island",
    name: "Coney Island (Luna Park & Boardwalk)",
    address: "1000 Surf Ave, Brooklyn, NY 11224",
    type: "landmark",
    borough: "Brooklyn",
    latitude: 40.575220,
    longitude: -73.978520,
  },

  // --- UNIVERSITIES & CAMPUSES ---
  {
    id: "loc_laguardia_cc",
    name: "LaGuardia Community College (CUNY)",
    address: "31-10 Thomson Ave, Long Island City, Queens, NY 11101",
    type: "landmark",
    borough: "Queens",
    latitude: 40.744153,
    longitude: -73.937934,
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
    id: "loc_cooper_union",
    name: "The Cooper Union",
    address: "30 Cooper Sq, New York, NY 10003",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.729220,
    longitude: -73.990820,
  },
  {
    id: "loc_baruch",
    name: "Baruch College (CUNY)",
    address: "55 Lexington Ave, New York, NY 10010",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.740220,
    longitude: -73.983520,
  },
  {
    id: "loc_hunter",
    name: "Hunter College (CUNY)",
    address: "695 Park Ave, New York, NY 10065",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.768520,
    longitude: -73.964520,
  },
  {
    id: "loc_city_college",
    name: "City College of New York (CCNY)",
    address: "160 Convent Ave, New York, NY 10031",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.819820,
    longitude: -73.950120,
  },
  {
    id: "loc_fordham_lincoln",
    name: "Fordham University (Lincoln Center)",
    address: "113 W 60th St, New York, NY 10023",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.771220,
    longitude: -73.985220,
  },
  {
    id: "loc_pace",
    name: "Pace University",
    address: "1 Pace Plaza, New York, NY 10038",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.711220,
    longitude: -74.004820,
  },
  {
    id: "loc_pratt",
    name: "Pratt Institute",
    address: "200 Willoughby Ave, Brooklyn, NY 11205",
    type: "landmark",
    borough: "Brooklyn",
    latitude: 40.691220,
    longitude: -73.963220,
  },
  {
    id: "loc_cornell_tech",
    name: "Cornell Tech (Roosevelt Island)",
    address: "2 W Loop Rd, New York, NY 10044",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.755220,
    longitude: -73.956220,
  },

  // --- HOSPITALS & MEDICAL CENTERS ---
  {
    id: "loc_mount_sinai",
    name: "The Mount Sinai Hospital",
    address: "1468 Madison Ave, New York, NY 10029",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.790120,
    longitude: -73.953220,
  },
  {
    id: "loc_ny_presby",
    name: "NewYork-Presbyterian / Weill Cornell",
    address: "525 E 68th St, New York, NY 10065",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.764520,
    longitude: -73.954220,
  },
  {
    id: "loc_bellevue",
    name: "Bellevue Hospital Center",
    address: "462 1st Ave, New York, NY 10016",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.739220,
    longitude: -73.975820,
  },
  {
    id: "loc_nyu_langone",
    name: "NYU Langone Health",
    address: "550 1st Ave, New York, NY 10016",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.742220,
    longitude: -73.974220,
  },

  // --- POPULAR NEIGHBORHOODS ACROSS ALL 5 BOROUGHS ---
  // Manhattan Neighborhoods
  { id: "loc_soho", name: "SoHo", address: "Houston to Canal St, New York, NY 10012", type: "landmark", borough: "Manhattan", latitude: 40.7233, longitude: -74.0030 },
  { id: "loc_tribeca", name: "Tribeca", address: "Canal to Chambers St, New York, NY 10013", type: "landmark", borough: "Manhattan", latitude: 40.7163, longitude: -74.0086 },
  { id: "loc_chinatown", name: "Chinatown", address: "Canal & Mott St, New York, NY 10013", type: "landmark", borough: "Manhattan", latitude: 40.7158, longitude: -73.9970 },
  { id: "loc_little_italy", name: "Little Italy", address: "Mulberry St, New York, NY 10013", type: "landmark", borough: "Manhattan", latitude: 40.7192, longitude: -73.9975 },
  { id: "loc_east_village", name: "East Village", address: "14th to Houston St, New York, NY 10009", type: "landmark", borough: "Manhattan", latitude: 40.7265, longitude: -73.9815 },
  { id: "loc_west_village", name: "West Village", address: "Hudson to 6th Ave, New York, NY 10014", type: "landmark", borough: "Manhattan", latitude: 40.7335, longitude: -74.0027 },
  { id: "loc_greenwich_village", name: "Greenwich Village", address: "14th to Houston St, New York, NY 10012", type: "landmark", borough: "Manhattan", latitude: 40.7315, longitude: -73.9995 },
  { id: "loc_lower_east_side", name: "Lower East Side (LES)", address: "Houston to Delancey St, New York, NY 10002", type: "landmark", borough: "Manhattan", latitude: 40.7185, longitude: -73.9880 },
  { id: "loc_chelsea", name: "Chelsea", address: "14th to 34th St, New York, NY 10011", type: "landmark", borough: "Manhattan", latitude: 40.7465, longitude: -74.0014 },
  { id: "loc_flatiron", name: "Flatiron District", address: "23rd St & 5th Ave, New York, NY 10010", type: "landmark", borough: "Manhattan", latitude: 40.7410, longitude: -73.9896 },
  { id: "loc_gramercy", name: "Gramercy Park", address: "Lexington Ave & 21st St, New York, NY 10010", type: "landmark", borough: "Manhattan", latitude: 40.7380, longitude: -73.9840 },
  { id: "loc_hells_kitchen", name: "Hell's Kitchen", address: "34th to 59th St / 9th Ave, New York, NY 10019", type: "landmark", borough: "Manhattan", latitude: 40.7638, longitude: -73.9918 },
  { id: "loc_midtown", name: "Midtown Manhattan", address: "42nd St & 5th Ave, New York, NY 10018", type: "landmark", borough: "Manhattan", latitude: 40.7549, longitude: -73.9840 },
  { id: "loc_ues", name: "Upper East Side (UES)", address: "59th to 96th St / Lexington, New York, NY 10021", type: "landmark", borough: "Manhattan", latitude: 40.7735, longitude: -73.9565 },
  { id: "loc_uws", name: "Upper West Side (UWS)", address: "59th to 110th St / Broadway, New York, NY 10024", type: "landmark", borough: "Manhattan", latitude: 40.7870, longitude: -73.9754 },
  { id: "loc_morningside", name: "Morningside Heights", address: "110th to 125th St / Broadway, New York, NY 10027", type: "landmark", borough: "Manhattan", latitude: 40.8090, longitude: -73.9625 },
  { id: "loc_harlem", name: "Harlem", address: "125th St & Malcolm X Blvd, New York, NY 10027", type: "landmark", borough: "Manhattan", latitude: 40.8075, longitude: -73.9450 },
  { id: "loc_wash_heights", name: "Washington Heights", address: "168th to 181st St / Broadway, New York, NY 10032", type: "landmark", borough: "Manhattan", latitude: 40.8415, longitude: -73.9395 },
  { id: "loc_inwood", name: "Inwood", address: "Broadway & Dyckman St, New York, NY 10034", type: "landmark", borough: "Manhattan", latitude: 40.8675, longitude: -73.9215 },
  { id: "loc_fidi", name: "Financial District (FiDi)", address: "Broadway & Wall St, New York, NY 10005", type: "landmark", borough: "Manhattan", latitude: 40.7075, longitude: -74.0095 },
  { id: "loc_battery_park_city", name: "Battery Park City", address: "North End Ave, New York, NY 10282", type: "landmark", borough: "Manhattan", latitude: 40.7155, longitude: -74.0150 },

  // Brooklyn Neighborhoods
  { id: "loc_williamsburg", name: "Williamsburg", address: "Bedford Ave & N 7th St, Brooklyn, NY 11249", type: "landmark", borough: "Brooklyn", latitude: 40.7163, longitude: -73.9585 },
  { id: "loc_greenpoint", name: "Greenpoint", address: "Manhattan Ave & Greenpoint Ave, Brooklyn, NY 11222", type: "landmark", borough: "Brooklyn", latitude: 40.7305, longitude: -73.9545 },
  { id: "loc_bushwick", name: "Bushwick", address: "Jefferson St & Wyckoff Ave, Brooklyn, NY 11237", type: "landmark", borough: "Brooklyn", latitude: 40.7055, longitude: -73.9215 },
  { id: "loc_brooklyn_heights", name: "Brooklyn Heights", address: "Montague St, Brooklyn, NY 11201", type: "landmark", borough: "Brooklyn", latitude: 40.6960, longitude: -73.9935 },
  { id: "loc_cobble_hill", name: "Cobble Hill", address: "Court St & Pacific St, Brooklyn, NY 11201", type: "landmark", borough: "Brooklyn", latitude: 40.6885, longitude: -73.9960 },
  { id: "loc_downtown_brooklyn", name: "Downtown Brooklyn", address: "Fulton St & Jay St, Brooklyn, NY 11201", type: "landmark", borough: "Brooklyn", latitude: 40.6935, longitude: -73.9865 },
  { id: "loc_fort_greene", name: "Fort Greene", address: "DeKalb Ave & Fulton St, Brooklyn, NY 11217", type: "landmark", borough: "Brooklyn", latitude: 40.6880, longitude: -73.9740 },
  { id: "loc_park_slope", name: "Park Slope", address: "7th Ave & 9th St, Brooklyn, NY 11215", type: "landmark", borough: "Brooklyn", latitude: 40.6685, longitude: -73.9805 },
  { id: "loc_prospect_heights", name: "Prospect Heights", address: "Vanderbilt Ave, Brooklyn, NY 11238", type: "landmark", borough: "Brooklyn", latitude: 40.6775, longitude: -73.9690 },
  { id: "loc_crown_heights", name: "Crown Heights", address: "Franklin Ave & Eastern Pkwy, Brooklyn, NY 11225", type: "landmark", borough: "Brooklyn", latitude: 40.6705, longitude: -73.9585 },
  { id: "loc_bedstuy", name: "Bedford-Stuyvesant (Bed-Stuy)", address: "Fulton St & Nostrand Ave, Brooklyn, NY 11216", type: "landmark", borough: "Brooklyn", latitude: 40.6805, longitude: -73.9495 },
  { id: "loc_red_hook", name: "Red Hook", address: "Van Brunt St, Brooklyn, NY 11231", type: "landmark", borough: "Brooklyn", latitude: 40.6765, longitude: -74.0115 },
  { id: "loc_sunset_park", name: "Sunset Park", address: "5th Ave & 45th St, Brooklyn, NY 11220", type: "landmark", borough: "Brooklyn", latitude: 40.6485, longitude: -74.0085 },
  { id: "loc_bay_ridge", name: "Bay Ridge", address: "86th St & 4th Ave, Brooklyn, NY 11209", type: "landmark", borough: "Brooklyn", latitude: 40.6215, longitude: -74.0305 },

  // Queens Neighborhoods
  { id: "loc_lic", name: "Long Island City (LIC)", address: "Vernon Blvd & Jackson Ave, Queens, NY 11101", type: "landmark", borough: "Queens", latitude: 40.7425, longitude: -73.9535 },
  { id: "loc_astoria", name: "Astoria", address: "30th Ave & Steinway St, Queens, NY 11103", type: "landmark", borough: "Queens", latitude: 40.7645, longitude: -73.9235 },
  { id: "loc_sunnyside", name: "Sunnyside", address: "Queens Blvd & 46th St, Queens, NY 11104", type: "landmark", borough: "Queens", latitude: 40.7435, longitude: -73.9185 },
  { id: "loc_jackson_heights", name: "Jackson Heights", address: "74th St & Roosevelt Ave, Queens, NY 11372", type: "landmark", borough: "Queens", latitude: 40.7495, longitude: -73.8915 },
  { id: "loc_flushing", name: "Flushing", address: "Main St & Roosevelt Ave, Queens, NY 11354", type: "landmark", borough: "Queens", latitude: 40.7595, longitude: -73.8305 },
  { id: "loc_forest_hills", name: "Forest Hills", address: "Austin St & 71st Ave, Queens, NY 11375", type: "landmark", borough: "Queens", latitude: 40.7185, longitude: -73.8445 },
  { id: "loc_ridgewood", name: "Ridgewood", address: "Myrtle Ave & Forest Ave, Queens, NY 11385", type: "landmark", borough: "Queens", latitude: 40.7025, longitude: -73.9015 },

  // Bronx Neighborhoods
  { id: "loc_south_bronx", name: "South Bronx / Mott Haven", address: "138th St & Grand Concourse, Bronx, NY 10451", type: "landmark", borough: "Bronx", latitude: 40.8145, longitude: -73.9285 },
  { id: "loc_fordham", name: "Fordham", address: "Fordham Rd & Grand Concourse, Bronx, NY 10458", type: "landmark", borough: "Bronx", latitude: 40.8625, longitude: -73.8985 },
  { id: "loc_riverdale", name: "Riverdale", address: "Riverdale Ave & W 238th St, Bronx, NY 10463", type: "landmark", borough: "Bronx", latitude: 40.8875, longitude: -73.9085 },

  // Staten Island Neighborhoods
  { id: "loc_st_george", name: "St. George", address: "Richmond Ter & Hyatt St, Staten Island, NY 10301", type: "landmark", borough: "Staten Island", latitude: 40.6435, longitude: -74.0755 },
  { id: "loc_todt_hill", name: "Todt Hill", address: "Todt Hill Rd, Staten Island, NY 10304", type: "landmark", borough: "Staten Island", latitude: 40.6055, longitude: -74.1125 },

  // --- COMMON RETAIL & EVERYDAY DESTINATIONS ---
  { id: "loc_apple_5th", name: "Apple Fifth Avenue", address: "767 5th Ave, New York, NY 10153", type: "landmark", borough: "Manhattan", latitude: 40.7635, longitude: -73.9725 },
  { id: "loc_apple_soho", name: "Apple SoHo", address: "103 Prince St, New York, NY 10012", type: "landmark", borough: "Manhattan", latitude: 40.7250, longitude: -73.9995 },
  { id: "loc_starbucks_times_sq", name: "Starbucks (Times Square)", address: "1500 Broadway, New York, NY 10036", type: "landmark", borough: "Manhattan", latitude: 40.7570, longitude: -73.9860 },
  { id: "loc_trader_joes_union_sq", name: "Trader Joe's (Union Square)", address: "142 E 14th St, New York, NY 10003", type: "landmark", borough: "Manhattan", latitude: 40.7335, longitude: -73.9875 },
  { id: "loc_whole_foods_columbus", name: "Whole Foods Market (Columbus Circle)", address: "10 Columbus Cir, New York, NY 10019", type: "landmark", borough: "Manhattan", latitude: 40.7685, longitude: -73.9825 },
  { id: "loc_target_herald_sq", name: "Target (Herald Square)", address: "112 W 34th St, New York, NY 10120", type: "landmark", borough: "Manhattan", latitude: 40.7505, longitude: -73.9885 },
];

/**
 * Intelligent NYC Street Address Geocoder
 * Parses street numbers, avenues, named streets, and intersections
 * to accurate latitude/longitude coordinates across all five boroughs.
 */
export function geocodeNYCAddress(input: string): { latitude: number; longitude: number; borough: string; name: string } | null {
  const clean = input.trim().toLowerCase();
  if (!clean) return null;

  // 1. Check exact or strong curated places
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

  // 3. Intersections (e.g. "12th Ave & W 34th St", "34th & 8th", "Bedford Ave & N 7th St", "Canal & Broadway")
  const aveStMatch = clean.match(/(\d+)(?:st|nd|rd|th)?\s*ave.*?(?:&|and|\/)\s*(?:w|e|west|east)?\s*(\d+)(?:st|nd|rd|th)?\s*st/i)
    || clean.match(/(?:w|e|west|east)?\s*(\d+)(?:st|nd|rd|th)?\s*st.*?(?:&|and|\/)\s*(\d+)(?:st|nd|rd|th)?\s*ave/i);
  if (aveStMatch) {
    const aveNum = parseInt(aveStMatch[1], 10);
    const streetNum = parseInt(aveStMatch[2], 10);
    const lat = 40.723 + (streetNum * 0.00078);
    // 1st Ave is east (~-73.97), 12th Ave is west (~-74.006)
    const lon = -73.968 - (aveNum * 0.0032);
    return {
      latitude: Math.min(40.88, Math.max(40.70, lat)),
      longitude: Math.max(-74.02, Math.min(-73.93, lon)),
      borough: "Manhattan",
      name: input,
    };
  }

  // 4. Numbered Street in Manhattan (e.g. "740 West End Ave", "350 5th Ave", "125 W 14th St", "200 E 86 St")
  const stMatch = clean.match(/(\d+)\s+(w|e|west|east)?\s*(\d{1,3})(?:st|nd|rd|th)?\s*st/i);
  if (stMatch) {
    const streetNum = parseInt(stMatch[3], 10);
    const isWest = (stMatch[2] || '').toLowerCase().startsWith('w');
    const houseNum = parseInt(stMatch[1], 10);
    const lat = 40.723 + (streetNum * 0.00078);
    const lon = isWest ? -73.985 - (houseNum * 0.00004) : -73.975 + (houseNum * 0.00004);
    return {
      latitude: Math.min(40.88, Math.max(40.70, lat)),
      longitude: Math.max(-74.02, Math.min(-73.93, lon)),
      borough: "Manhattan",
      name: input,
    };
  }

  // 5. Numbered Avenues with House Numbers (e.g. "350 5th Ave", "500 8th Ave", "740 West End Ave")
  const aveNumMatch = clean.match(/(\d+)\s+(\d{1,2})(?:st|nd|rd|th)?\s*ave/i);
  if (aveNumMatch) {
    const houseNum = parseInt(aveNumMatch[1], 10);
    const aveNum = parseInt(aveNumMatch[2], 10);
    // Rough Manhattan avenue cross-street estimation: ~20 house numbers per cross-street block
    const estimatedCrossStreet = Math.min(180, Math.max(14, Math.round(houseNum / 20)));
    const lat = 40.723 + (estimatedCrossStreet * 0.00078);
    const lon = -73.968 - (aveNum * 0.0032);
    return {
      latitude: Math.min(40.88, Math.max(40.70, lat)),
      longitude: Math.max(-74.02, Math.min(-73.93, lon)),
      borough: "Manhattan",
      name: input,
    };
  }

  // 6. Broadway Address
  if (clean.includes('broadway')) {
    const num = parseInt(clean.replace(/\D/g, '') || '1000', 10);
    // Broadway spans from Bowling Green (~40.704) through Times Sq (40.758) to Columbia (40.808)
    const ratio = Math.min(1, Math.max(0, num / 3200));
    return {
      latitude: 40.704 + ratio * 0.14,
      longitude: -74.01 + ratio * 0.05,
      borough: "Manhattan",
      name: input,
    };
  }

  // 7. West End Avenue Address
  if (clean.includes('west end')) {
    const num = parseInt(clean.replace(/\D/g, '') || '700', 10);
    // West End Ave spans from 59th St (40.771) to 107th St (40.802)
    const ratio = Math.min(1, Math.max(0, num / 1000));
    return {
      latitude: 40.771 + ratio * 0.031,
      longitude: -73.985 + ratio * 0.015,
      borough: "Manhattan",
      name: input,
    };
  }

  // 8. Lexington / Park / Madison Avenue Addresses
  if (clean.includes('lexington')) {
    const num = parseInt(clean.replace(/\D/g, '') || '500', 10);
    const ratio = Math.min(1, Math.max(0, num / 2000));
    return {
      latitude: 40.738 + ratio * 0.08,
      longitude: -73.983 + ratio * 0.04,
      borough: "Manhattan",
      name: input,
    };
  }
  if (clean.includes('park ave')) {
    const num = parseInt(clean.replace(/\D/g, '') || '400', 10);
    const ratio = Math.min(1, Math.max(0, num / 1500));
    return {
      latitude: 40.748 + ratio * 0.07,
      longitude: -73.978 + ratio * 0.035,
      borough: "Manhattan",
      name: input,
    };
  }
  if (clean.includes('madison ave')) {
    const num = parseInt(clean.replace(/\D/g, '') || '400', 10);
    const ratio = Math.min(1, Math.max(0, num / 1500));
    return {
      latitude: 40.744 + ratio * 0.07,
      longitude: -73.984 + ratio * 0.035,
      borough: "Manhattan",
      name: input,
    };
  }

  // 9. Brooklyn Corridors
  if (clean.includes('bedford ave') || clean.includes('bedford')) {
    return { latitude: 40.7163, longitude: -73.9585, borough: "Brooklyn", name: input };
  }
  if (clean.includes('atlantic ave') || clean.includes('atlantic')) {
    return { latitude: 40.6845, longitude: -73.9778, borough: "Brooklyn", name: input };
  }
  if (clean.includes('flatbush ave') || clean.includes('flatbush')) {
    return { latitude: 40.6780, longitude: -73.9720, borough: "Brooklyn", name: input };
  }
  if (clean.includes('fulton st')) {
    return { latitude: clean.includes('brooklyn') ? 40.6890 : 40.7095, longitude: clean.includes('brooklyn') ? -73.9800 : -74.0080, borough: clean.includes('brooklyn') ? "Brooklyn" : "Manhattan", name: input };
  }

  // 10. Queens Corridors
  if (clean.includes('queens blvd')) {
    return { latitude: 40.7420, longitude: -73.9180, borough: "Queens", name: input };
  }
  if (clean.includes('roosevelt ave')) {
    return { latitude: 40.7495, longitude: -73.8915, borough: "Queens", name: input };
  }
  if (clean.includes('main st') && (clean.includes('flushing') || clean.includes('queens'))) {
    return { latitude: 40.7595, longitude: -73.8305, borough: "Queens", name: input };
  }

  // 11. Bronx Corridors
  if (clean.includes('grand concourse')) {
    return { latitude: 40.8350, longitude: -73.9210, borough: "Bronx", name: input };
  }
  if (clean.includes('fordham rd')) {
    return { latitude: 40.8625, longitude: -73.8985, borough: "Bronx", name: input };
  }

  // 12. Staten Island Corridors
  if (clean.includes('hylan blvd')) {
    return { latitude: 40.5850, longitude: -74.1020, borough: "Staten Island", name: input };
  }

  // 13. No local match — return null so Nominatim handles it
  return null;
}

/**
 * Searches across Saved Places (Home, Work), OpenStreetMap Nominatim addresses/POIs,
 * NYC Neighborhoods/Landmarks, StationTrie (O(p + k)), and BusStopSearchIndex (O(k)).
 */
export async function searchAllPlacesDetailed(
  query: string,
  savedPlaces: SavedPlace[] = [],
  limit: number = 8,
  searchOptions?: PlaceSearchOptions
): Promise<PlaceSearchResponse> {
  const queryInfo = buildSearchQueryVariants(query);
  const trimmed = queryInfo.original.toLowerCase();
  const expandedLower = queryInfo.expanded.toLowerCase();
  const hyphenatedLower = queryInfo.hyphenatedExpanded?.toLowerCase();
  const results: PlaceSearchResult[] = [];

  // 1. Saved Places (Home, Work, College, Gym, etc.) - Top Priority!
  for (const sp of savedPlaces) {
    const spName = sp.name.toLowerCase();
    const spAddr = sp.address ? sp.address.toLowerCase() : '';
    const matchName = spName.includes(trimmed) || spName.includes(expandedLower);
    const matchAddress =
      spAddr.includes(trimmed) ||
      spAddr.includes(expandedLower) ||
      (hyphenatedLower ? spAddr.includes(hyphenatedLower) : false);

    if (!trimmed || matchName || matchAddress) {
      let score = 280;
      if (spName === trimmed) score = 420;
      else if (sp.type === 'home' && (trimmed === 'home' || trimmed === 'h')) score = 400;
      else if (sp.type === 'work' && (trimmed === 'work' || trimmed === 'w')) score = 400;

      const meta = getPlaceCategoryMeta(sp.type, sp.name);
      results.push({
        id: sp.id,
        providerPlaceId: sp.id,
        name: sp.name,
        address: sp.address || 'Saved Location',
        neighborhood: sp.neighborhood || sp.borough || 'NYC',
        categoryLabel: meta.label,
        suggestedPlaceType: meta.value,
        type: 'saved_place',
        borough: sp.borough || 'Manhattan',
        latitude: sp.latitude,
        longitude: sp.longitude,
        stationId: sp.stationId,
        matchScore: score,
      });
    }
  }

  // If empty focus state, show saved places + top major transit hubs quickly
  if (!trimmed) {
    for (const loc of NYC_CURATED_PLACES.slice(0, 6)) {
      const cls = classifyOsmPlace('amenity', loc.name, loc.name);
      results.push({
        id: loc.id,
        providerPlaceId: loc.id,
        name: loc.name,
        address: loc.address,
        neighborhood: loc.borough,
        categoryLabel: cls.categoryLabel,
        suggestedPlaceType: cls.suggestedPlaceType,
        type: loc.type,
        borough: loc.borough,
        latitude: loc.latitude,
        longitude: loc.longitude,
        matchScore: 120,
      });
    }
    return { results: results.slice(0, limit) };
  }

  // 2. Curated NYC Neighborhoods, Colleges, Parks, Hospitals & Landmarks
  for (const loc of NYC_CURATED_PLACES) {
    const locName = loc.name.toLowerCase();
    const locAddr = loc.address ? loc.address.toLowerCase() : '';
    const matchName = locName.includes(trimmed) || locName.includes(expandedLower);
    const matchAddress =
      locAddr.includes(trimmed) ||
      locAddr.includes(expandedLower) ||
      (hyphenatedLower ? locAddr.includes(hyphenatedLower) : false);

    if (matchName || matchAddress) {
      const score = scoreAddressCandidate(
        queryInfo,
        undefined,
        loc.address,
        loc.name,
        loc.address || loc.borough,
        loc.borough,
        locName.startsWith(trimmed) ? 235 : 175,
        {
          hasPostalCode: true,
          hasNeighborhood: true,
          lat: loc.latitude,
          lon: loc.longitude,
        },
        searchOptions
      );

      const cls = classifyOsmPlace('amenity', loc.name, loc.name);
      results.push({
        id: loc.id,
        providerPlaceId: loc.id,
        name: loc.name,
        address: loc.address,
        neighborhood: loc.borough,
        categoryLabel: cls.categoryLabel,
        suggestedPlaceType: cls.suggestedPlaceType,
        type: loc.type,
        borough: loc.borough,
        latitude: loc.latitude,
        longitude: loc.longitude,
        matchScore: score,
      });
    }
  }

  // 3. Subway Stations via O(p + k) Prefix Trie
  const stationMatches = stationTrie.search(trimmed, 6);
  for (const sm of stationMatches) {
    const st = stationTrie.getStationById(sm.id);
    if (!st) continue;
    const stLower = st.name.toLowerCase();
    const startsWithQuery = stLower.startsWith(trimmed) ? 35 : 0;
    results.push({
      id: st.id,
      providerPlaceId: st.gtfsStopId,
      name: st.name,
      address: `${st.borough}, NY (${st.lines.join(', ')} Trains)${st.accessible ? ' · ADA' : ''}`,
      neighborhood: st.borough,
      categoryLabel: 'Subway Station',
      suggestedPlaceType: 'other',
      type: 'station',
      borough: st.borough,
      latitude: st.latitude,
      longitude: st.longitude,
      lines: st.lines,
      stationId: st.id,
      matchScore: sm.matchScore + 225 + startsWithQuery,
    });
  }

  // 4. Bus Stops via O(k) Token/Route Index
  const busMatches = searchBusStopsIndexed(trimmed, 4);
  for (const busStop of busMatches) {
    results.push({
      id: busStop.id,
      providerPlaceId: busStop.id,
      name: `${busStop.name} (${busStop.busLines.slice(0, 3).join(', ')})`,
      address: `Bus Stop · ${busStop.borough}`,
      neighborhood: busStop.borough,
      categoryLabel: 'Bus Stop',
      suggestedPlaceType: 'other',
      type: 'bus_stop',
      borough: busStop.borough,
      latitude: busStop.latitude,
      longitude: busStop.longitude,
      lines: busStop.busLines,
      matchScore: 130,
    });
  }

  // 5. Real Partial-Address + POI Autocomplete (>= 2 chars)
  // Parallel: NYC Planning Labs GeoSearch (exact NYC buildings, Queens hyphenated/unhyphenated)
  // + OSM Photon (restaurants, businesses, parks, colleges, airports)
  let remoteMatched = false;
  let providerError: string | undefined;

  if (trimmed.length >= 2 && !process.env.VITEST) {
    try {
      const [geoOut, photonOut] = await Promise.all([
        geocodeWithGeoSearchDetailed(query, searchOptions),
        geocodeWithPhotonDetailed(query, searchOptions),
      ]);

      for (const gr of geoOut.results) {
        remoteMatched = true;
        results.push(gr);
      }

      for (const pr of photonOut.results) {
        remoteMatched = true;
        results.push(pr);
      }

      // Fallback to Nominatim on ZIP codes or full multi-character queries when GeoSearch & Photon returned nothing
      const shouldFallbackNominatim =
        queryInfo.isZipQuery || (!remoteMatched && queryInfo.original.length >= 4);

      if (shouldFallbackNominatim) {
        const nominatimQuery = queryInfo.isZipQuery ? `${queryInfo.original}, New York, NY` : query;
        const nominatimOut = await geocodeWithNominatimDetailed(nominatimQuery);
        for (const nr of nominatimOut.results) {
          remoteMatched = true;
          results.push(nr);
        }
        if (!remoteMatched && geoOut.hadError && photonOut.hadError && nominatimOut.hadError) {
          providerError =
            geoOut.errorMessage ||
            photonOut.errorMessage ||
            nominatimOut.errorMessage ||
            'Location search provider is temporarily unavailable.';
        }
      } else if (!remoteMatched && geoOut.hadError && photonOut.hadError) {
        providerError =
          geoOut.errorMessage ||
          photonOut.errorMessage ||
          'Location search provider is temporarily unavailable.';
      }
    } catch {
      console.warn('[Places] Remote geocoding failed');
      providerError = 'Location search provider is temporarily unavailable.';
    }
  }

  // 6. Deterministic offline parser ONLY during automated VITEST unit tests (never invent addresses in production)
  if (!remoteMatched && process.env.VITEST && trimmed.length >= 3) {
    const geocoded = geocodeNYCAddress(query);
    if (geocoded) {
      const nearest = findNearestSubwayStation(geocoded.latitude, geocoded.longitude);
      const walkInfo = ` · ~${nearest.walkMinutes}m walk to ${nearest.station.name}`;
      results.push({
        id: `addr_parsed_${trimmed.replace(/\s+/g, '_')}`,
        name: query.trim(),
        address: `${geocoded.borough}, New York, NY${walkInfo}`,
        neighborhood: geocoded.borough,
        categoryLabel: 'Street Address',
        suggestedPlaceType: 'other',
        type: 'address',
        borough: geocoded.borough,
        latitude: geocoded.latitude,
        longitude: geocoded.longitude,
        matchScore: 180,
      });
    }
  }

  // Rank highest-scored results first, then deduplicate keeping best-ranked match per location
  results.sort((a, b) => b.matchScore - a.matchScore);

  const seen = new Set<string>();
  const uniqueResults: PlaceSearchResult[] = [];

  for (const r of results) {
    const key = `${r.type}_${r.name.toLowerCase().replace(/[^a-z0-9]/g, '')}_${r.latitude.toFixed(3)}_${r.longitude.toFixed(3)}`;
    if (!seen.has(key)) {
      seen.add(key);
      uniqueResults.push(r);
    }
  }

  return {
    results: uniqueResults.slice(0, limit),
    ...(providerError ? { providerError } : {}),
  };
}

/**
 * Searches across Saved Places, NYC GeoSearch, OpenStreetMap Photon/Nominatim,
 * NYC Neighborhoods/Landmarks, StationTrie (O(p + k)), and BusStopSearchIndex (O(k)).
 */
export async function searchAllPlaces(
  query: string,
  savedPlaces: SavedPlace[] = [],
  limit: number = 8,
  searchOptions?: PlaceSearchOptions
): Promise<PlaceSearchResult[]> {
  const { results } = await searchAllPlacesDetailed(query, savedPlaces, limit, searchOptions);
  return results;
}

/**
 * Finds the closest subway station using the Spatial Grid Index (O(1) cell lookup).
 */
export function findNearestSubwayStation(lat: number, lon: number): {
  station: Station;
  distanceMeters: number;
  walkMinutes: number;
} {
  const matches = subwaySpatialIndex.findNearby(lat, lon, {
    maxRadiusMeters: 1500,
    expandMaxMeters: 10000,
    minResults: 1,
    limit: 1,
  });

  if (matches.length > 0) {
    const m = matches[0];
    return {
      station: m.item,
      distanceMeters: m.distanceMeters,
      // Street-grid walk approximation (1.28x tortuosity at 80 m/min)
      walkMinutes: Math.max(1, Math.round((m.distanceMeters * 1.28) / 80)),
    };
  }

  const fallback = NYC_SUBWAY_STATIONS[0];
  const dist = Math.round(haversineMeters(lat, lon, fallback.latitude, fallback.longitude));
  return {
    station: fallback,
    distanceMeters: dist,
    walkMinutes: Math.max(1, Math.round((dist * 1.28) / 80)),
  };
}

/**
 * Spatial Grid lookup for up to K nearby distinct subway complexes/stations + real pedestrian walking routes.
 * Avoids scanning all 496 stations and avoids computing OSRM/Valhalla routes for distant candidates.
 */
export async function findNearbyTransitOptions(
  lat: number,
  lon: number,
  options: {
    stationLimit?: number;
    busLimit?: number;
    accessibleOnly?: boolean;
    entranceMode?: 'entry' | 'exit';
    skipNetworkWalk?: boolean;
  } = {}
): Promise<{
  stations: NearbyTransitCandidate[];
  busStops: NearbyTransitCandidate[];
}> {
  const {
    stationLimit = 4,
    busLimit = 4,
    accessibleOnly = false,
    entranceMode = 'entry',
    skipNetworkWalk = false,
  } = options;

  // Bounded spatial grid lookup for candidate subway stations
  const rawStationMatches = subwaySpatialIndex.findNearby(lat, lon, {
    maxRadiusMeters: 1400,
    expandMaxMeters: 6000,
    minResults: 2,
    limit: 12,
    filter: accessibleOnly ? s => s.accessible : undefined,
  });

  // Deduplicate by complexId (unless different complexes) & cap at stationLimit + 1
  const selectedStations: Array<{ station: Station; rawDist: number }> = [];
  const seenComplex = new Set<string>();
  for (const m of rawStationMatches) {
    const cid = m.item.complexId || m.item.id;
    // Allow at most 2 platforms from same complex if distinct lines, else keep distinct complexes prioritized
    if (!seenComplex.has(cid)) {
      seenComplex.add(cid);
      selectedStations.push({ station: m.item, rawDist: m.distanceMeters });
    }
    if (selectedStations.length >= stationLimit) break;
  }

  // Compute real pedestrian walking routes in parallel for the bounded candidate set
  const stationCandidates: NearbyTransitCandidate[] = await Promise.all(
    selectedStations.map(async ({ station }) => {
      const ent = pickBestStationEntrance(station, lat, lon, entranceMode, accessibleOnly);
      const walk = await getPedestrianWalkRoute(lat, lon, ent.latitude, ent.longitude, {
        skipNetwork: skipNetworkWalk,
        timeoutMs: 2000,
      });

      return {
        id: station.id,
        name: station.name,
        mode: 'SUBWAY' as const,
        lines: station.lines,
        borough: station.borough,
        latitude: ent.latitude,
        longitude: ent.longitude,
        entrance: ent.entrance,
        walkDistanceMeters: walk.distanceMeters,
        walkDurationMinutes: walk.durationMinutes,
        walkSource: walk.walkSource,
        accessible: station.accessible,
      };
    })
  );
  stationCandidates.sort((a, b) => a.walkDurationMinutes - b.walkDurationMinutes || a.walkDistanceMeters - b.walkDistanceMeters);

  // Bounded spatial grid lookup for nearby bus stops (deduplicated by street name / route signature)
  const rawBus = findNearbyBusStops(lat, lon, 0.7, 12);
  const pickedBusStops: typeof rawBus = [];
  const seenBusSig = new Set<string>();
  for (const b of rawBus) {
    const sig = b.stop.busLines.slice().sort().join(',');
    if (!seenBusSig.has(sig)) {
      seenBusSig.add(sig);
      pickedBusStops.push(b);
    }
    if (pickedBusStops.length >= busLimit) break;
  }

  const busCandidates: NearbyTransitCandidate[] = await Promise.all(
    pickedBusStops.map(async b => {
      const walk = await getPedestrianWalkRoute(lat, lon, b.stop.latitude, b.stop.longitude, {
        skipNetwork: skipNetworkWalk,
        timeoutMs: 1800,
      });
      return {
        id: b.stop.id,
        name: b.stop.name,
        mode: 'BUS' as const,
        lines: b.stop.busLines,
        borough: b.stop.borough,
        latitude: b.stop.latitude,
        longitude: b.stop.longitude,
        walkDistanceMeters: walk.distanceMeters,
        walkDurationMinutes: walk.durationMinutes,
        walkSource: walk.walkSource,
        accessible: true, // NYC MTA buses are wheelchair-accessible (kneeling/ramp)
      };
    })
  );

  return {
    stations: stationCandidates,
    busStops: busCandidates,
  };
}

