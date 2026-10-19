/**
 * Tests confirming jerkClusterWarnedRef and hazardWarnedRef both reset between
 * trips so proximity warnings can fire again on repeat routes without being
 * silently suppressed by stale trip-1 data.
 *
 * Two layers tested per ref:
 *   1. Source-level wiring — reads map.tsx and asserts the production lines are
 *      present (declaration, guard/add usage, and .clear() inside stopDrive).
 *      These tests FAIL if any of those lines are accidentally removed.
 *   2. Pure-logic mirror — simulates trip 1 triggering warnings, stopDrive
 *      reset, then trip 2 showing all warnings available again.
 *
 * Follows the same pattern as rageThresholdsReset.test.ts.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkJerkClusterProximity,
  cellKeyFor,
} from '../lib/jerkCluster';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

// ── helpers ───────────────────────────────────────────────────────────────────

/**
 * Locate the body of `const stopDrive = useCallback(…)` in the source.
 * Returns [startIdx, closeIdx] where closeIdx points at the `}, [` that ends
 * the callback's deps array — everything in between is the stopDrive body.
 */
function stopDriveBounds(src: string): [number, number] {
  const startMarker = 'const stopDrive = useCallback(';
  const startIdx = src.indexOf(startMarker);
  assert.ok(startIdx !== -1, 'stopDrive must be defined in map.tsx');
  // Find the first `\n  }, [` after stopDrive opens — that closes the useCallback.
  const closeIdx = src.indexOf('\n  }, [', startIdx + startMarker.length);
  assert.ok(closeIdx !== -1, 'stopDrive useCallback closing deps array not found');
  return [startIdx, closeIdx];
}

// ── source-level wiring: jerkClusterWarnedRef ─────────────────────────────────

test('map.tsx declares jerkClusterWarnedRef as a Set<string> ref', () => {
  assert.ok(
    mapSrc.includes('jerkClusterWarnedRef = useRef<Set<string>>(new Set<string>())'),
    'Expected: jerkClusterWarnedRef = useRef<Set<string>>(new Set<string>()) in map.tsx',
  );
});

test('map.tsx passes jerkClusterWarnedRef.current to checkJerkClusterProximity', () => {
  assert.ok(
    mapSrc.includes('jerkClusterWarnedRef.current,'),
    'Expected: jerkClusterWarnedRef.current passed to checkJerkClusterProximity in map.tsx',
  );
});

test('stopDrive clears jerkClusterWarnedRef with .clear()', () => {
  assert.ok(
    mapSrc.includes('jerkClusterWarnedRef.current.clear()'),
    'Expected: jerkClusterWarnedRef.current.clear() in map.tsx — removing this silences repeat jerk-cluster warnings',
  );
});

test('jerkClusterWarnedRef.current.clear() is inside the stopDrive body', () => {
  const [startIdx, closeIdx] = stopDriveBounds(mapSrc);
  const clearIdx = mapSrc.indexOf('jerkClusterWarnedRef.current.clear()', startIdx);
  assert.ok(
    clearIdx !== -1 && clearIdx < closeIdx,
    'jerkClusterWarnedRef.current.clear() must appear inside the stopDrive useCallback body',
  );
});

// ── source-level wiring: hazardWarnedRef ──────────────────────────────────────

test('map.tsx declares hazardWarnedRef as a Set<string> ref', () => {
  assert.ok(
    mapSrc.includes('hazardWarnedRef = useRef<Set<string>>(new Set<string>())'),
    'Expected: hazardWarnedRef = useRef<Set<string>>(new Set<string>()) in map.tsx',
  );
});

test('map.tsx guards hazard warning with hazardWarnedRef.current.has()', () => {
  assert.ok(
    mapSrc.includes('hazardWarnedRef.current.has('),
    'Expected: hazardWarnedRef.current.has(...) guard in map.tsx — dedup prevents repeated hazard warnings',
  );
});

test('map.tsx records a hazard warning with hazardWarnedRef.current.add()', () => {
  assert.ok(
    mapSrc.includes('hazardWarnedRef.current.add('),
    'Expected: hazardWarnedRef.current.add(...) in map.tsx — records that a hazard warning fired this trip',
  );
});

test('stopDrive clears hazardWarnedRef with .clear()', () => {
  assert.ok(
    mapSrc.includes('hazardWarnedRef.current.clear()'),
    'Expected: hazardWarnedRef.current.clear() in map.tsx — removing this silences repeat hazard warnings',
  );
});

test('hazardWarnedRef.current.clear() is inside the stopDrive body', () => {
  const [startIdx, closeIdx] = stopDriveBounds(mapSrc);
  const clearIdx = mapSrc.indexOf('hazardWarnedRef.current.clear()', startIdx);
  assert.ok(
    clearIdx !== -1 && clearIdx < closeIdx,
    'hazardWarnedRef.current.clear() must appear inside the stopDrive useCallback body',
  );
});

// ── pure-logic mirror: jerkClusterWarnedRef ───────────────────────────────────
// Uses the real checkJerkClusterProximity (already extracted to lib/jerkCluster.ts).

/** Two jerk hazards close enough to form a cluster at (40.7, -74.0). */
const CLUSTER_HAZARDS = [
  { lat: 40.7000, lon: -74.0000 },
  { lat: 40.7001, lon: -74.0001 },
];
/** Car position 200 m away — within the 400 m warning radius. */
const NEAR_CAR = { latitude: 40.7018, longitude: -74.0000 };
/** Car position 1 000 m away — outside radius. */
const FAR_CAR  = { latitude: 40.7090, longitude: -74.0000 };

test('checkJerkClusterProximity warns when car is in range and set is empty', () => {
  const warned = new Set<string>();
  const result = checkJerkClusterProximity(CLUSTER_HAZARDS, NEAR_CAR, warned);
  assert.ok(result !== null, 'should return a warning when car is within 400 m and set is empty');
  assert.ok(warned.size > 0, 'warnedSet must be populated after the warning fires');
});

test('checkJerkClusterProximity does not warn a second time for the same cluster', () => {
  const warned = new Set<string>();
  checkJerkClusterProximity(CLUSTER_HAZARDS, NEAR_CAR, warned);
  const second = checkJerkClusterProximity(CLUSTER_HAZARDS, NEAR_CAR, warned);
  assert.strictEqual(second, null, 'should return null on second call — cluster already warned');
});

test('checkJerkClusterProximity does not warn when car is out of range', () => {
  const warned = new Set<string>();
  const result = checkJerkClusterProximity(CLUSTER_HAZARDS, FAR_CAR, warned);
  assert.strictEqual(result, null, 'should return null when car is beyond 400 m radius');
});

test('jerkClusterWarnedRef: clear() re-enables warning on trip 2', () => {
  const warned = new Set<string>();

  // Trip 1 — warning fires
  const trip1 = checkJerkClusterProximity(CLUSTER_HAZARDS, NEAR_CAR, warned);
  assert.ok(trip1 !== null, 'trip 1 must trigger the warning');
  assert.ok(warned.size > 0, 'warned set must be populated after trip 1');

  // stopDrive reset
  warned.clear();
  assert.strictEqual(warned.size, 0, 'warned set must be empty after stopDrive clear');

  // Trip 2 — warning fires again
  const trip2 = checkJerkClusterProximity(CLUSTER_HAZARDS, NEAR_CAR, warned);
  assert.ok(trip2 !== null, 'trip 2 must trigger the warning again after reset');
});

test('jerkClusterWarnedRef: trip-1 keys do not bleed into trip 2 after clear', () => {
  const warned = new Set<string>();

  checkJerkClusterProximity(CLUSTER_HAZARDS, NEAR_CAR, warned);
  const keysAfterTrip1 = [...warned];
  assert.ok(keysAfterTrip1.length > 0, 'pre-condition: at least one key was added in trip 1');

  warned.clear();

  for (const key of keysAfterTrip1) {
    assert.ok(!warned.has(key), `key "${key}" from trip 1 must not remain after clear()`);
  }
});

test('jerkClusterWarnedRef: five consecutive trips all get fresh warnings', () => {
  const warned = new Set<string>();
  for (let trip = 1; trip <= 5; trip++) {
    assert.strictEqual(warned.size, 0, `trip ${trip} must start with an empty warned set`);
    const result = checkJerkClusterProximity(CLUSTER_HAZARDS, NEAR_CAR, warned);
    assert.ok(result !== null, `trip ${trip} must produce a warning`);
    warned.clear(); // stopDrive reset
  }
});

test('cellKeyFor produces a stable string key for the same coordinates', () => {
  const key1 = cellKeyFor(40.7000, -74.0000);
  const key2 = cellKeyFor(40.7000, -74.0000);
  assert.strictEqual(key1, key2, 'cellKeyFor must return the same key for identical coordinates');
});

// ── pure-logic mirror: hazardWarnedRef ───────────────────────────────────────
// The hazardWarnedRef guard is inline in the GPS effect (has/add on a string id).
// We mirror the contract here with local helpers.

function wouldWarnHazard(warned: Set<string>, id: string): boolean {
  return !warned.has(id);
}
function markHazardWarned(warned: Set<string>, id: string): void {
  warned.add(id);
}
function applyStopDriveReset(warned: Set<string>): void {
  warned.clear();
}

const HAZARD_ID_A = 'hazard-001';
const HAZARD_ID_B = 'hazard-002';

test('hazardWarnedRef: warns on first encounter (set empty)', () => {
  const warned = new Set<string>();
  assert.ok(wouldWarnHazard(warned, HAZARD_ID_A), 'should warn when hazard not yet in set');
});

test('hazardWarnedRef: suppresses repeat warning for same hazard', () => {
  const warned = new Set<string>();
  markHazardWarned(warned, HAZARD_ID_A);
  assert.ok(!wouldWarnHazard(warned, HAZARD_ID_A), 'should NOT warn when hazard is already in set');
});

test('hazardWarnedRef: different hazards each warn once', () => {
  const warned = new Set<string>();
  assert.ok(wouldWarnHazard(warned, HAZARD_ID_A));
  markHazardWarned(warned, HAZARD_ID_A);
  assert.ok(wouldWarnHazard(warned, HAZARD_ID_B), 'second hazard must still warn independently');
  markHazardWarned(warned, HAZARD_ID_B);
  assert.strictEqual(warned.size, 2);
});

test('hazardWarnedRef: clear() re-enables warnings on trip 2', () => {
  const warned = new Set<string>();

  // Trip 1
  markHazardWarned(warned, HAZARD_ID_A);
  markHazardWarned(warned, HAZARD_ID_B);
  assert.ok(!wouldWarnHazard(warned, HAZARD_ID_A), 'pre-condition: hazard A suppressed mid-trip 1');

  // stopDrive
  applyStopDriveReset(warned);
  assert.strictEqual(warned.size, 0, 'warned set must be empty after stopDrive reset');

  // Trip 2
  assert.ok(wouldWarnHazard(warned, HAZARD_ID_A), 'hazard A must warn again on trip 2 after reset');
  assert.ok(wouldWarnHazard(warned, HAZARD_ID_B), 'hazard B must warn again on trip 2 after reset');
});

test('hazardWarnedRef: trip-1 ids do not bleed into trip 2 after reset', () => {
  const warned = new Set<string>();
  markHazardWarned(warned, HAZARD_ID_A);
  markHazardWarned(warned, HAZARD_ID_B);
  applyStopDriveReset(warned);
  assert.ok(!warned.has(HAZARD_ID_A), 'hazard A from trip 1 must not persist after reset');
  assert.ok(!warned.has(HAZARD_ID_B), 'hazard B from trip 1 must not persist after reset');
});

test('hazardWarnedRef: five consecutive trips each get fresh warnings', () => {
  const warned = new Set<string>();
  for (let trip = 1; trip <= 5; trip++) {
    assert.strictEqual(warned.size, 0, `trip ${trip} must start with an empty hazardWarnedRef set`);
    markHazardWarned(warned, HAZARD_ID_A);
    markHazardWarned(warned, HAZARD_ID_B);
    assert.strictEqual(warned.size, 2, `trip ${trip} must populate the set during the drive`);
    applyStopDriveReset(warned);
  }
});

test('hazardWarnedRef: clear() on already-empty set does not throw', () => {
  const warned = new Set<string>();
  assert.doesNotThrow(() => applyStopDriveReset(warned));
  assert.strictEqual(warned.size, 0);
});

test('hazardWarnedRef: re-entering the same hazard range mid-trip warns only once', () => {
  const warned = new Set<string>();
  // Simulate GPS ticks that repeatedly see the same hazard in range
  let count = 0;
  for (let tick = 0; tick < 5; tick++) {
    if (wouldWarnHazard(warned, HAZARD_ID_A)) {
      markHazardWarned(warned, HAZARD_ID_A);
      count++;
    }
  }
  assert.strictEqual(count, 1, 'hazard must warn at most once per trip even across many GPS ticks');
});

// ── combined: both refs reset independently ───────────────────────────────────

test('jerkClusterWarnedRef and hazardWarnedRef reset independently — clearing one does not clear the other', () => {
  const jerkWarned = new Set<string>();
  const hazardWarned = new Set<string>();

  // Populate both
  checkJerkClusterProximity(CLUSTER_HAZARDS, NEAR_CAR, jerkWarned);
  markHazardWarned(hazardWarned, HAZARD_ID_A);
  assert.ok(jerkWarned.size > 0);
  assert.ok(hazardWarned.size > 0);

  // Clear only jerk
  jerkWarned.clear();
  assert.strictEqual(jerkWarned.size, 0, 'jerkWarned must be empty after clear');
  assert.ok(hazardWarned.size > 0, 'hazardWarned must remain populated — separate ref');

  // Clear only hazard
  hazardWarned.clear();
  assert.strictEqual(hazardWarned.size, 0, 'hazardWarned must be empty after clear');
});

test('both refs re-enable warnings after a two-trip cycle', () => {
  const jerkWarned = new Set<string>();
  const hazardWarned = new Set<string>();

  // Trip 1
  const j1 = checkJerkClusterProximity(CLUSTER_HAZARDS, NEAR_CAR, jerkWarned);
  assert.ok(j1 !== null, 'trip 1: jerk cluster warns');
  markHazardWarned(hazardWarned, HAZARD_ID_A);

  // stopDrive
  jerkWarned.clear();
  hazardWarned.clear();

  // Trip 2
  const j2 = checkJerkClusterProximity(CLUSTER_HAZARDS, NEAR_CAR, jerkWarned);
  assert.ok(j2 !== null, 'trip 2: jerk cluster warns again after reset');
  assert.ok(wouldWarnHazard(hazardWarned, HAZARD_ID_A), 'trip 2: hazard A warns again after reset');
});
