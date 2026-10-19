/**
 * Unit tests for the jerk-cluster rendering logic in lib/jerkClusters.ts.
 *
 * Covers:
 *   1. Two reports within 200 m collapse to one cluster badge.
 *   2. Two reports > 200 m apart stay as separate single pins.
 *   3. Bridging: A→B 180 m, B→C 180 m, A→C 380 m → all three cluster
 *      together because B bridges A and C.
 *   4. A single lone report renders as a single pin (not a cluster).
 *   5. Non-jerk hazards are excluded from clustering.
 *   6. Empty input returns empty results.
 *   7. Three reports all within 200 m form one cluster with summed counts.
 *   8. backend-merged record (reports > 1, single record) becomes a cluster.
 *   9. Exact 200 m boundary is included in the cluster.
 *  10. Just over 200 m is excluded from the cluster.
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

let _id = 0;
function makeJerk(lat: number, lon: number, reports = 1, note?: string): Hazard {
  return { id: `j${++_id}`, kind: 'jerk', lat, lon, reports, note, createdAt: new Date().toISOString() };
}

/**
 * Move a point approximately `meters` north of the given coordinate.
 * 1 degree of latitude ≈ 111 319 m.
 */
function moveNorth(lat: number, lon: number, meters: number) {
  return { lat: lat + meters / 111_319, lon };
}

// Base coordinate used throughout tests
const BASE = { lat: 37.7749, lon: -122.4194 };

// ---------------------------------------------------------------------------
// Constant
// ---------------------------------------------------------------------------

test('JERK_CLUSTER_METERS is 200', () => {
  assert.strictEqual(JERK_CLUSTER_METERS, 200);
});

// ---------------------------------------------------------------------------
// 1. Two reports within 200 m → one cluster
// ---------------------------------------------------------------------------

test('two reports within 200 m collapse to one cluster badge', () => {
  const a = makeJerk(BASE.lat, BASE.lon);
  const b = makeJerk(BASE.lat + 0.001, BASE.lon); // ~111 m north
  const { jerkClusters, singleJerks } = buildJerkClusters([a, b]);

  assert.strictEqual(jerkClusters.length, 1, 'expected one cluster');
  assert.strictEqual(singleJerks.length, 0, 'expected no singles');
  assert.strictEqual(jerkClusters[0].totalReports, 2);
});

// ---------------------------------------------------------------------------
// 2. Two reports > 200 m apart → two separate single pins
// ---------------------------------------------------------------------------

test('two reports more than 200 m apart stay as separate single pins', () => {
  const a = makeJerk(BASE.lat, BASE.lon);
  const far = moveNorth(BASE.lat, BASE.lon, 400);
  const b = makeJerk(far.lat, far.lon);

  const { jerkClusters, singleJerks } = buildJerkClusters([a, b]);

  assert.strictEqual(jerkClusters.length, 0, 'expected no clusters');
  assert.strictEqual(singleJerks.length, 2, 'expected two single pins');
});

// ---------------------------------------------------------------------------
// 3. Bridging edge case
// ---------------------------------------------------------------------------

test('bridging: A→B 180 m, B→C 180 m, A→C 380 m — all three cluster together', () => {
  // A at base
  const aPos = { lat: BASE.lat, lon: BASE.lon };
  // B is 180 m north of A
  const bPos = moveNorth(aPos.lat, aPos.lon, 180);
  // C is 180 m north of B (so 360 m north of A — well > 200 m from A)
  const cPos = moveNorth(bPos.lat, bPos.lon, 180);

  const a = makeJerk(aPos.lat, aPos.lon);
  const b = makeJerk(bPos.lat, bPos.lon);
  const c = makeJerk(cPos.lat, cPos.lon);

  const { jerkClusters, singleJerks } = buildJerkClusters([a, b, c]);

  assert.strictEqual(jerkClusters.length, 1, 'all three must form one cluster via bridge');
  assert.strictEqual(singleJerks.length, 0, 'expected no singles');
  assert.strictEqual(jerkClusters[0].totalReports, 3);
});

// ---------------------------------------------------------------------------
// 3b. Bridging — all 6 input orderings must produce the same result
// ---------------------------------------------------------------------------

test('bridging: all 6 permutations of [A, B, C] always cluster together', () => {
  // A at base, B 180 m north of A, C 180 m north of B (360 m north of A)
  // A↔B ≈ 180 m (within threshold), B↔C ≈ 180 m (within threshold),
  // A↔C ≈ 360 m (outside threshold) — B is the bridge.
  const aPos = { lat: BASE.lat, lon: BASE.lon };
  const bPos = moveNorth(aPos.lat, aPos.lon, 180);
  const cPos = moveNorth(bPos.lat, bPos.lon, 180);

  // Fresh IDs for this test so the shared counter doesn't interfere
  function makeLocal(lat: number, lon: number): Hazard {
    return { id: `perm-${lat.toFixed(8)}`, kind: 'jerk', lat, lon, reports: 1, createdAt: new Date().toISOString() };
  }

  const A = makeLocal(aPos.lat, aPos.lon);
  const B = makeLocal(bPos.lat, bPos.lon);
  const C = makeLocal(cPos.lat, cPos.lon);

  const permutations: Hazard[][] = [
    [A, B, C],
    [A, C, B],
    [B, A, C],
    [B, C, A],
    [C, A, B],
    [C, B, A],
  ];

  for (const order of permutations) {
    const label = order.map((h) => (h === A ? 'A' : h === B ? 'B' : 'C')).join(',');
    const { jerkClusters, singleJerks } = buildJerkClusters(order);
    assert.strictEqual(
      jerkClusters.length,
      1,
      `order [${label}]: expected 1 cluster, got ${jerkClusters.length}`,
    );
    assert.strictEqual(
      singleJerks.length,
      0,
      `order [${label}]: expected 0 single pins, got ${singleJerks.length}`,
    );
    assert.strictEqual(
      jerkClusters[0].totalReports,
      3,
      `order [${label}]: expected totalReports=3, got ${jerkClusters[0].totalReports}`,
    );
  }
});

// ---------------------------------------------------------------------------
// 4. Single lone report → single pin, not a cluster
// ---------------------------------------------------------------------------

test('a single lone jerk report renders as a single pin, not a cluster', () => {
  const h = makeJerk(BASE.lat, BASE.lon);

  const { jerkClusters, singleJerks } = buildJerkClusters([h]);

  assert.strictEqual(jerkClusters.length, 0, 'lone report must not become a cluster badge');
  assert.strictEqual(singleJerks.length, 1, 'expected one single pin');
  assert.strictEqual(singleJerks[0].id, h.id);
});

// ---------------------------------------------------------------------------
// 5. Non-jerk hazards excluded
// ---------------------------------------------------------------------------

test('non-jerk hazards are ignored by the clustering logic', () => {
  const camera = { id: 'c1', kind: 'camera' as const, lat: BASE.lat, lon: BASE.lon, reports: 1, createdAt: new Date().toISOString() };
  const police = { id: 'p1', kind: 'police' as const, lat: BASE.lat + 0.0001, lon: BASE.lon, reports: 5, createdAt: new Date().toISOString() };
  const jerk = makeJerk(BASE.lat + 0.0002, BASE.lon);

  const { jerkClusters, singleJerks } = buildJerkClusters([camera, police, jerk]);

  assert.strictEqual(jerkClusters.length, 0);
  assert.strictEqual(singleJerks.length, 1, 'only the jerk hazard should appear');
  assert.strictEqual(singleJerks[0].id, jerk.id);
});

// ---------------------------------------------------------------------------
// 6. Empty input
// ---------------------------------------------------------------------------

test('empty hazard list returns empty results', () => {
  const { jerkClusters, singleJerks } = buildJerkClusters([]);
  assert.strictEqual(jerkClusters.length, 0);
  assert.strictEqual(singleJerks.length, 0);
});

// ---------------------------------------------------------------------------
// 7. Three reports all within 200 m → one cluster with summed counts
// ---------------------------------------------------------------------------

test('three reports all within 200 m form one cluster with summed report counts', () => {
  const a = makeJerk(BASE.lat, BASE.lon, 2);           // 2 backend-merged
  const b = makeJerk(BASE.lat + 0.0005, BASE.lon, 3);  // ~55 m, 3 merged
  const c = makeJerk(BASE.lat + 0.001, BASE.lon, 1);   // ~111 m, 1

  const { jerkClusters, singleJerks } = buildJerkClusters([a, b, c]);

  assert.strictEqual(jerkClusters.length, 1);
  assert.strictEqual(singleJerks.length, 0);
  assert.strictEqual(jerkClusters[0].totalReports, 6, 'report counts must be summed');
});

// ---------------------------------------------------------------------------
// 8. Backend-merged single record with reports > 1 becomes a cluster badge
// ---------------------------------------------------------------------------

test('single record with reports > 1 (backend-merged) becomes a cluster badge', () => {
  const merged = makeJerk(BASE.lat, BASE.lon, 5); // one record, 5 reports

  const { jerkClusters, singleJerks } = buildJerkClusters([merged]);

  assert.strictEqual(jerkClusters.length, 1, 'backend-merged record must show as a cluster badge');
  assert.strictEqual(singleJerks.length, 0);
  assert.strictEqual(jerkClusters[0].totalReports, 5);
});

// ---------------------------------------------------------------------------
// 9. Exact 200 m boundary included
// ---------------------------------------------------------------------------

test('reports at exactly 200 m apart are included in the same cluster', () => {
  const a = makeJerk(BASE.lat, BASE.lon);
  const exactly200 = moveNorth(BASE.lat, BASE.lon, 200);
  const b = makeJerk(exactly200.lat, exactly200.lon);

  const { jerkClusters, singleJerks } = buildJerkClusters([a, b]);

  assert.strictEqual(jerkClusters.length, 1, 'exactly 200 m must be within threshold');
  assert.strictEqual(singleJerks.length, 0);
});

// ---------------------------------------------------------------------------
// 10. Just over 200 m is NOT clustered
// ---------------------------------------------------------------------------

test('reports just over 200 m apart are NOT clustered', () => {
  const a = makeJerk(BASE.lat, BASE.lon);
  const just201 = moveNorth(BASE.lat, BASE.lon, 201);
  const b = makeJerk(just201.lat, just201.lon);

  const { jerkClusters, singleJerks } = buildJerkClusters([a, b]);

  assert.strictEqual(jerkClusters.length, 0, '201 m must not cluster');
  assert.strictEqual(singleJerks.length, 2, 'expected two single pins');
});

// ---------------------------------------------------------------------------
// 11. Cluster centroid is the geographic mean of members
// ---------------------------------------------------------------------------

test('cluster centroid is the geographic mean of its members', () => {
  const a = makeJerk(37.0, -122.0);
  const b = makeJerk(37.001, -122.0); // ~111 m north

  const { jerkClusters } = buildJerkClusters([a, b]);
  assert.strictEqual(jerkClusters.length, 1);

  const expectedLat = (37.0 + 37.001) / 2;
  const expectedLon = (-122.0 + -122.0) / 2;
  assert.ok(
    Math.abs(jerkClusters[0].lat - expectedLat) < 1e-9,
    'centroid lat must be the mean',
  );
  assert.ok(
    Math.abs(jerkClusters[0].lon - expectedLon) < 1e-9,
    'centroid lon must be the mean',
  );
});

// ---------------------------------------------------------------------------
// 12. Notes from members are collected in the cluster
// ---------------------------------------------------------------------------

test('cluster collects notes from all member records', () => {
  const a = makeJerk(BASE.lat, BASE.lon, 1, 'cut me off');
  const b = makeJerk(BASE.lat + 0.001, BASE.lon, 1, 'no turn signal');

  const { jerkClusters } = buildJerkClusters([a, b]);
  assert.strictEqual(jerkClusters.length, 1);
  assert.deepStrictEqual(
    [...jerkClusters[0].notes].sort(),
    ['cut me off', 'no turn signal'],
  );
});

// ---------------------------------------------------------------------------
// 13. Two separate clusters stay separate — no cross-contamination
// ---------------------------------------------------------------------------

test('two separate clusters more than 200 m apart remain independent', () => {
  // Cluster 1: two jerks near BASE
  const a1 = makeJerk(BASE.lat, BASE.lon);
  const a2 = makeJerk(BASE.lat + 0.0005, BASE.lon); // ~55 m

  // Cluster 2: two jerks ~500 m north of BASE
  const far = moveNorth(BASE.lat, BASE.lon, 500);
  const b1 = makeJerk(far.lat, far.lon);
  const b2 = makeJerk(far.lat + 0.0005, far.lon); // ~55 m from b1

  const { jerkClusters, singleJerks } = buildJerkClusters([a1, a2, b1, b2]);

  assert.strictEqual(jerkClusters.length, 2, 'expected two independent clusters');
  assert.strictEqual(singleJerks.length, 0);

  const totals = jerkClusters.map((c) => c.totalReports).sort();
  assert.deepStrictEqual(totals, [2, 2]);
});

// ---------------------------------------------------------------------------
// 14. Bridge report at 201 m from each cluster — clusters stay independent
// ---------------------------------------------------------------------------

test('bridge report at 201 m from each cluster does NOT merge them', () => {
  // Cluster A: a single report at BASE
  const a = makeJerk(BASE.lat, BASE.lon);

  // Cluster B: a single report 402 m north of BASE
  const bPos = moveNorth(BASE.lat, BASE.lon, 402);
  const b = makeJerk(bPos.lat, bPos.lon);

  // Bridge: a single report exactly 201 m north of BASE
  //   → 201 m from A (exceeds threshold, no union)
  //   → 201 m from B (exceeds threshold, no union)
  const bridgePos = moveNorth(BASE.lat, BASE.lon, 201);
  const bridge = makeJerk(bridgePos.lat, bridgePos.lon);

  const { jerkClusters, singleJerks } = buildJerkClusters([a, bridge, b]);

  assert.strictEqual(
    jerkClusters.length,
    0,
    'no cluster badges expected — each report is isolated',
  );
  assert.strictEqual(
    singleJerks.length,
    3,
    'all three reports must remain as separate single pins',
  );
});

// ---------------------------------------------------------------------------
// 15. Bridge report at 199 m from each cluster — clusters correctly merge
// ---------------------------------------------------------------------------

test('bridge report at 199 m from each cluster correctly merges them into one', () => {
  // Cluster A: a single report at BASE
  const a = makeJerk(BASE.lat, BASE.lon);

  // Cluster B: a single report 398 m north of BASE
  //   → 398 m from A, so A and B are NOT directly within the 200 m threshold
  const bPos = moveNorth(BASE.lat, BASE.lon, 398);
  const b = makeJerk(bPos.lat, bPos.lon);

  // Bridge: a single report exactly 199 m north of BASE
  //   → 199 m from A (within threshold → union A+bridge)
  //   → 199 m from B (within threshold → union bridge+B)
  //   → all three end up in the same connected component
  const bridgePos = moveNorth(BASE.lat, BASE.lon, 199);
  const bridge = makeJerk(bridgePos.lat, bridgePos.lon);

  const { jerkClusters, singleJerks } = buildJerkClusters([a, bridge, b]);

  assert.strictEqual(
    jerkClusters.length,
    1,
    'bridge within threshold of both clusters must merge all three into one',
  );
  assert.strictEqual(singleJerks.length, 0, 'expected no single pins');
  assert.strictEqual(
    jerkClusters[0].totalReports,
    3,
    'merged cluster must sum all three report counts',
  );
});
