import { Station, StationSearchResult } from '@shared/types.js';
import { NYC_SUBWAY_STATIONS } from './stations.js';

/**
 * Trie node for O(p + k) station autocomplete
 * p = length of query prefix
 * k = number of matching results returned
 */
class TrieNode {
  children: Map<string, TrieNode> = new Map();
  stationIds: Set<string> = new Set();
  isEndOfWord: boolean = false;
}

export class StationTrie {
  private root: TrieNode = new TrieNode();
  private stationMap: Map<string, Station> = new Map();

  constructor(stations: Station[] = NYC_SUBWAY_STATIONS) {
    for (const station of stations) {
      this.addStation(station);
    }
  }

  /**
   * Adds a station to the Trie.
   * We index:
   * 1. Full station name (e.g. "times sq - 42 st")
   * 2. Individual words in the name (e.g. "times", "42", "grand", "central")
   * 3. Line bullet names (e.g. "1", "7", "N", "Q")
   * 4. Borough name
   */
  public addStation(station: Station): void {
    this.stationMap.set(station.id, station);

    // Normalize words
    const tokens = this.tokenize(station.name);
    for (const token of tokens) {
      this.insertToken(token, station.id);
    }

    // Also index individual lines
    for (const line of station.lines) {
      this.insertToken(line.toLowerCase(), station.id);
      this.insertToken(`${line.toLowerCase()} train`, station.id);
    }

    // Also index borough
    this.insertToken(station.borough.toLowerCase(), station.id);
  }

  private tokenize(text: string): string[] {
    const cleaned = text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ');
    const parts = cleaned.split(/\s+/).filter(Boolean);
    const whole = cleaned.trim();
    return Array.from(new Set([whole, ...parts]));
  }

  private insertToken(word: string, stationId: string): void {
    let current = this.root;
    for (const char of word) {
      if (!current.children.has(char)) {
        current.children.set(char, new TrieNode());
      }
      current = current.children.get(char)!;
      current.stationIds.add(stationId);
    }
    current.isEndOfWord = true;
  }

  /**
   * Autocomplete search: O(p + k) time complexity
   * p = prefix length, k = emitted matches
   */
  public search(query: string, limit: number = 8): StationSearchResult[] {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) {
      // Return top transfer hubs if query is empty
      return Array.from(this.stationMap.values())
        .filter(s => s.isTransferPoint)
        .slice(0, limit)
        .map(s => ({
          id: s.id,
          name: s.name,
          lines: s.lines,
          borough: s.borough,
          matchScore: 100,
        }));
    }

    // Traverse trie for prefix
    let current = this.root;
    for (const char of trimmed) {
      if (!current.children.has(char)) {
        // Fallback to substring matching on cached stations if typo or multi-word
        return this.fallbackSearch(trimmed, limit);
      }
      current = current.children.get(char)!;
    }

    // Collect matched station IDs
    const matchedIds = Array.from(current.stationIds);
    const results: StationSearchResult[] = [];

    for (const id of matchedIds) {
      const station = this.stationMap.get(id);
      if (!station) continue;

      let score = 50;
      const lowerName = station.name.toLowerCase();
      if (lowerName.startsWith(trimmed)) {
        score += 40;
      } else if (lowerName.includes(trimmed)) {
        score += 20;
      }
      if (station.isTransferPoint) {
        score += 15;
      }
      if (station.lines.some(l => l.toLowerCase() === trimmed)) {
        score += 50;
      }

      results.push({
        id: station.id,
        name: station.name,
        lines: station.lines,
        borough: station.borough,
        matchScore: score,
      });
    }

    results.sort((a, b) => b.matchScore - a.matchScore);
    return results.slice(0, limit);
  }

  /**
   * Fallback substring search across the station map
   */
  private fallbackSearch(query: string, limit: number): StationSearchResult[] {
    const results: StationSearchResult[] = [];
    for (const station of this.stationMap.values()) {
      const lowerName = station.name.toLowerCase();
      const matchesName = lowerName.includes(query);
      const matchesLine = station.lines.some(l => l.toLowerCase() === query);
      const matchesBorough = station.borough.toLowerCase().includes(query);

      if (matchesName || matchesLine || matchesBorough) {
        let score = 30;
        if (matchesLine) score += 40;
        if (lowerName.startsWith(query)) score += 30;
        if (station.isTransferPoint) score += 10;

        results.push({
          id: station.id,
          name: station.name,
          lines: station.lines,
          borough: station.borough,
          matchScore: score,
        });
      }
    }

    results.sort((a, b) => b.matchScore - a.matchScore);
    return results.slice(0, limit);
  }

  /**
   * Exact station ID lookup: O(1) average hash map lookup
   */
  public getStationById(id: string): Station | undefined {
    return this.stationMap.get(id);
  }

  public getAllStations(): Station[] {
    return Array.from(this.stationMap.values());
  }
}

export const stationTrie = new StationTrie();
