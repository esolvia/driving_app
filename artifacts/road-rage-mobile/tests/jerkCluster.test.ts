/**
 * Unit tests for jerk-cluster proximity warning deduplication.
 *
 * Verifies that:
 *   1. A warning fires exactly once when the car enters a cluster's range.
 *   2. Repeated carPos updates inside the same cluster do NOT re-fire.
 *   3. A second distinct cluster triggers its own separate warning.
 *   4. A single-report "cluster" (< 2 reports) never fires.
 *   5. A cluster outside 400 m does not fire.
 *   6. The warnedSet is mutated by the first hit so subsequent calls see it.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkJerkClusterProximity,
  isCellWarned,
  cellKeyFor,
  buildCellMap,
  JERK_CLUSTER_RADIUS_METERS,
  JERK_CLUSTER_MIN_REPORTS,
} from '../lib/jerkCluster';
import { buildJerkClusters } from '../lib/jerkClusters';
import type { Hazard } from '../lib/hazardsApi';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** A car position well inside cluster A (within 400 m). */
const CAR_NEAR_A = { latitude: 37.7749, longitude: -122.4194 };

/**
 * Three jerk hazards that all snap to the same grid cell as CAR_NEAR_A.
 * Offsets are tiny (<< 110 m) so they share a cell key.
 */
const CLUSTER_A = [
  { lat: 37.7749, lon: -122.4194 },
  { lat: 37.7750, lon: -122.4193 },
  { lat: 37.7748, lon: -122.4195 },
];

/**
 * Two jerk hazards ~800 m away from CAR_NEAR_A — a second distinct cluster.
 * Lat offset of ~0.008° ≈ 890 m N.
 */
const CLUSTER_B_CENTER = { lat: 37.7829, lon: -122.4194 };
const CLUSTER_B = [
  { lat: 37.7829, lon: -122.4194 },
  { lat: 37.7830, lon: -122.4193 },
];

/** Car position directly under cluster B. */
const CAR_NEAR_B = { latitude: 37.7829, longitude: -122.4194 };

// ---------------------------------------------------------------------------
// cellKeyFor
// ---------------------------------------------------------------------------

test('cellKeyFor produces the same key for coordinates within the same ~110m cell', () => {
  // Two points <110 m apart should round to the same key
  const k1 = cellKeyFor(37.7749, -122.4194);
  const k2 = cellKeyFor(37.7750, -122.4193); // ~14 m away
  assert.strictEqual(k1, k2, 'nearby points must share a cell key');
});

test('cellKeyFor produces different keys for coordinates in different cells', () => {
  const kA = cellKeyFor(37.7749, -122.4194);
  const kB = cellKeyFor(37.7829, -122.4194); // ~890 m N
  assert.notStrictEqual(kA, kB, 'distant points must have different cell keys');
});

// ---------------------------------------------------------------------------
// buildCellMap
// ---------------------------------------------------------------------------

test('buildCellMap groups nearby hazards into the same cell', () => {
  const cells = buildCellMap(CLUSTER_A);
  assert.strictEqual(cells.size, 1, 'all three hazards belong to one cell');
  const [bucket] = [...cells.values()];
  assert.strictEqual(bucket!.length, 3);
});

test('buildCellMap separates distant hazards into different cells', () => {
  const cells = buildCellMap([...CLUSTER_A, ...CLUSTER_B]);
  assert.strictEqual(cells.size, 2, 'two distinct cells expected');
});

test('buildCellMap returns an empty map for no hazards', () => {
  assert.strictEqual(buildCellMap([]).size, 0);
});

// ---------------------------------------------------------------------------
// JERK_CLUSTER_RADIUS_METERS / JERK_CLUSTER_MIN_REPORTS constants
// ---------------------------------------------------------------------------

test('JERK_CLUSTER_RADIUS_METERS is 400', () => {
  assert.strictEqual(JERK_CLUSTER_RADIUS_METERS, 400);
});

test('JERK_CLUSTER_MIN_REPORTS is 2', () => {
  assert.strictEqual(JERK_CLUSTER_MIN_REPORTS, 2);
});

// ---------------------------------------------------------------------------
// checkJerkClusterProximity — single cluster, deduplication
// ---------------------------------------------------------------------------

test('fires a warning when car enters a cluster (2+ reports, ≤400 m)', () => {
  const warned = new Set<string>();
  const result = checkJerkClusterProximity(CLUSTER_A, CAR_NEAR_A, warned);
  assert.ok(result !== null, 'expected a warning');
  assert.strictEqual(result.count, 3);
});

test('warning fires exactly once — repeated calls with same carPos return null', () => {
  const warned = new Set<string>();

  // First update — should warn
  const first = checkJerkClusterProximity(CLUSTER_A, CAR_NEAR_A, warned);
  assert.ok(first !== null, 'first proximity check must fire');

  // Multiple subsequent updates within the same cluster — must NOT re-fire
  for (let i = 0; i < 5; i++) {
    const repeat = checkJerkClusterProximity(CLUSTER_A, CAR_NEAR_A, warned);
    assert.strictEqual(repeat, null, `repeat call ${i + 1} must return null`);
  }
});

test('warnedSet is mutated with the cell key on the first hit', () => {
  const warned = new Set<string>();
  const result = checkJerkClusterProximity(CLUSTER_A, CAR_NEAR_A, warned);
  assert.ok(result !== null);
  assert.ok(warned.has(result.cellKey), 'cellKey must be recorded in warnedSet');
});

test('second distinct cluster triggers its own separate warning', () => {
  const warned = new Set<string>();
  const allHazards = [...CLUSTER_A, ...CLUSTER_B];

  // Warn about cluster A first
  const warnA = checkJerkClusterProximity(CLUSTER_A, CAR_NEAR_A, warned);
  assert.ok(warnA !== null, 'cluster A warning expected');

  // Move near cluster B — should now warn about B
  const warnB = checkJerkClusterProximity(allHazards, CAR_NEAR_B, warned);
  assert.ok(warnB !== null, 'cluster B warning expected');
  assert.notStrictEqual(warnA.cellKey, warnB.cellKey, 'cell keys must differ');
});

test('cluster A does not re-fire after car moves near cluster B', () => {
  const warned = new Set<string>();
  const allHazards = [...CLUSTER_A, ...CLUSTER_B];

  // Warn A, then move to B
  checkJerkClusterProximity(CLUSTER_A, CAR_NEAR_A, warned);
  checkJerkClusterProximity(allHazards, CAR_NEAR_B, warned);

  // Move back near A — must NOT fire again
  const backToA = checkJerkClusterProximity(allHazards, CAR_NEAR_A, warned);
  assert.strictEqual(backToA, null, 'cluster A must not re-fire after returning to its area');
});

// ---------------------------------------------------------------------------
// checkJerkClusterProximity — edge cases
// ---------------------------------------------------------------------------

test('single-report cell (< 2) never fires a warning', () => {
  const warned = new Set<string>();
  const loner = [{ lat: CAR_NEAR_A.latitude, lon: CAR_NEAR_A.longitude }];
  const result = checkJerkClusterProximity(loner, CAR_NEAR_A, warned);
  assert.strictEqual(result, null, 'lone report must not trigger a cluster warning');
});

test('cluster outside 400 m does not fire', () => {
  const warned = new Set<string>();
  // CAR_NEAR_A is ~890 m from CLUSTER_B
  const result = checkJerkClusterProximity(CLUSTER_B, CAR_NEAR_A, warned);
  assert.strictEqual(result, null, 'out-of-range cluster must not fire');
});

test('returns null when hazard list is empty', () => {
  const warned = new Set<string>();
  const result = checkJerkClusterProximity([], CAR_NEAR_A, warned);
  assert.strictEqual(result, null);
});

test('returns null when all clusters are already in warnedSet', () => {
  const warned = new Set<string>();
  // Pre-populate both cluster keys
  const cells = buildCellMap([...CLUSTER_A, ...CLUSTER_B]);
  for (const key of cells.keys()) warned.add(key);

  const result = checkJerkClusterProximity(
    [...CLUSTER_A, ...CLUSTER_B],
    CAR_NEAR_A,
    warned,
  );
  assert.strictEqual(result, null, 'all clusters already warned — nothing new');
});

// ---------------------------------------------------------------------------
// Walking-mode suppression (guard lives in map.tsx — tested via caller pattern)
// ---------------------------------------------------------------------------

test('checkJerkClusterProximity is NOT called in walking mode — caller pattern test', () => {
  /**
   * The guard `if (travelMode === 'walking') return;` lives in the map.tsx
   * useEffect, not inside checkJerkClusterProximity itself (the function is
   * mode-agnostic). This test validates the contract: when travelMode is
   * 'walking', the caller must skip checkJerkClusterProximity entirely so
   * pedestrians are never warned about nearby aggressive drivers.
   *
   * We simulate the caller's decision logic here so the rule is encoded as a
   * regression test.
   */
  function callerShouldCheckClusters(
    travelMode: 'driving' | 'walking',
    hazards: { lat: number; lon: number }[],
    carPos: { latitude: number; longitude: number },
    warnedSet: Set<string>,
  ) {
    // This mirrors the guard added to map.tsx (#173)
    if (travelMode === 'walking') return null;
    return checkJerkClusterProximity(hazards, carPos, warnedSet);
  }

  const warned = new Set<string>();

  // Walking mode — must return null regardless of cluster proximity
  const walkResult = callerShouldCheckClusters('walking', CLUSTER_A, CAR_NEAR_A, warned);
  assert.strictEqual(walkResult, null, 'walking mode must never fire a jerk cluster warning');
  assert.strictEqual(warned.size, 0, 'warnedSet must remain empty during a walk');

  // Driving mode — same position, same cluster should warn
  const driveResult = callerShouldCheckClusters('driving', CLUSTER_A, CAR_NEAR_A, warned);
  assert.ok(driveResult !== null, 'driving mode must still fire the cluster warning');
});

test('simulates 10 rapid GPS ticks near the same cluster — fires exactly once', () => {
  const warned = new Set<string>();
  let fireCount = 0;

  // Slightly vary position on each tick, all within 50 m of cluster centroid
  for (let i = 0; i < 10; i++) {
    const jitter = i * 0.00005; // ~5 m per step
    const pos = { latitude: CAR_NEAR_A.latitude + jitter, longitude: CAR_NEAR_A.longitude };
    const result = checkJerkClusterProximity(CLUSTER_A, pos, warned);
    if (result !== null) fireCount++;
  }

  assert.strictEqual(fireCount, 1, 'exactly one warning across 10 GPS ticks');
});

// ---------------------------------------------------------------------------
// Hazard refresh — new array reference, same cluster data
// ---------------------------------------------------------------------------

test('hazard refresh with a new array reference does not re-fire a warned cluster', () => {
  const warned = new Set<string>();

  // First call — fires the warning for cluster A
  const first = checkJerkClusterProximity(CLUSTER_A, CAR_NEAR_A, warned);
  assert.ok(first !== null, 'initial proximity check must fire');

  // Simulate a hazard refresh: spread into a fresh array (new reference, same reports)
  const refreshedHazards = [...CLUSTER_A];
  const second = checkJerkClusterProximity(refreshedHazards, CAR_NEAR_A, warned);
  assert.strictEqual(
    second,
    null,
    'new hazard array reference must not re-fire an already-warned cluster',
  );
});

test('reordering the hazard array yields the same cell key — deduplication is order-independent', () => {
  // The cluster key is derived from cellKeyFor(lat, lon) — a pure grid snap.
  // Shuffling the input array must not change which key is produced.
  const originalOrder = [...CLUSTER_A];
  const reversedOrder = [...CLUSTER_A].reverse();
  const shuffledOrder = [CLUSTER_A[2]!, CLUSTER_A[0]!, CLUSTER_A[1]!];

  const warnedOriginal = new Set<string>();
  const warnedReversed = new Set<string>();
  const warnedShuffled = new Set<string>();

  const r1 = checkJerkClusterProximity(originalOrder, CAR_NEAR_A, warnedOriginal);
  const r2 = checkJerkClusterProximity(reversedOrder, CAR_NEAR_A, warnedReversed);
  const r3 = checkJerkClusterProximity(shuffledOrder, CAR_NEAR_A, warnedShuffled);

  assert.ok(r1 !== null, 'original order must fire');
  assert.ok(r2 !== null, 'reversed order must fire');
  assert.ok(r3 !== null, 'shuffled order must fire');

  // All three must produce the same stable cell key
  assert.strictEqual(r1.cellKey, r2.cellKey, 'reversed order must produce same cell key as original');
  assert.strictEqual(r1.cellKey, r3.cellKey, 'shuffled order must produce same cell key as original');
});

test('poll refresh with reordered hazards does not re-fire a warned cluster', () => {
  // Simulate: car warned about a cluster, then a mid-trip poll returns the same
  // hazards in a different order. The warning must not re-fire.
  const warned = new Set<string>();

  // Initial poll fires the warning
  const first = checkJerkClusterProximity([...CLUSTER_A], CAR_NEAR_A, warned);
  assert.ok(first !== null, 'initial poll must warn');

  // Mid-trip poll returns same reports in reverse order (new array reference + reordered)
  const pollRefresh = [...CLUSTER_A].reverse();
  const second = checkJerkClusterProximity(pollRefresh, CAR_NEAR_A, warned);
  assert.strictEqual(
    second,
    null,
    'reordered poll refresh must not re-fire an already-warned cluster',
  );

  // Verify the warned set still holds exactly one key
  assert.strictEqual(warned.size, 1, 'warnedSet must have exactly one entry');
  assert.strictEqual(warned.has(first.cellKey), true, 'original cell key must still be present');
});

// ---------------------------------------------------------------------------
// GPS drift stability — boundary-crossing regression (task #658)
//
// cellKeyFor rounds lat × 1000 and lon × 1000.  A half-integer threshold
// (e.g. 37774.5) is a cell boundary.  A hazard within ~0.02 m of that line
// can map to either neighbouring cell on successive polls, producing a
// different key and a spurious duplicate warning.
//
// isCellWarned() guards against this by treating the 8 adjacent cells as
// already-warned whenever the exact key is warned.  The tests below prove
// both that the boundary-crossing produces distinct raw keys AND that the
// proximity check nevertheless suppresses the duplicate.
// ---------------------------------------------------------------------------

/**
 * The latitude at which lat × 1000 = 37774.5, i.e. exactly on the boundary
 * between cell "37774,*" and cell "37775,*".
 * 37774.5 / 1000 = 37.7745
 */
const BOUNDARY_LAT = 37.7745; // lat × 1000 = 37774.5 — rounding boundary
const BOUNDARY_LON = -122.419; // lon × 1000 = -122419.0 — well within a cell

test('cellKeyFor produces different keys for coordinates ±0.02 m across a cell boundary — confirms the raw boundary-crossing exists', () => {
  /**
   * This test intentionally asserts DIFFERENT keys to prove that sub-meter
   * GPS drift CAN cross a cell boundary.  The companion tests below confirm
   * that isCellWarned() and checkJerkClusterProximity() suppress the
   * resulting false re-fire.
   */
  // 1e-7° ≈ 0.011 m in latitude
  const keyAbove = cellKeyFor(BOUNDARY_LAT + 1e-7, BOUNDARY_LON); // rounds to 37775
  const keyBelow = cellKeyFor(BOUNDARY_LAT - 1e-7, BOUNDARY_LON); // rounds to 37774
  assert.notStrictEqual(
    keyAbove,
    keyBelow,
    'coordinates 0.02 m apart across a cell boundary must produce different raw keys',
  );
});

test('isCellWarned returns true for a key exactly 1 cell away — catches the boundary-crossing case', () => {
  const warned = new Set<string>();
  warned.add('37775,-122419'); // the key from poll-1

  // Poll-2 key is one cell below in latitude (drift crossed the boundary)
  assert.ok(
    isCellWarned(warned, '37774,-122419'),
    'a key that is 1 cell away from a warned key must be treated as already warned',
  );
});

test('isCellWarned returns false for a key 2+ cells away — distinct clusters still warn independently', () => {
  const warned = new Set<string>();
  warned.add('37775,-122419');

  // 2 cells away — should NOT be suppressed
  assert.strictEqual(
    isCellWarned(warned, '37773,-122419'),
    false,
    'a key 2+ cells from every warned key must not be treated as warned',
  );
});

test('a cluster warned on poll-1 does not re-fire when poll-2 coordinates drift across a cell boundary', () => {
  /**
   * Core regression for task #658.
   *
   * Poll-1 hazards sit just above the BOUNDARY_LAT rounding threshold so
   * they map to cell "37775,*".  Poll-2 hazards have drifted ~0.02 m below
   * the threshold so they map to cell "37774,*".  Without the neighbour-aware
   * check this would fire a second warning; with it the duplicate is blocked.
   */
  const warned = new Set<string>();
  const carPos = { latitude: 37.7749, longitude: BOUNDARY_LON }; // ~40 m from boundary — within 400 m

  // Poll 1: hazards just above the boundary → cell "37775,*"
  const poll1 = [
    { lat: BOUNDARY_LAT + 1e-7, lon: BOUNDARY_LON },
    { lat: BOUNDARY_LAT + 2e-7, lon: BOUNDARY_LON },
  ];
  const first = checkJerkClusterProximity(poll1, carPos, warned);
  assert.ok(first !== null, 'poll-1 must fire the initial warning');
  assert.strictEqual(first.cellKey, '37775,-122419', 'poll-1 cluster must map to cell 37775');

  // Poll 2: same hazards drifted ~0.02 m below the boundary → cell "37774,*"
  const poll2 = [
    { lat: BOUNDARY_LAT - 1e-7, lon: BOUNDARY_LON },
    { lat: BOUNDARY_LAT - 2e-7, lon: BOUNDARY_LON },
  ];
  // Confirm the raw keys differ (boundary was crossed)
  assert.strictEqual(cellKeyFor(poll2[0]!.lat, poll2[0]!.lon), '37774,-122419');

  const second = checkJerkClusterProximity(poll2, carPos, warned);
  assert.strictEqual(
    second,
    null,
    'poll-2 with coordinates drifted across a cell boundary must NOT re-fire a warned cluster',
  );

  assert.strictEqual(warned.size, 1, 'exactly one cell key must remain in the warned set');
});

test('a cluster centered on a cell boundary warns only once across opposite poll drift', () => {
  /**
   * The two reports have a centroid exactly at the 37.7745 rounding boundary.
   * Successive polls place the same cluster an imperceptible distance on
   * opposite sides of that boundary. Math.round() consequently produces
   * neighbouring raw keys, so this verifies the warning-level contract rather
   * than relying on a particular rounding result.
   */
  const warned = new Set<string>();
  const carPos = { latitude: BOUNDARY_LAT, longitude: BOUNDARY_LON };
  const pollAboveBoundary = [
    { lat: BOUNDARY_LAT + 1e-7, lon: BOUNDARY_LON },
    { lat: BOUNDARY_LAT + 2e-7, lon: BOUNDARY_LON },
  ];
  const pollBelowBoundary = [
    { lat: BOUNDARY_LAT - 1e-7, lon: BOUNDARY_LON },
    { lat: BOUNDARY_LAT - 2e-7, lon: BOUNDARY_LON },
  ];

  const first = checkJerkClusterProximity(pollAboveBoundary, carPos, warned);
  assert.ok(first !== null, 'the first poll must warn about the nearby cluster');

  const second = checkJerkClusterProximity(pollBelowBoundary, carPos, warned);
  assert.strictEqual(
    second,
    null,
    'a boundary-centered cluster must not warn again when its next poll falls in the adjacent cell',
  );
  assert.strictEqual(warned.size, 1, 'only the original warning token must be retained');
});

test('a mid-trip refresh shifted more than 55 m keeps the original warned cell and does not re-fire', () => {
  /**
   * A periodic poll can return corrected coordinates after the driver has
   * already been warned. This 0.0006° latitude correction is about 67 m:
   * enough to move both reports into the neighbouring grid cell.
   *
   * The dedupe token remains the cell key recorded by poll 1. The adjacent
   * refreshed cell must be recognized as already warned rather than replacing
   * that original key or triggering another warning.
   */
  const warned = new Set<string>();
  const carPos = { latitude: 37.7749, longitude: -122.4194 };
  const initialPoll = [
    { lat: 37.7744, lon: -122.4194 },
    { lat: 37.77441, lon: -122.41939 },
  ];
  const refreshedPoll = initialPoll.map((hazard) => ({
    ...hazard,
    lat: hazard.lat + 0.0006,
  }));

  const originalCellKey = cellKeyFor(initialPoll[0]!.lat, initialPoll[0]!.lon);
  const refreshedCellKey = cellKeyFor(refreshedPoll[0]!.lat, refreshedPoll[0]!.lon);
  assert.notStrictEqual(
    refreshedCellKey,
    originalCellKey,
    'the >55 m correction must cross into a different grid cell',
  );

  const first = checkJerkClusterProximity(initialPoll, carPos, warned);
  assert.ok(first !== null, 'the initial poll must warn');
  assert.strictEqual(first.cellKey, originalCellKey, 'poll 1 must record the original cell key');
  assert.deepStrictEqual([...warned], [originalCellKey], 'only the original cell key is recorded');

  const second = checkJerkClusterProximity(refreshedPoll, carPos, warned);
  assert.strictEqual(second, null, 'the corrected refresh must not re-fire the warning');
  assert.deepStrictEqual(
    [...warned],
    [originalCellKey],
    'the warnedSet must retain the original cell key after the refresh',
  );
});

test('adding a new report to an already-warned cell does not re-trigger the warning', () => {
  const warned = new Set<string>();

  // Warn about cluster A (3 reports)
  const first = checkJerkClusterProximity(CLUSTER_A, CAR_NEAR_A, warned);
  assert.ok(first !== null, 'initial check must warn');

  // Simulate a new jerk report arriving in the same grid cell (4th report)
  const newReport = { lat: 37.7749, lon: -122.4194 }; // same cell as CLUSTER_A
  const expandedHazards = [...CLUSTER_A, newReport];

  const second = checkJerkClusterProximity(expandedHazards, CAR_NEAR_A, warned);
  assert.strictEqual(
    second,
    null,
    'a new report added to an already-warned cell must not re-trigger the warning',
  );

  // Confirm the cell key is the same (the new report landed in the same cell)
  assert.strictEqual(
    warned.size,
    1,
    'only one cell key should be in the warned set',
  );
});

// ---------------------------------------------------------------------------
// Cross-cell boundary — adjacent-cell split and poll drift
// ---------------------------------------------------------------------------
// Two hazards that sit in adjacent grid cells each contribute 1 report to
// their own cell.  Neither cell meets the 2-report threshold, so no warning
// fires.  But if a subsequent GPS poll drifts one coordinate across the
// ~110 m boundary so that both hazards now land in the same cell, that cell
// hits 2 reports and a warning fires.  This test suite documents exactly
// that behaviour and confirms the warnedSet prevents a ghost re-fire if the
// coordinate drifts back on the next poll.
//
// Grid cell boundary details used below:
//   Math.round(37.7740 × 1000) = 37774  ← cell "low"
//   Math.round(37.7750 × 1000) = 37775  ← cell "high"  (boundary between them)
//   Math.round(37.7741 × 1000) = 37774  ← still in cell "low" (drift toward A)
// ---------------------------------------------------------------------------

/** Two hazards straddling a cell boundary — one per cell, each with 1 report. */
const BOUNDARY_A = { lat: 37.7740, lon: -122.4194 }; // cell "37774,-122419"
const BOUNDARY_B = { lat: 37.7750, lon: -122.4194 }; // cell "37775,-122419"
/** Car position near both boundary hazards (within 400 m of each). */
const CAR_NEAR_BOUNDARY = { latitude: 37.7745, longitude: -122.4194 };

test('two hazards in adjacent cells each contribute 1 report — neither cell fires', () => {
  // Each cell has only 1 report, which is below JERK_CLUSTER_MIN_REPORTS (2).
  // Neither should trigger a cluster warning even though the car is nearby.
  const warned = new Set<string>();
  const result = checkJerkClusterProximity([BOUNDARY_A, BOUNDARY_B], CAR_NEAR_BOUNDARY, warned);
  assert.strictEqual(result, null, 'adjacent-cell split: each cell has 1 report — no warning expected');
  assert.strictEqual(warned.size, 0, 'warnedSet must remain empty when no cluster fires');
});

test('adjacent hazards land in distinct cells — buildCellMap assigns them separately', () => {
  const cells = buildCellMap([BOUNDARY_A, BOUNDARY_B]);
  assert.strictEqual(cells.size, 2, 'the two boundary hazards must occupy two distinct cells');
  for (const bucket of cells.values()) {
    assert.strictEqual(bucket.length, 1, 'each cell must hold exactly 1 report');
  }
});

test('poll drift: one coordinate crosses the boundary so both hazards land in the same cell — warning fires once', () => {
  // BOUNDARY_B_DRIFTED shifts BOUNDARY_B just below the boundary so it rounds
  // to the same cell as BOUNDARY_A.  Now that cell has 2 reports → fires.
  const BOUNDARY_B_DRIFTED = { lat: 37.7741, lon: -122.4194 }; // rounds to "37774,-122419"

  // Verify the drift actually lands in BOUNDARY_A's cell
  assert.strictEqual(
    cellKeyFor(BOUNDARY_A.lat, BOUNDARY_A.lon),
    cellKeyFor(BOUNDARY_B_DRIFTED.lat, BOUNDARY_B_DRIFTED.lon),
    'drifted B must resolve to the same cell as A',
  );

  const warned = new Set<string>();
  const result = checkJerkClusterProximity([BOUNDARY_A, BOUNDARY_B_DRIFTED], CAR_NEAR_BOUNDARY, warned);
  assert.ok(result !== null, 'after drift both hazards share a cell — warning must fire');
  assert.strictEqual(result.count, 2, 'cluster count must be 2 (both reports in the merged cell)');
  assert.strictEqual(warned.size, 1, 'exactly one cell key must be recorded');
});

test('poll drift then drift-back: warnedSet prevents a ghost re-fire on the next poll', () => {
  // Poll 1: hazards are in the same cell (both at BOUNDARY_A's lat) → fires once.
  const BOUNDARY_B_DRIFTED = { lat: 37.7741, lon: -122.4194 };
  const warned = new Set<string>();

  const poll1 = checkJerkClusterProximity([BOUNDARY_A, BOUNDARY_B_DRIFTED], CAR_NEAR_BOUNDARY, warned);
  assert.ok(poll1 !== null, 'poll 1 must fire the warning');

  // Poll 2: coordinate drifts back — each hazard is now in its own cell again.
  // Cell A has 1 report (below threshold), so it normally would not fire.
  // But even if cell A previously had 2 reports, the warnedSet prevents re-fire.
  const poll2 = checkJerkClusterProximity([BOUNDARY_A, BOUNDARY_B], CAR_NEAR_BOUNDARY, warned);
  assert.strictEqual(poll2, null, 'drift-back poll must not re-fire: cell counts dropped below threshold');
  assert.strictEqual(warned.size, 1, 'warnedSet must still hold exactly the one key from poll 1');

  // Poll 3: drift happens again — both hazards back in the same cell.
  // The warnedSet already contains that cell key, so no second warning.
  const poll3 = checkJerkClusterProximity([BOUNDARY_A, BOUNDARY_B_DRIFTED], CAR_NEAR_BOUNDARY, warned);
  assert.strictEqual(
    poll3,
    null,
    'second drift into the merged cell must not re-fire — warnedSet deduplicates it',
  );
  assert.strictEqual(warned.size, 1, 'warnedSet must not grow — same key, already warned');
});

test('a fresh drive (new warnedSet) can warn again for the same cross-cell cluster', () => {
  // Verify the warnedSet is per-drive: a brand-new set means the cluster fires
  // again for the next driver / next trip, which is the correct behaviour.
  const BOUNDARY_B_DRIFTED = { lat: 37.7741, lon: -122.4194 };
  const warned = new Set<string>();

  const result = checkJerkClusterProximity([BOUNDARY_A, BOUNDARY_B_DRIFTED], CAR_NEAR_BOUNDARY, warned);
  assert.ok(result !== null, 'new warnedSet must fire for the merged cross-cell cluster');
});

// ---------------------------------------------------------------------------
// Union-find bridge drift — rendering and warning models stay compatible
// ---------------------------------------------------------------------------

test('a drifting bridge splits the display cluster without re-warning its already-warned A-side', () => {
  /**
   * Poll 1: B bridges A and C under the union-find's 200 m threshold. A and B
   * also occupy one proximity grid cell, so they fire the A-side warning.
   *
   * Poll 2: B moves just beyond 200 m from A, splitting the rendered
   * connected component into A and B/C. The A-side remains the same physical
   * location and must stay suppressed by the warning token from poll 1.
   */
  const carAtA = { latitude: 0, longitude: 0 };
  const hazard = (id: string, lat: number, lon: number): Hazard => ({
    id,
    kind: 'jerk',
    lat,
    lon,
    reports: 1,
    createdAt: '2026-08-20T00:00:00.000Z',
  });

  // At the equator, one coordinate degree is roughly 111 km. The diagonal
  // layout lets B cross the 200 m union threshold while its proximity key
  // moves only to the adjacent grid cell.
  const poll1 = [
    hazard('A', 0, 0),
    hazard('B', 0.00049, 0.00049), // ~77 m from A and ~143 m from C
    hazard('C', 0.0014, 0.0014), // ~220 m from A, so B is the only bridge
  ];
  const initiallyBridged = buildJerkClusters(poll1);
  assert.strictEqual(
    initiallyBridged.jerkClusters.length,
    1,
    'B must bridge A and C into one union-find display cluster on poll 1',
  );
  assert.strictEqual(initiallyBridged.jerkClusters[0]!.totalReports, 3);

  const warned = new Set<string>();
  const firstWarning = checkJerkClusterProximity(poll1, carAtA, warned);
  assert.ok(firstWarning !== null, 'the A/B grid cell must warn on the first poll');
  assert.strictEqual(firstWarning.count, 2);

  const poll2 = [
    poll1[0]!,
    hazard('B', 0.0013, 0.0013), // ~204 m from A, but ~16 m from C
    poll1[2]!,
  ];
  const splitAfterDrift = buildJerkClusters(poll2);
  assert.strictEqual(
    splitAfterDrift.jerkClusters.length,
    1,
    'B/C must remain a two-report display cluster after B disconnects from A',
  );
  assert.strictEqual(splitAfterDrift.jerkClusters[0]!.totalReports, 2);
  assert.deepStrictEqual(
    splitAfterDrift.singleJerks.map((jerk) => jerk.id),
    ['A'],
    'moving B just outside A’s 200 m link must split A into a singleton',
  );

  // Mirror the real polling caller by checking the complete refreshed list.
  // B/C now share the adjacent cell, while A remains at the warned location.
  const afterSplit = checkJerkClusterProximity(poll2, carAtA, warned);
  assert.strictEqual(
    afterSplit,
    null,
    'the already-warned physical cluster must not warn again after its bridge drifts',
  );
  assert.strictEqual(warned.size, 1, 'bridge drift must not add a ghost warning token');
});
