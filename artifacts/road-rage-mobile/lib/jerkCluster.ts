/**
 * Jerk-cluster proximity logic (#48).
 *
 * Extracted from map.tsx so it can be unit-tested independently of React.
 *
 * Strategy:
 *   - Snap each jerk hazard to a ~110m grid cell (round lat/lon × 1000).
 *   - A "cluster" is any cell with 2+ reports.
 *   - The car triggers a warning when it is ≤400 m from a cluster's centroid.
 *   - The caller passes a mutable `warnedSet`; this module adds the cell key
 *     to it so the same cluster never fires twice in one drive.
 */

import { haversineMeters } from './nav';

export interface JerkHazard {
  lat: number;
  lon: number;
}

/** Maximum distance (metres) at which a cluster triggers a warning. */
export const JERK_CLUSTER_RADIUS_METERS = 400;

/** Minimum number of jerk reports in one grid cell to form a cluster. */
export const JERK_CLUSTER_MIN_REPORTS = 2;

/**
 * Compute the grid-cell key for a lat/lon coordinate.
 * Cells are ~110 m × ~110 m at the equator.
 */
export function cellKeyFor(lat: number, lon: number): string {
  return `${Math.round(lat * 1000)},${Math.round(lon * 1000)}`;
}

/**
 * Group jerk hazards into grid cells.
 * Returns a map from cell key → array of hazards in that cell.
 */
export function buildCellMap(hazards: JerkHazard[]): Map<string, JerkHazard[]> {
  const cells = new Map<string, JerkHazard[]>();
  for (const h of hazards) {
    const key = cellKeyFor(h.lat, h.lon);
    const bucket = cells.get(key);
    if (bucket) {
      bucket.push(h);
    } else {
      cells.set(key, [h]);
    }
  }
  return cells;
}

export interface ClusterWarning {
  /** Stable grid-cell key — also the deduplication token. */
  cellKey: string;
  /** Number of jerk reports in this cluster. */
  count: number;
}

/**
 * Return true when `cellKey` (or any of its 8 grid-adjacent cells) is already
 * in `warnedSet`.
 *
 * Why neighbour-awareness matters: a refreshed hazard list can contain a
 * coordinate correction large enough to cross one ~110 m grid-cell boundary.
 * `cellKeyFor` then produces a key that is exactly ±1 from the original warned
 * key. Checking the 8-cell neighbourhood preserves that original token and
 * suppresses the false re-fire while keeping truly distant clusters (≥2 cells
 * away, ≥220 m) able to warn independently.
 */
export function isCellWarned(warnedSet: Set<string>, cellKey: string): boolean {
  if (warnedSet.has(cellKey)) return true;

  const comma = cellKey.indexOf(',');
  const latInt = parseInt(cellKey.slice(0, comma), 10);
  const lonInt = parseInt(cellKey.slice(comma + 1), 10);

  for (let dLat = -1; dLat <= 1; dLat++) {
    for (let dLon = -1; dLon <= 1; dLon++) {
      if (dLat === 0 && dLon === 0) continue; // already checked above
      if (warnedSet.has(`${latInt + dLat},${lonInt + dLon}`)) return true;
    }
  }

  return false;
}

/**
 * Check whether any unwarn-ed cluster is within range of the car.
 *
 * @param hazards      All jerk-kind hazards currently visible on the map.
 * @param carPos       Current car position.
 * @param warnedSet    Mutable set of cell keys already warned this drive.
 *                     This function ADDS to it when a warning is returned.
 * @returns            The first cluster that should trigger a warning,
 *                     or `null` if nothing new is in range.
 */
export function checkJerkClusterProximity(
  hazards: JerkHazard[],
  carPos: { latitude: number; longitude: number },
  warnedSet: Set<string>,
): ClusterWarning | null {
  const cells = buildCellMap(hazards);

  for (const [cellKey, cellHazards] of cells) {
    if (cellHazards.length < JERK_CLUSTER_MIN_REPORTS) continue;
    // Use neighbour-aware check so a refreshed coordinate correction across
    // one cell boundary cannot cause the same cluster to fire twice.
    if (isCellWarned(warnedSet, cellKey)) continue;

    // centroid of the cluster
    const centroidLat = cellHazards.reduce((s, h) => s + h.lat, 0) / cellHazards.length;
    const centroidLon = cellHazards.reduce((s, h) => s + h.lon, 0) / cellHazards.length;

    const dist = haversineMeters(carPos, { latitude: centroidLat, longitude: centroidLon });
    if (dist > JERK_CLUSTER_RADIUS_METERS) continue;

    // Mark as warned before returning so the caller can't double-fire.
    warnedSet.add(cellKey);
    return { cellKey, count: cellHazards.length };
  }

  return null;
}
