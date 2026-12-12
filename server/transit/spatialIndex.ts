/**
 * 2D Uniform Spatial Grid Index for O(1) cell lookup of NYC subway stations and bus stops.
 *
 * Avoids scanning all N stations (496) or bus stops (13,161) on every coordinate lookup.
 *
 * Complexity:
 *   - Index construction: O(N) time, O(N) space
 *   - Local radius query (R meters): O(G^2 + K log K) where G = ceil(R / cellMeters) is small constant
 *     (typically 3x3 = 9 cells) and K is the bounded candidate count inside the search window (K << N).
 */

export interface SpatialPoint {
  id: string;
  latitude: number;
  longitude: number;
}

export interface SpatialMatch<T extends SpatialPoint> {
  item: T;
  distanceMeters: number;
}

export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const dLat = (lat2 - lat1) * (Math.PI / 180);
  const dLon = (lon2 - lon1) * (Math.PI / 180);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * (Math.PI / 180)) *
      Math.cos(lat2 * (Math.PI / 180)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export class SpatialGridIndex<T extends SpatialPoint> {
  // ~500m grid cells at NYC latitude (~40.75 N)
  private readonly latStep = 0.0045;
  private readonly lonStep = 0.006;
  private grid: Map<string, T[]> = new Map();
  private totalCount = 0;

  constructor(items: T[] = []) {
    if (items.length > 0) {
      this.build(items);
    }
  }

  public build(items: T[]): void {
    this.grid.clear();
    this.totalCount = 0;
    for (const item of items) {
      this.insert(item);
    }
  }

  public insert(item: T): void {
    const key = this.cellKey(
      Math.floor(item.latitude / this.latStep),
      Math.floor(item.longitude / this.lonStep)
    );
    let bucket = this.grid.get(key);
    if (!bucket) {
      bucket = [];
      this.grid.set(key, bucket);
    }
    bucket.push(item);
    this.totalCount++;
  }

  private cellKey(cx: number, cy: number): string {
    return `${cx}:${cy}`;
  }

  /**
   * Finds up to `limit` items within `maxRadiusMeters` around (lat, lon).
   * If fewer than `minResults` are found and `expandMaxMeters > maxRadiusMeters`,
   * expands the ring once up to `expandMaxMeters` without scanning the whole dataset.
   */
  public findNearby(
    lat: number,
    lon: number,
    options: {
      maxRadiusMeters?: number;
      expandMaxMeters?: number;
      minResults?: number;
      limit?: number;
      filter?: (item: T) => boolean;
    } = {}
  ): SpatialMatch<T>[] {
    const {
      maxRadiusMeters = 1200,
      expandMaxMeters = 3000,
      minResults = 1,
      limit = 6,
      filter,
    } = options;

    let matches = this.queryWindow(lat, lon, maxRadiusMeters, filter);
    if (matches.length < minResults && expandMaxMeters > maxRadiusMeters) {
      matches = this.queryWindow(lat, lon, expandMaxMeters, filter);
    }

    matches.sort((a, b) => a.distanceMeters - b.distanceMeters);
    return matches.slice(0, limit);
  }

  private queryWindow(
    lat: number,
    lon: number,
    radiusMeters: number,
    filter?: (item: T) => boolean
  ): SpatialMatch<T>[] {
    const centerLat = Math.floor(lat / this.latStep);
    const centerLon = Math.floor(lon / this.lonStep);
    const cellRadius = Math.max(1, Math.ceil(radiusMeters / 480));

    const results: SpatialMatch<T>[] = [];
    for (let dx = -cellRadius; dx <= cellRadius; dx++) {
      for (let dy = -cellRadius; dy <= cellRadius; dy++) {
        const bucket = this.grid.get(this.cellKey(centerLat + dx, centerLon + dy));
        if (!bucket) continue;
        for (const item of bucket) {
          if (filter && !filter(item)) continue;
          const dist = Math.round(haversineMeters(lat, lon, item.latitude, item.longitude));
          if (dist <= radiusMeters) {
            results.push({ item, distanceMeters: dist });
          }
        }
      }
    }
    return results;
  }

  public size(): number {
    return this.totalCount;
  }
}
