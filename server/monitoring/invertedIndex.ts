import { ServiceAlert } from '@shared/types.js';

/**
 * Inverted Index for O(affected postings) alert-to-commute matching
 * Maps Line IDs and Station IDs to active Commute IDs.
 *
 * Avoids O(alerts * commutes) brute force iteration.
 */
export class CommuteInvertedIndex {
  private lineToCommuteMap: Map<string, Set<string>> = new Map();
  private stationToCommuteMap: Map<string, Set<string>> = new Map();
  private commuteToKeysMap: Map<string, { lines: Set<string>; stations: Set<string> }> = new Map();

  /**
   * Registers a commute and the lines/stations in its current route
   */
  public indexCommute(commuteId: string, lines: string[], stationIds: string[]): void {
    // Clean up any existing entries for this commute
    this.removeCommute(commuteId);

    const indexedLines = new Set<string>();
    const indexedStations = new Set<string>();

    for (const line of lines) {
      const normalizedLine = line.toUpperCase();
      indexedLines.add(normalizedLine);
      if (!this.lineToCommuteMap.has(normalizedLine)) {
        this.lineToCommuteMap.set(normalizedLine, new Set());
      }
      this.lineToCommuteMap.get(normalizedLine)!.add(commuteId);
    }

    for (const stationId of stationIds) {
      indexedStations.add(stationId);
      if (!this.stationToCommuteMap.has(stationId)) {
        this.stationToCommuteMap.set(stationId, new Set());
      }
      this.stationToCommuteMap.get(stationId)!.add(commuteId);
    }

    this.commuteToKeysMap.set(commuteId, {
      lines: indexedLines,
      stations: indexedStations,
    });
  }

  /**
   * Removes a commute from the index (e.g. when paused, deleted, or route changes)
   */
  public removeCommute(commuteId: string): void {
    const existing = this.commuteToKeysMap.get(commuteId);
    if (!existing) return;

    for (const line of existing.lines) {
      const set = this.lineToCommuteMap.get(line);
      if (set) {
        set.delete(commuteId);
        if (set.size === 0) this.lineToCommuteMap.delete(line);
      }
    }

    for (const stationId of existing.stations) {
      const set = this.stationToCommuteMap.get(stationId);
      if (set) {
        set.delete(commuteId);
        if (set.size === 0) this.stationToCommuteMap.delete(stationId);
      }
    }

    this.commuteToKeysMap.delete(commuteId);
  }

  /**
   * Finds all commute IDs affected by a service alert
   * Time complexity: O(matching postings)
   */
  public getAffectedCommutes(alert: ServiceAlert): string[] {
    const affectedCommutes = new Set<string>();

    // Check affected lines
    for (const line of alert.affectedLines) {
      const normalizedLine = line.toUpperCase();
      const commutes = this.lineToCommuteMap.get(normalizedLine);
      if (commutes) {
        for (const cid of commutes) {
          affectedCommutes.add(cid);
        }
      }
    }

    // Check affected stations
    for (const stationId of alert.affectedStationIds) {
      const commutes = this.stationToCommuteMap.get(stationId);
      if (commutes) {
        for (const cid of commutes) {
          affectedCommutes.add(cid);
        }
      }
    }

    return Array.from(affectedCommutes);
  }

  /**
   * Clears the index
   */
  public clear(): void {
    this.lineToCommuteMap.clear();
    this.stationToCommuteMap.clear();
    this.commuteToKeysMap.clear();
  }
}

export const commuteInvertedIndex = new CommuteInvertedIndex();
