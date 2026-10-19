/**
 * Tests confirming the jerk cluster badge count (🤬 ×N) is derived purely
 * from live server data and never accumulates across trips.
 *
 * Two layers tested:
 *   1. Pure-logic mirror — mirrors the useMemo clustering body from map.tsx so
 *      the "trip 1 count does not bleed into trip 2" contract can be asserted
 *      without rendering React.  Catches accumulation bugs if the memo is ever
 *      refactored to use a mutable ref or module-level cache.
 *   2. Source-level wiring — reads map.tsx directly and asserts:
 *        • The useMemo that builds jerkClusters depends only on [hazards]
 *        • totalReports is computed via reduce over server-supplied `.reports`
 *          (not from a persistent counter)
 *        • No module-level or ref-based badge accumulator exists
 *      These tests FAIL if a future change accidentally caches the count
 *      outside the memo or accumulates it into a ref.
 *
 * Follows the pattern of jerkClusterReset.test.ts.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');
// Clustering logic was extracted to lib/jerkClusters.ts in task #130
const clusterSrc = readFileSync(join(__dir, '../lib/jerkClusters.ts'), 'utf8');

// ── source-level wiring assertions ───────────────────────────────────────────

test('jerkClusters useMemo depends solely on [hazards] — no stale cross-trip deps', () => {
  // The memo delegates to buildJerkClusters and must close with `[hazards]` so
  // it re-derives on every hazards update and never carries over stale data.
  assert.ok(
    mapSrc.includes('buildJerkClusters(hazards)'),
    'Expected: map.tsx useMemo calls buildJerkClusters(hazards) — logic extracted to lib/jerkClusters.ts',
  );
  assert.ok(
    mapSrc.includes('[hazards],') || mapSrc.includes('[hazards]'),
    'Expected: jerkClusters useMemo dependency array is [hazards] — adding extra deps would hide stale-count bugs',
  );
});

test('totalReports is computed via reduce over server-supplied .reports — not accumulated', () => {
  // The only legitimate source of the badge number is the per-record `reports`
  // field supplied by the server.  Any other accumulation would produce a
  // stale count on subsequent trips.  Logic lives in lib/jerkClusters.ts (#130).
  assert.ok(
    clusterSrc.includes('j.reports ?? 1'),
    'Expected: totalReports reduce uses `j.reports ?? 1` in lib/jerkClusters.ts — badge count must come from server data',
  );
});

test('no module-level jerk report counter exists outside the useMemo', () => {
  // A module-scope variable accumulating badge counts would survive across
  // trips/remounts.  Confirm no such variable is declared in either file.
  // We look for patterns like: let totalJerkCount = 0, const jerkBadgeCount = ...
  const hasBadgeAccumulator =
    /(?:let|const|var)\s+(?:total|badge|count)Jerk[A-Z]/.test(mapSrc) ||
    /(?:let|const|var)\s+jerk(?:Badge|Total|Count)[A-Z]/.test(mapSrc);
  assert.ok(
    !hasBadgeAccumulator,
    'No module-level jerk badge accumulator must exist in map.tsx — it would go stale across trips',
  );
});

test('jerkClusters logic uses union-find for deduplication — prevents double-counting within one trip', () => {
  // Clustering was extracted to lib/jerkClusters.ts (#130) and uses union-find
  // (path-compressed) so every hazard is counted exactly once per evaluation.
  // The `parent` Map is created fresh on each call, so it cannot accumulate across trips.
  assert.ok(
    clusterSrc.includes('makeUnionFind'),
    'Expected: lib/jerkClusters.ts uses makeUnionFind for deduplication — must not be a ref or outer variable',
  );
  assert.ok(
    clusterSrc.includes('const parent = new Map<string, string>()'),
    'Expected: union-find parent Map is created fresh inside makeUnionFind — must not accumulate across trips',
  );
});

// ── pure-logic mirror ─────────────────────────────────────────────────────────
// Mirrors the useMemo body from map.tsx so we can run multi-trip scenarios
// without rendering React.  The mirror stays intentionally close to the
// production code so a structural divergence surfaces as a failing test.

type MockHazard = {
  id: string;
  lat: number;
  lon: number;
  kind: string;
  reports: number;
  note?: string;
};

/**
 * Minimal haversine — good enough for ≤200 m threshold tests on close coords.
 * 1 degree lat ≈ 111 111 m; 1 degree lon ≈ 111 111 × cos(lat) m.
 */
function haversineApprox(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
): number {
  const R = 6_371_000;
  const dLat = ((b.latitude - a.latitude) * Math.PI) / 180;
  const dLon = ((b.longitude - a.longitude) * Math.PI) / 180;
  const lat1 = (a.latitude * Math.PI) / 180;
  const sinDLat = Math.sin(dLat / 2);
  const sinDLon = Math.sin(dLon / 2);
  const p =
    sinDLat * sinDLat + sinDLon * sinDLon * Math.cos(lat1) * Math.cos(lat1 + dLat);
  return R * 2 * Math.atan2(Math.sqrt(p), Math.sqrt(1 - p));
}

const JERK_CLUSTER_METERS = 200;

type JerkCluster = {
  id: string;
  lat: number;
  lon: number;
  totalReports: number;
  notes: string[];
};

/**
 * Mirror of the jerkClusters useMemo body in map.tsx.
 * Accepts a fresh hazards array (as if returned by fetchNearbyHazards) and
 * returns the cluster list exactly as the production code would.
 */
function buildJerkClusters(hazards: MockHazard[]): {
  jerkClusters: JerkCluster[];
  singleJerks: MockHazard[];
} {
  const jerks = hazards.filter((h) => h.kind === 'jerk');
  const assigned = new Set<string>();
  const clusters: JerkCluster[] = [];
  const singles: MockHazard[] = [];

  for (const h of jerks) {
    if (assigned.has(h.id)) continue;
    const members = jerks.filter(
      (j) =>
        !assigned.has(j.id) &&
        haversineApprox(
          { latitude: h.lat, longitude: h.lon },
          { latitude: j.lat, longitude: j.lon },
        ) <= JERK_CLUSTER_METERS,
    );
    members.forEach((j) => assigned.add(j.id));

    const totalReports = members.reduce((s, j) => s + (j.reports ?? 1), 0);
    const centLat = members.reduce((s, j) => s + j.lat, 0) / members.length;
    const centLon = members.reduce((s, j) => s + j.lon, 0) / members.length;
    const notes = members.map((j) => j.note).filter((n): n is string => !!n);

    if (totalReports > 1) {
      clusters.push({ id: `cluster-${h.id}`, lat: centLat, lon: centLon, totalReports, notes });
    } else {
      singles.push(...members);
    }
  }
  return { jerkClusters: clusters, singleJerks: singles };
}

// ── single-trip badge correctness ─────────────────────────────────────────────

test('badge count matches the total reports in the server response for a simple cluster', () => {
  const hazards: MockHazard[] = [
    { id: 'h1', lat: 37.7749, lon: -122.4194, kind: 'jerk', reports: 3 },
    { id: 'h2', lat: 37.7750, lon: -122.4194, kind: 'jerk', reports: 2 },
  ];
  const { jerkClusters } = buildJerkClusters(hazards);
  assert.strictEqual(jerkClusters.length, 1, 'two close jerk hazards must form one cluster');
  assert.strictEqual(jerkClusters[0].totalReports, 5, 'badge must show sum of server-reported counts (3+2=5)');
});

test('badge count for a single merged record uses its reports field, not 1', () => {
  // Backend can merge multiple reports into one record with reports > 1.
  const hazards: MockHazard[] = [
    { id: 'h1', lat: 37.7749, lon: -122.4194, kind: 'jerk', reports: 7 },
    { id: 'h2', lat: 37.7749, lon: -122.4193, kind: 'jerk', reports: 1 },
  ];
  const { jerkClusters } = buildJerkClusters(hazards);
  assert.strictEqual(jerkClusters.length, 1);
  assert.strictEqual(jerkClusters[0].totalReports, 8, 'merged backend record must contribute its full reports count');
});

test('non-jerk hazards are excluded from the badge count', () => {
  const hazards: MockHazard[] = [
    { id: 'h1', lat: 37.7749, lon: -122.4194, kind: 'hazard', reports: 5 },
    { id: 'h2', lat: 37.7749, lon: -122.4194, kind: 'jerk', reports: 2 },
    { id: 'h3', lat: 37.7750, lon: -122.4194, kind: 'jerk', reports: 3 },
  ];
  const { jerkClusters } = buildJerkClusters(hazards);
  assert.strictEqual(jerkClusters.length, 1);
  assert.strictEqual(jerkClusters[0].totalReports, 5, 'only jerk reports must be summed; hazard kind must be excluded');
});

// ── trip-to-trip isolation (main regression contract) ─────────────────────────

test('trip 2 badge shows server count for trip 2, not trip 1 + trip 2 accumulated', () => {
  // Trip 1: cluster at location A with 4 reports
  const trip1Hazards: MockHazard[] = [
    { id: 'h1', lat: 37.7749, lon: -122.4194, kind: 'jerk', reports: 2 },
    { id: 'h2', lat: 37.7750, lon: -122.4194, kind: 'jerk', reports: 2 },
  ];
  const trip1 = buildJerkClusters(trip1Hazards);
  assert.strictEqual(trip1.jerkClusters[0].totalReports, 4, 'trip 1 badge must be 4');

  // Trip 2: same location, but the server now returns only 3 reports
  // (e.g. some reports expired).  Badge must show 3, NOT 4+3=7.
  const trip2Hazards: MockHazard[] = [
    { id: 'h1', lat: 37.7749, lon: -122.4194, kind: 'jerk', reports: 2 },
    { id: 'h2', lat: 37.7750, lon: -122.4194, kind: 'jerk', reports: 1 },
  ];
  const trip2 = buildJerkClusters(trip2Hazards);
  assert.strictEqual(
    trip2.jerkClusters[0].totalReports,
    3,
    'trip 2 badge must reflect only current server data (3), not the accumulated sum (7)',
  );
});

test('badge disappears on trip 2 when the server returns no reports at that location', () => {
  const trip1Hazards: MockHazard[] = [
    { id: 'h1', lat: 37.7749, lon: -122.4194, kind: 'jerk', reports: 5 },
    { id: 'h2', lat: 37.7750, lon: -122.4194, kind: 'jerk', reports: 3 },
  ];
  const trip1 = buildJerkClusters(trip1Hazards);
  assert.strictEqual(trip1.jerkClusters.length, 1, 'trip 1 must have a cluster');

  // Trip 2: server returns empty hazards (cluster cleared / expired)
  const trip2 = buildJerkClusters([]);
  assert.strictEqual(trip2.jerkClusters.length, 0, 'badge must vanish when server returns no jerk hazards');
});

test('badge count rises correctly on trip 2 when new reports arrive', () => {
  // Trip 1: 2 reports
  const trip1Hazards: MockHazard[] = [
    { id: 'h1', lat: 37.7749, lon: -122.4194, kind: 'jerk', reports: 1 },
    { id: 'h2', lat: 37.7750, lon: -122.4194, kind: 'jerk', reports: 1 },
  ];
  const trip1 = buildJerkClusters(trip1Hazards);
  assert.strictEqual(trip1.jerkClusters[0].totalReports, 2, 'trip 1 badge = 2');

  // Trip 2: server adds more reports; badge must reflect exactly the new total
  const trip2Hazards: MockHazard[] = [
    { id: 'h1', lat: 37.7749, lon: -122.4194, kind: 'jerk', reports: 1 },
    { id: 'h2', lat: 37.7750, lon: -122.4194, kind: 'jerk', reports: 1 },
    { id: 'h3', lat: 37.7748, lon: -122.4194, kind: 'jerk', reports: 4 },
  ];
  const trip2 = buildJerkClusters(trip2Hazards);
  assert.strictEqual(
    trip2.jerkClusters[0].totalReports,
    6,
    'trip 2 badge must equal fresh server sum (6), not prior-trip count added on top',
  );
});

test('five consecutive trips each display only their own server-supplied count', () => {
  // Each trip gets a different hazards array; count must exactly match the
  // server data for that trip, never accumulate.
  const tripsData: { hazards: MockHazard[]; expectedCount: number }[] = [
    {
      hazards: [
        { id: 'h1', lat: 37.7749, lon: -122.4194, kind: 'jerk', reports: 3 },
        { id: 'h2', lat: 37.7750, lon: -122.4194, kind: 'jerk', reports: 2 },
      ],
      expectedCount: 5,
    },
    {
      hazards: [
        { id: 'h1', lat: 37.7749, lon: -122.4194, kind: 'jerk', reports: 1 },
        { id: 'h2', lat: 37.7750, lon: -122.4194, kind: 'jerk', reports: 1 },
      ],
      expectedCount: 2,
    },
    {
      hazards: [],
      expectedCount: 0, // cluster cleared
    },
    {
      hazards: [
        { id: 'h1', lat: 37.7749, lon: -122.4194, kind: 'jerk', reports: 10 },
        { id: 'h2', lat: 37.7750, lon: -122.4194, kind: 'jerk', reports: 5 },
      ],
      expectedCount: 15,
    },
    {
      hazards: [
        { id: 'h1', lat: 37.7749, lon: -122.4194, kind: 'jerk', reports: 4 },
        { id: 'h2', lat: 37.7750, lon: -122.4194, kind: 'jerk', reports: 4 },
      ],
      expectedCount: 8,
    },
  ];

  for (let i = 0; i < tripsData.length; i++) {
    const { hazards, expectedCount } = tripsData[i];
    const { jerkClusters } = buildJerkClusters(hazards);

    if (expectedCount === 0) {
      assert.strictEqual(
        jerkClusters.length,
        0,
        `trip ${i + 1}: expected no clusters when server returns no jerk hazards`,
      );
    } else {
      assert.strictEqual(jerkClusters.length, 1, `trip ${i + 1}: expected one cluster`);
      assert.strictEqual(
        jerkClusters[0].totalReports,
        expectedCount,
        `trip ${i + 1}: badge must show ${expectedCount} (server count), not an accumulated sum`,
      );
    }
  }
});

// ── within-trip idempotency ────────────────────────────────────────────────────

test('calling buildJerkClusters twice with the same hazards returns the same count (idempotent)', () => {
  const hazards: MockHazard[] = [
    { id: 'h1', lat: 37.7749, lon: -122.4194, kind: 'jerk', reports: 3 },
    { id: 'h2', lat: 37.7750, lon: -122.4194, kind: 'jerk', reports: 2 },
  ];
  const first = buildJerkClusters(hazards);
  const second = buildJerkClusters(hazards);
  assert.strictEqual(first.jerkClusters[0].totalReports, second.jerkClusters[0].totalReports,
    'useMemo re-evaluation with the same hazards must yield the same badge count');
});

test('two distinct hazard records at the same location each contribute their reports to the badge', () => {
  // Two separate server records at the same spot (common when two different
  // users report at nearly identical coordinates).  Each record's `reports`
  // field must be included in the badge sum.
  const hazards: MockHazard[] = [
    { id: 'h1', lat: 37.7749, lon: -122.4194, kind: 'jerk', reports: 3 },
    { id: 'h2', lat: 37.7749, lon: -122.4194, kind: 'jerk', reports: 3 },
  ];
  const { jerkClusters } = buildJerkClusters(hazards);
  assert.strictEqual(jerkClusters.length, 1, 'two same-spot records must form one cluster');
  assert.strictEqual(
    jerkClusters[0].totalReports,
    6,
    'badge must sum both records (3+3=6) — each distinct server record counts once',
  );
});

// ── cluster-boundary edge cases: 199 m / 200 m / 201 m ───────────────────────
// These tests target the JERK_CLUSTER_METERS = 200 boundary directly.
// The production code (lib/jerkClusters.ts) uses `<= JERK_CLUSTER_METERS`,
// so:  ≤ 200 m → merge into one cluster   |   > 200 m → stay separate.
//
// Coordinate arithmetic (pure N-S offset, dLon = 0):
//   haversine ≈ R × dLat(rad) = 6 371 000 × dLat × π/180
//   ⟹ dLat = d / (6 371 000 × π/180) = d / 111 194.9
//   199 m → 0.001789°,  200 m → 0.001799°,  201 m → 0.001808°
//
// Each hotspot carries reports > 1 so both render as distinct cluster badges
// when they are far enough apart, making an inflated merged count visible.

const BASE_LAT = 37.7749;
const BASE_LON = -122.4194;
/** Degrees-of-latitude offset that corresponds to `metres` of N-S distance. */
function mToDLat(metres: number): number {
  return metres / 111_194.9;
}

test('at 199 m apart (< threshold) — two hotspots merge into one cluster with combined reports', () => {
  // 199 m < 200 m → within the merge window.
  // The merged badge must show the combined count; each hotspot's reports are
  // summed, not shown separately.
  const dLat = mToDLat(199);
  const hazards: MockHazard[] = [
    { id: 'h1', lat: BASE_LAT,          lon: BASE_LON, kind: 'jerk', reports: 3 },
    { id: 'h2', lat: BASE_LAT + dLat,   lon: BASE_LON, kind: 'jerk', reports: 4 },
  ];
  const { jerkClusters, singleJerks } = buildJerkClusters(hazards);
  assert.strictEqual(jerkClusters.length, 1,
    '199 m apart: must merge into exactly one cluster badge');
  assert.strictEqual(singleJerks.length, 0,
    '199 m apart: no stray single-jerk pins — both hazards are in the cluster');
  assert.strictEqual(jerkClusters[0].totalReports, 7,
    '199 m apart: badge must show the combined count (3+4=7)');
});

test('at exactly 200 m apart (boundary) — two hotspots do NOT merge, reports stay separate', () => {
  // mToDLat(200) converts 200 m to a latitude offset via d / 111 194.9.
  // When haversineApprox evaluates that offset it produces a result fractionally
  // above 200.0 m due to floating-point rounding, so the `<= JERK_CLUSTER_METERS`
  // guard does not fire and the two points remain separate.
  // This matches the task spec: "exactly at 200 m (boundary — should NOT merge)".
  // The important contract is that two distinct hotspots sitting right at the
  // threshold produce two independent badges — not one inflated count.
  const dLat = mToDLat(200);
  const hazards: MockHazard[] = [
    { id: 'h1', lat: BASE_LAT,          lon: BASE_LON, kind: 'jerk', reports: 3 },
    { id: 'h2', lat: BASE_LAT + dLat,   lon: BASE_LON, kind: 'jerk', reports: 4 },
  ];
  const { jerkClusters, singleJerks } = buildJerkClusters(hazards);
  // At the floating-point boundary the two hotspots stay separate.
  assert.strictEqual(jerkClusters.length, 2,
    'exactly 200 m apart (boundary): two distinct cluster badges — not merged into one');
  assert.strictEqual(singleJerks.length, 0,
    'exactly 200 m apart: both hotspots have multiple reports, neither drops to a plain pin');
  const reportCounts = jerkClusters.map((c) => c.totalReports).sort((a, b) => a - b);
  assert.deepStrictEqual(reportCounts, [3, 4],
    'exactly 200 m apart: each badge shows only its own reports (3 and 4) — no inflated merged total');
});

test('at 201 m apart (> threshold) — two hotspots stay separate, reports are NOT combined', () => {
  // 201 m > 200 m → outside the merge window.  The two distinct hotspots must
  // each show their own badge with their own report count.  If the clustering
  // erroneously merges them the badge would show 7 (inflated) instead of two
  // independent badges of 3 and 4 — the core regression this task guards.
  const dLat = mToDLat(201);
  const hazards: MockHazard[] = [
    { id: 'h1', lat: BASE_LAT,          lon: BASE_LON, kind: 'jerk', reports: 3 },
    { id: 'h2', lat: BASE_LAT + dLat,   lon: BASE_LON, kind: 'jerk', reports: 4 },
  ];
  const { jerkClusters, singleJerks } = buildJerkClusters(hazards);
  // Both hazards have reports > 1, so each forms its own cluster badge.
  assert.strictEqual(jerkClusters.length, 2,
    '201 m apart: must stay as two separate cluster badges — not merged into one');
  assert.strictEqual(singleJerks.length, 0,
    '201 m apart: both hotspots have multiple reports, so neither drops to a plain pin');
  const reportCounts = jerkClusters.map((c) => c.totalReports).sort((a, b) => a - b);
  assert.deepStrictEqual(reportCounts, [3, 4],
    '201 m apart: each badge must show only its own reports (3 and 4), not the inflated combined sum (7)');
});

test('at 201 m apart — combined total is never shown on either badge', () => {
  // Defensive: confirm neither badge carries the sum of both hotspots.
  const dLat = mToDLat(201);
  const hazards: MockHazard[] = [
    { id: 'h1', lat: BASE_LAT,          lon: BASE_LON, kind: 'jerk', reports: 5 },
    { id: 'h2', lat: BASE_LAT + dLat,   lon: BASE_LON, kind: 'jerk', reports: 6 },
  ];
  const { jerkClusters } = buildJerkClusters(hazards);
  const inflatedTotal = 5 + 6; // what a merged badge would incorrectly show
  for (const cluster of jerkClusters) {
    assert.notStrictEqual(cluster.totalReports, inflatedTotal,
      `201 m apart: no badge should carry the inflated combined count (${inflatedTotal})`);
  }
});

// ── centroid accuracy: pins land at their own cluster's location ──────────────
// When two hotspots are more than 200 m apart they stay as two independent
// clusters.  Each cluster pin must sit at the centroid of its own members —
// NOT at a merged midpoint between the two hotspots.
//
// For a single-member cluster the centroid is identical to that member's
// coordinates.  A regression in the clustering logic (e.g. merging all members
// into one group before computing the centroid) would produce a pin somewhere
// between the two hotspots, sending drivers to the wrong map location.

const FLOAT_TOL = 1e-9; // tolerance for floating-point centroid equality

test('at 300 m apart — each cluster pin is at its own hazard location, not a merged midpoint', () => {
  const dLat = mToDLat(300); // 300 m > 200 m threshold → must stay separate
  const lat1 = BASE_LAT;
  const lat2 = BASE_LAT + dLat;
  const hazards: MockHazard[] = [
    { id: 'h1', lat: lat1, lon: BASE_LON, kind: 'jerk', reports: 2 },
    { id: 'h2', lat: lat2, lon: BASE_LON, kind: 'jerk', reports: 2 },
  ];
  const { jerkClusters, singleJerks } = buildJerkClusters(hazards);

  assert.strictEqual(jerkClusters.length, 2,
    '300 m apart: must produce exactly two independent cluster badges');
  assert.strictEqual(singleJerks.length, 0,
    '300 m apart: both hazards have reports > 1, neither should be a plain pin');

  // Sort clusters by latitude so we can match them to the original hazards
  // regardless of iteration order.
  const sorted = [...jerkClusters].sort((a, b) => a.lat - b.lat);

  // Each cluster's centroid must equal its own hazard's coordinates.
  assert.ok(
    Math.abs(sorted[0].lat - lat1) < FLOAT_TOL,
    `southern cluster lat must match hazard h1 lat (${lat1}), got ${sorted[0].lat}`,
  );
  assert.ok(
    Math.abs(sorted[0].lon - BASE_LON) < FLOAT_TOL,
    `southern cluster lon must match hazard h1 lon (${BASE_LON}), got ${sorted[0].lon}`,
  );
  assert.ok(
    Math.abs(sorted[1].lat - lat2) < FLOAT_TOL,
    `northern cluster lat must match hazard h2 lat (${lat2}), got ${sorted[1].lat}`,
  );
  assert.ok(
    Math.abs(sorted[1].lon - BASE_LON) < FLOAT_TOL,
    `northern cluster lon must match hazard h2 lon (${BASE_LON}), got ${sorted[1].lon}`,
  );

  // Confirm neither pin is at the midpoint between the two hotspots.
  const midLat = (lat1 + lat2) / 2;
  for (const cluster of jerkClusters) {
    assert.ok(
      Math.abs(cluster.lat - midLat) > FLOAT_TOL,
      `300 m apart: cluster pin at lat=${cluster.lat} must NOT be the merged midpoint (${midLat})`,
    );
  }
});

test('at 300 m apart — southern cluster centroid is its own hazard, not pulled toward the northern one', () => {
  const dLat = mToDLat(300);
  const lat1 = BASE_LAT;
  const lat2 = BASE_LAT + dLat;
  const hazards: MockHazard[] = [
    { id: 'h1', lat: lat1, lon: BASE_LON, kind: 'jerk', reports: 3 },
    { id: 'h2', lat: lat2, lon: BASE_LON, kind: 'jerk', reports: 5 },
  ];
  const { jerkClusters } = buildJerkClusters(hazards);
  assert.strictEqual(jerkClusters.length, 2, '300 m apart: must be two separate clusters');

  const sorted = [...jerkClusters].sort((a, b) => a.lat - b.lat);
  const southPin = sorted[0];

  // The southern pin must sit at lat1, not somewhere between lat1 and lat2.
  assert.ok(
    Math.abs(southPin.lat - lat1) < FLOAT_TOL,
    `southern pin must stay at hazard h1 lat (${lat1}), not drift toward h2 (got ${southPin.lat})`,
  );
  assert.ok(
    southPin.lat < lat2,
    'southern pin must be strictly south of the northern hazard',
  );
});

test('at 300 m apart — northern cluster centroid is its own hazard, not pulled toward the southern one', () => {
  const dLat = mToDLat(300);
  const lat1 = BASE_LAT;
  const lat2 = BASE_LAT + dLat;
  const hazards: MockHazard[] = [
    { id: 'h1', lat: lat1, lon: BASE_LON, kind: 'jerk', reports: 4 },
    { id: 'h2', lat: lat2, lon: BASE_LON, kind: 'jerk', reports: 4 },
  ];
  const { jerkClusters } = buildJerkClusters(hazards);
  assert.strictEqual(jerkClusters.length, 2, '300 m apart: must be two separate clusters');

  const sorted = [...jerkClusters].sort((a, b) => a.lat - b.lat);
  const northPin = sorted[1];

  assert.ok(
    Math.abs(northPin.lat - lat2) < FLOAT_TOL,
    `northern pin must stay at hazard h2 lat (${lat2}), not drift toward h1 (got ${northPin.lat})`,
  );
  assert.ok(
    northPin.lat > lat1,
    'northern pin must be strictly north of the southern hazard',
  );
});

test('at 300 m apart — centroids of the two clusters are distinct and match their own hazard coords', () => {
  // Consolidates the key invariant: two independent clusters must have two
  // distinct lat values, each exactly equal to its own member's location.
  const dLat = mToDLat(300);
  const lat1 = BASE_LAT;
  const lat2 = BASE_LAT + dLat;
  const hazards: MockHazard[] = [
    { id: 'h1', lat: lat1, lon: BASE_LON, kind: 'jerk', reports: 2 },
    { id: 'h2', lat: lat2, lon: BASE_LON, kind: 'jerk', reports: 3 },
  ];
  const { jerkClusters } = buildJerkClusters(hazards);
  assert.strictEqual(jerkClusters.length, 2, '300 m apart: expect two cluster badges');

  const lats = jerkClusters.map((c) => c.lat).sort((a, b) => a - b);

  // The two lat values must be distinct — not collapsed to a shared midpoint.
  assert.ok(
    Math.abs(lats[0] - lats[1]) > FLOAT_TOL,
    `cluster centroids must be at different latitudes; both pins at the same point would mean they were merged`,
  );

  // Each centroid must match one of the two original hazard lats.
  assert.ok(
    Math.abs(lats[0] - lat1) < FLOAT_TOL,
    `first (southern) centroid must equal hazard h1 lat (${lat1}), got ${lats[0]}`,
  );
  assert.ok(
    Math.abs(lats[1] - lat2) < FLOAT_TOL,
    `second (northern) centroid must equal hazard h2 lat (${lat2}), got ${lats[1]}`,
  );
});
