/**
 * Tests confirming that union-find transitivity (bridge clustering) works
 * correctly in lib/jerkClusters.ts.
 *
 * The core contract: if A is within 200 m of B, and B is within 200 m of C,
 * then A, B, and C all end up in the same cluster — even if A↔C > 200 m.
 * A simpler greedy (first-pass) algorithm would break this silently.
 *
 * Scenarios:
 *   1. Three hazards where B bridges A and C — all three become one cluster.
 *   2. The merged cluster's totalReports is the sum of all three records' counts.
 *   3. Two hazards > 200 m apart with no bridge report stay as separate singles.
 *   4. Bridge with multi-report records — sum is correct and cluster count is 1.
 *   5. Two distinct clusters separated far enough that no bridge joins them.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildJerkClusters, JERK_CLUSTER_METERS } from '../lib/jerkClusters';
import type { Hazard } from '../lib/hazardsApi';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

let _uid = 100; // start high to avoid collisions with jerkClusters.test.ts IDs
function jerk(lat: number, lon: number, reports = 1, note?: string): Hazard {
  return { id: `b${++_uid}`, kind: 'jerk', lat, lon, reports, note, createdAt: new Date().toISOString() };
}

/**
 * Return a point approximately `meters` north of (lat, lon).
 * 1° of latitude ≈ 111 319 m (same constant as jerkClusters.test.ts).
 */
function north(lat: number, lon: number, meters: number) {
  return { lat: lat + meters / 111_319, lon };
}

const BASE = { lat: 40.7128, lon: -74.006 }; // NYC — distinct from other test files

// ---------------------------------------------------------------------------
// 1. Bridge pulls two distant hotspots into one cluster (transitivity)
// ---------------------------------------------------------------------------

test('bridge report: A↔B < 200 m, B↔C < 200 m, A↔C > 200 m — all three merge into one cluster', () => {
  // A at base
  // B is 150 m north of A  (A↔B ≈ 150 m — within 200 m threshold)
  // C is 150 m north of B  (B↔C ≈ 150 m — within 200 m threshold)
  //                         A↔C ≈ 300 m — OUTSIDE 200 m threshold
  // B is the bridge that transitively connects A and C.
  const posA = { lat: BASE.lat, lon: BASE.lon };
  const posB = north(posA.lat, posA.lon, 150);
  const posC = north(posB.lat, posB.lon, 150);

  const A = jerk(posA.lat, posA.lon);
  const B = jerk(posB.lat, posB.lon);
  const C = jerk(posC.lat, posC.lon);

  const { jerkClusters, singleJerks } = buildJerkClusters([A, B, C]);

  assert.strictEqual(
    jerkClusters.length,
    1,
    'bridge report must pull all three hazards into one cluster — union-find transitivity required',
  );
  assert.strictEqual(singleJerks.length, 0, 'no hazard should remain as a plain pin');
});

// ---------------------------------------------------------------------------
// 2. totalReports equals the sum of all three hazards' report counts
// ---------------------------------------------------------------------------

test('bridge cluster: totalReports is the sum of all three hazards, not just the directly adjacent pair', () => {
  // Same geometry as test 1; give each hazard distinct report counts so a
  // partial sum would be detectable.
  const posA = { lat: BASE.lat, lon: BASE.lon };
  const posB = north(posA.lat, posA.lon, 150);
  const posC = north(posB.lat, posB.lon, 150);

  const A = jerk(posA.lat, posA.lon, 3);  // 3 backend reports
  const B = jerk(posB.lat, posB.lon, 7);  // 7 backend reports (bridge)
  const C = jerk(posC.lat, posC.lon, 5);  // 5 backend reports

  const { jerkClusters } = buildJerkClusters([A, B, C]);

  assert.strictEqual(jerkClusters.length, 1, 'expected one merged cluster');
  assert.strictEqual(
    jerkClusters[0].totalReports,
    15, // 3 + 7 + 5
    'merged cluster must sum all three hazards (3+7+5=15) — not just directly adjacent pairs',
  );
});

// ---------------------------------------------------------------------------
// 3. Two hazards > 200 m apart with NO bridge stay separate
// ---------------------------------------------------------------------------

test('two hazards > 200 m apart with no bridge report remain as separate single pins', () => {
  // A and B are 350 m apart — no bridge, no merging.
  const posA = { lat: BASE.lat, lon: BASE.lon };
  const posB = north(posA.lat, posA.lon, 350);

  const A = jerk(posA.lat, posA.lon);
  const B = jerk(posB.lat, posB.lon);

  const { jerkClusters, singleJerks } = buildJerkClusters([A, B]);

  assert.strictEqual(jerkClusters.length, 0, 'two isolated hazards must not form a cluster');
  assert.strictEqual(
    singleJerks.length,
    2,
    'both hazards must remain as separate single-jerk pins',
  );
});

// ---------------------------------------------------------------------------
// 4. Bridge with multi-report records — correct sum, one badge
// ---------------------------------------------------------------------------

test('bridge cluster with multi-report records: single badge with correct total', () => {
  // A: 5 reports (backend-merged record)
  // B: 2 reports, 160 m north of A (bridges A↔C)
  // C: 8 reports, 160 m north of B (so 320 m from A — no direct A↔C edge)
  const posA = { lat: BASE.lat, lon: BASE.lon };
  const posB = north(posA.lat, posA.lon, 160);
  const posC = north(posB.lat, posB.lon, 160);

  const A = jerk(posA.lat, posA.lon, 5);
  const B = jerk(posB.lat, posB.lon, 2);
  const C = jerk(posC.lat, posC.lon, 8);

  const { jerkClusters, singleJerks } = buildJerkClusters([A, B, C]);

  assert.strictEqual(
    jerkClusters.length,
    1,
    'bridge must merge all three multi-report records into one badge',
  );
  assert.strictEqual(singleJerks.length, 0);
  assert.strictEqual(
    jerkClusters[0].totalReports,
    15, // 5 + 2 + 8
    'badge must show the sum of all member report counts (5+2+8=15)',
  );
});

// ---------------------------------------------------------------------------
// 5. Two separate clusters with a gap larger than 200 m stay independent
// ---------------------------------------------------------------------------

test('two clusters far apart — bridge is > 200 m from both sides — they stay separate', () => {
  // Cluster group 1: two jerks near BASE (each reports > 1 → cluster badge)
  const g1a = jerk(BASE.lat, BASE.lon, 3);
  const g1b = jerk(north(BASE.lat, BASE.lon, 80).lat, BASE.lon, 4); // 80 m apart → merged

  // Cluster group 2: two jerks ~600 m north of BASE (> 200 m from group 1)
  const far = north(BASE.lat, BASE.lon, 600);
  const g2a = jerk(far.lat, far.lon, 2);
  const g2b = jerk(north(far.lat, far.lon, 80).lat, far.lon, 5); // 80 m apart → merged

  const { jerkClusters, singleJerks } = buildJerkClusters([g1a, g1b, g2a, g2b]);

  assert.strictEqual(
    jerkClusters.length,
    2,
    'two distant cluster groups must remain independent — no spurious bridge merging',
  );
  assert.strictEqual(singleJerks.length, 0);

  const totals = jerkClusters.map((c) => c.totalReports).sort((a, b) => a - b);
  assert.deepStrictEqual(
    totals,
    [7, 7], // group1: 3+4=7, group2: 2+5=7
    'each cluster badge must show only its own group total',
  );
});

// ---------------------------------------------------------------------------
// 6. Transitivity chains longer than 2 hops
// ---------------------------------------------------------------------------

test('four-hop chain: A↔B↔C↔D each 150 m apart, A↔D ~450 m — all four merge into one cluster', () => {
  // A → 150 m → B → 150 m → C → 150 m → D
  // Each adjacent pair is within 200 m; A↔D ≈ 450 m (far outside the threshold).
  const posA = { lat: BASE.lat, lon: BASE.lon };
  const posB = north(posA.lat, posA.lon, 150);
  const posC = north(posB.lat, posB.lon, 150);
  const posD = north(posC.lat, posC.lon, 150);

  const A = jerk(posA.lat, posA.lon, 2);
  const B = jerk(posB.lat, posB.lon, 3);
  const C = jerk(posC.lat, posC.lon, 1);
  const D = jerk(posD.lat, posD.lon, 4);

  const { jerkClusters, singleJerks } = buildJerkClusters([A, B, C, D]);

  assert.strictEqual(
    jerkClusters.length,
    1,
    'four-node chain must all merge into one cluster via transitive union-find',
  );
  assert.strictEqual(singleJerks.length, 0);
  assert.strictEqual(
    jerkClusters[0].totalReports,
    10, // 2+3+1+4
    'four-hop cluster must sum all four report counts',
  );
});
