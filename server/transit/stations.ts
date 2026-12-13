import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Station, StationEntrance } from '@shared/types.js';
import { NYC_TRANSIT_LINES } from '../../shared/transitLines.js';
import { SpatialGridIndex } from './spatialIndex.js';

export { NYC_TRANSIT_LINES };

export interface SubwayEdge {
  f: string; // from gtfsStopId
  t: string; // to gtfsStopId
  r: string; // routeId
  d: number; // directionId (0 or 1)
  s: number; // median scheduled travel seconds
  h: string; // headsign
}

export interface SubwayTransfer {
  from: string;
  to: string;
  sec: number;
}

export interface SubwayRouteMeta {
  id: string;
  shortName: string;
  name: string;
  color: string;
  textColor: string;
  headwayWeekdayMin: number;
  headwayWeekendMin: number;
}

export interface SubwayGraphDataset {
  source: string;
  stations: Station[];
  routes: Record<string, SubwayRouteMeta>;
  edges: SubwayEdge[];
  transfers: SubwayTransfer[];
}

interface RawSubwayFile {
  source: string;
  stations: Array<{
    id: string;
    gtfsStopId: string;
    complexId: string;
    name: string;
    lines: string[];
    complexLines: string[];
    borough: Station['borough'];
    latitude: number;
    longitude: number;
    isTransferPoint: boolean;
    accessible: boolean;
    northLabel?: string;
    southLabel?: string;
    entrances?: StationEntrance[];
  }>;
  routes: Record<string, SubwayRouteMeta>;
  edges: SubwayEdge[];
  transfers: SubwayTransfer[];
}

function loadSubwayDataset(): SubwayGraphDataset {
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(process.cwd(), 'data/mta-subway.json'),
    path.resolve(process.cwd(), '../data/mta-subway.json'),
    path.resolve(moduleDir, '../../data/mta-subway.json'),
    path.resolve(moduleDir, '../../../data/mta-subway.json'),
  ];

  for (const filePath of candidates) {
    if (fs.existsSync(filePath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as RawSubwayFile;
        const stations: Station[] = raw.stations.map(s => ({
          id: s.id,
          gtfsStopId: s.gtfsStopId,
          complexId: s.complexId,
          name: s.name,
          lines: s.complexLines && s.complexLines.length > 0 ? s.complexLines : s.lines,
          platformLines: s.lines,
          borough: s.borough,
          latitude: s.latitude,
          longitude: s.longitude,
          isTransferPoint: s.isTransferPoint,
          accessible: s.accessible,
          northLabel: s.northLabel,
          southLabel: s.southLabel,
          entrances: s.entrances || [],
        }));

        return {
          source: raw.source,
          stations,
          routes: raw.routes || {},
          edges: raw.edges || [],
          transfers: raw.transfers || [],
        };
      } catch (err) {
        console.warn('[Stations] Failed parsing data/mta-subway.json:', err);
      }
    }
  }

  // Minimal fallback only if GTFS file missing
  return {
    source: 'Fallback Curated Stations',
    stations: FALLBACK_STATIONS,
    routes: {},
    edges: [],
    transfers: [],
  };
}

const FALLBACK_STATIONS: Station[] = [
  { id: '127', gtfsStopId: '127', name: 'Times Sq - 42 St', lines: ['1', '2', '3', '7', 'N', 'Q', 'R', 'W', 'S'], platformLines: ['1', '2', '3'], borough: 'Manhattan', latitude: 40.75529, longitude: -73.987495, isTransferPoint: true, accessible: true },
  { id: '631', gtfsStopId: '631', name: 'Grand Central - 42 St', lines: ['4', '5', '6', '7', 'S'], platformLines: ['4', '5', '6'], borough: 'Manhattan', latitude: 40.751776, longitude: -73.976848, isTransferPoint: true, accessible: true },
  { id: '117', gtfsStopId: '117', name: '116 St - Columbia University', lines: ['1'], platformLines: ['1'], borough: 'Manhattan', latitude: 40.807722, longitude: -73.96411, isTransferPoint: false, accessible: false },
  { id: '635', gtfsStopId: '635', name: '14 St - Union Sq', lines: ['4', '5', '6', 'L', 'N', 'Q', 'R', 'W'], platformLines: ['4', '5', '6'], borough: 'Manhattan', latitude: 40.735736, longitude: -73.990568, isTransferPoint: true, accessible: true },
  { id: 'R31', gtfsStopId: 'R31', name: 'Atlantic Av - Barclays Ctr', lines: ['2', '3', '4', '5', 'B', 'D', 'N', 'Q', 'R'], platformLines: ['D', 'N', 'R'], borough: 'Brooklyn', latitude: 40.684359, longitude: -73.977666, isTransferPoint: true, accessible: true },
];

export const NYC_SUBWAY_DATASET = loadSubwayDataset();
export const NYC_SUBWAY_STATIONS: Station[] = NYC_SUBWAY_DATASET.stations;

/**
 * Spatial Grid Index for all 496 NYC subway stations (O(1) cell lookup)
 */
export const subwaySpatialIndex = new SpatialGridIndex<Station>(NYC_SUBWAY_STATIONS);
