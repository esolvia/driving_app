/**
 * Jerk-cluster rendering logic (#130).
 *
 * Extracted from map.tsx so it can be unit-tested in isolation.
 *
 * Strategy — connected-component clustering via union-find:
 *   - Two jerk hazards are in the same cluster if they are within
 *     JERK_CLUSTER_METERS of each other directly OR transitively via a
 *     bridge report.
 *   - Example: A→B 180 m, B→C 180 m, A→C 380 m → all three cluster
 *     together because B bridges A and C.
 *   - A group with total report count > 1 becomes a cluster badge.
 *   - A truly lone single-report hazard renders as a plain jerk pin.
 */

import { haversineMeters } from './nav';
import type { Hazard } from './hazardsApi';

/** Distance threshold for grouping two jerk hazards into one cluster. */
export const JERK_CLUSTER_METERS = 200;

export interface JerkCluster {
  id: string;
  lat: number;
  lon: number;
  totalReports: number;
  notes: string[];
}

export interface ClusterResult {
  jerkClusters: JerkCluster[];
  singleJerks: Hazard[];
}

// ---------------------------------------------------------------------------
// Union-Find helpers (path-compressed)
// ---------------------------------------------------------------------------

function makeUnionFind(ids: string[]): {
  find: (id: string) => string;
  union: (a: string, b: string) => void;
} {
  const parent = new Map<string, string>();
  for (const id of ids) parent.set(id, id);

  function find(id: string): string {
    if (parent.get(id) !== id) {
      parent.set(id, find(parent.get(id)!));
    }
    return parent.get(id)!;
  }

  function union(a: string, b: string) {
    parent.set(find(a), find(b));
  }

  return { find, union };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Cluster jerk hazards for map display.
 *
 * Uses union-find connected-component clustering so that a "bridge" report
 * that is within 200 m of two otherwise-distant reports pulls all three into
 * the same group.
 */
export function buildJerkClusters(hazards: Hazard[]): ClusterResult {
  const jerks = hazards.filter((h) => h.kind === 'jerk');
  if (jerks.length === 0) return { jerkClusters: [], singleJerks: [] };

  const { find, union } = makeUnionFind(jerks.map((h) => h.id));

  // Union every pair within 200 m
  for (let i = 0; i < jerks.length; i++) {
    for (let j = i + 1; j < jerks.length; j++) {
      const a = jerks[i];
      const b = jerks[j];
      if (
        haversineMeters(
          { latitude: a.lat, longitude: a.lon },
          { latitude: b.lat, longitude: b.lon },
        ) <= JERK_CLUSTER_METERS
      ) {
        union(a.id, b.id);
      }
    }
  }

  // Group hazards by their root representative
  const groups = new Map<string, Hazard[]>();
  for (const h of jerks) {
    const root = find(h.id);
    const bucket = groups.get(root) ?? [];
    bucket.push(h);
    groups.set(root, bucket);
  }

  const jerkClusters: JerkCluster[] = [];
  const singleJerks: Hazard[] = [];

  for (const [, members] of groups) {
    const totalReports = members.reduce((s, j) => s + (j.reports ?? 1), 0);
    const centLat = members.reduce((s, j) => s + j.lat, 0) / members.length;
    const centLon = members.reduce((s, j) => s + j.lon, 0) / members.length;
    const notes = members.map((j) => j.note).filter((n): n is string => !!n);

    if (totalReports > 1) {
      // Multiple reports (or one merged backend record with reports > 1) →
      // show a cluster badge "🤬 ×N"
      jerkClusters.push({
        id: `cluster-${members[0].id}`,
        lat: centLat,
        lon: centLon,
        totalReports,
        notes,
      });
    } else {
      // Truly lone single-report hazard → plain jerk pin
      singleJerks.push(...members);
    }
  }

  return { jerkClusters, singleJerks };
}
