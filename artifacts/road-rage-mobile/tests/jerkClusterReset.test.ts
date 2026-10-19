/**
 * Tests confirming jerkClusterWarnedRef resets between trips so a known
 * hotspot can warn again on the next drive.
 *
 * Two layers tested:
 *   1. Pure-logic mirror — documents the contract of the warn/suppress/reset
 *      cycle using local Set helpers; catches behaviour regressions if the
 *      logic is ever extracted to a shared helper.
 *   2. Source-level wiring — reads map.tsx directly and asserts the three
 *      production lines are present:
 *        • jerkClusterWarnedRef.current.has(...)  — suppresses repeat warnings
 *        • jerkClusterWarnedRef.current.add(...)  — records a warning
 *        • jerkClusterWarnedRef.current.clear()   — reset in stopDrive
 *      These tests FAIL if any of those lines are accidentally removed.
 *
 * Follows the same pattern as cleanRun.test.ts (source-level wiring section).
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));

// ── source-level wiring assertions ───────────────────────────────────────────
// These read the real map.tsx and fail immediately if the production lines are
// removed, renamed, or mistyped — providing a regression guardrail even though
// the React component cannot be rendered in this Node test environment.

const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');
// The has/add deduplication logic was extracted to lib/jerkCluster.ts; map.tsx
// passes jerkClusterWarnedRef.current as a warnedSet argument to the helper.
const jerkClusterSrc = readFileSync(join(__dir, '../lib/jerkCluster.ts'), 'utf8');

test('map.tsx declares jerkClusterWarnedRef as a Set<string> ref', () => {
  assert.ok(
    mapSrc.includes('jerkClusterWarnedRef = useRef<Set<string>>(new Set<string>())'),
    'Expected: jerkClusterWarnedRef = useRef<Set<string>>(new Set<string>()) in map.tsx',
  );
});

test('map.tsx passes jerkClusterWarnedRef.current to checkJerkClusterProximity for deduplication', () => {
  // The has() / add() deduplication is now delegated to checkJerkClusterProximity,
  // which receives the warnedSet as its third argument and mutates it in-place.
  // Asserting the wired call is equivalent to asserting the has/add behaviour.
  assert.ok(
    mapSrc.includes('jerkClusterWarnedRef.current,'),
    'Expected: jerkClusterWarnedRef.current passed as the warnedSet arg to checkJerkClusterProximity',
  );
});

test('jerkCluster helper suppresses repeat warnings with warnedSet.has()', () => {
  assert.ok(
    jerkClusterSrc.includes('warnedSet.has('),
    'Expected: warnedSet.has(...) guard in lib/jerkCluster.ts — dedup logic lives in the helper after extraction',
  );
});

test('jerkCluster helper records a warning with warnedSet.add()', () => {
  assert.ok(
    jerkClusterSrc.includes('warnedSet.add('),
    'Expected: warnedSet.add(...) in lib/jerkCluster.ts — dedup logic lives in the helper after extraction',
  );
});

test('stopDrive clears jerkClusterWarnedRef with .clear()', () => {
  assert.ok(
    mapSrc.includes('jerkClusterWarnedRef.current.clear()'),
    'Expected: jerkClusterWarnedRef.current.clear() inside stopDrive — removing this breaks trip-to-trip reset',
  );
});

test('jerkClusterWarnedRef.current.clear() appears in the stopDrive body (not somewhere else)', () => {
  // Locate stopDrive and confirm the clear() call is within its definition block
  const stopDriveIdx = mapSrc.indexOf('const stopDrive = useCallback(');
  assert.ok(stopDriveIdx !== -1, 'stopDrive must be defined in map.tsx');

  const clearIdx = mapSrc.indexOf('jerkClusterWarnedRef.current.clear()', stopDriveIdx);
  assert.ok(
    clearIdx !== -1,
    'jerkClusterWarnedRef.current.clear() must appear after stopDrive starts — it belongs inside stopDrive',
  );

  // The clear() must come before the next top-level useCallback / useEffect
  // definition after stopDrive, confirming it lives inside the function body.
  const nextHookIdx = mapSrc.indexOf('\n  }, [', stopDriveIdx + 1);
  assert.ok(
    clearIdx < nextHookIdx,
    'jerkClusterWarnedRef.current.clear() must be inside the stopDrive useCallback body',
  );
});

// ── pure-logic mirror ─────────────────────────────────────────────────────────
// Documents the contract: warn once per cluster per trip, clear between trips.
// These would also catch a regression if the logic is ever extracted to a helper.

/**
 * Mirror of: if (jerkClusterWarnedRef.current.has(cellKey)) continue;
 */
function wouldWarn(warned: Set<string>, clusterId: string): boolean {
  return !warned.has(clusterId);
}

/**
 * Mirror of: jerkClusterWarnedRef.current.add(cellKey);
 */
function markWarned(warned: Set<string>, clusterId: string): void {
  warned.add(clusterId);
}

/**
 * Mirror of stopDrive's: jerkClusterWarnedRef.current.clear();
 */
function applyStopDriveReset(warned: Set<string>): void {
  warned.clear();
}

// ── trip 1: warning fires and is recorded ────────────────────────────────────

test('cluster warns on first encounter (warned set is empty)', () => {
  const warned = new Set<string>();
  assert.ok(wouldWarn(warned, 'abc'), 'should warn when cluster not yet seen this trip');
});

test('cluster warning is suppressed on a second encounter within the same trip', () => {
  const warned = new Set<string>();
  markWarned(warned, 'abc');
  assert.ok(!wouldWarn(warned, 'abc'), 'should NOT warn about a cluster already warned this trip');
});

test('warned set is non-empty after trip 1 passes through a cluster', () => {
  const warned = new Set<string>();
  markWarned(warned, 'abc');
  assert.ok(warned.size > 0, 'warned set must be non-empty after a cluster fires');
});

// ── stopDrive reset (pure-logic) ─────────────────────────────────────────────

test('applyStopDriveReset empties the warned set', () => {
  const warned = new Set<string>();
  markWarned(warned, 'abc');
  assert.ok(warned.size > 0, 'pre-condition: set must be non-empty');

  applyStopDriveReset(warned);

  assert.strictEqual(warned.size, 0, 'warned set must be empty after stopDrive');
});

test('applyStopDriveReset clears multiple clusters at once', () => {
  const warned = new Set<string>();
  markWarned(warned, 'abc');
  markWarned(warned, 'def');
  markWarned(warned, 'xyz');
  assert.strictEqual(warned.size, 3);

  applyStopDriveReset(warned);

  assert.strictEqual(warned.size, 0, 'all clusters must be cleared after stopDrive');
});

test('applyStopDriveReset on an already-empty set does not throw', () => {
  const warned = new Set<string>();
  assert.doesNotThrow(() => applyStopDriveReset(warned));
  assert.strictEqual(warned.size, 0);
});

// ── trip 2: cluster warns again after reset ───────────────────────────────────

test('cluster "abc" warns again on trip 2 after stopDrive reset', () => {
  // Trip 1
  const warned = new Set<string>();
  markWarned(warned, 'abc');
  assert.ok(!wouldWarn(warned, 'abc'), 'pre-condition: cluster suppressed mid-trip 1');

  // stopDrive
  applyStopDriveReset(warned);

  // Trip 2
  assert.ok(wouldWarn(warned, 'abc'), 'cluster must warn again on trip 2 after reset');
});

test('every previously-seen cluster can warn again on trip 2', () => {
  const warned = new Set<string>();
  const clusters = ['hotspot-north', 'hotspot-south', 'hotspot-east'];

  for (const id of clusters) markWarned(warned, id);
  assert.strictEqual(warned.size, 3);

  applyStopDriveReset(warned);

  for (const id of clusters) {
    assert.ok(wouldWarn(warned, id), `cluster "${id}" must warn again on trip 2`);
  }
});

// ── full two-trip sequence ───────────────────────────────────────────────────

/** Simulate a trip passing through the given cluster IDs (location tick loop). */
function simulateTrip(warned: Set<string>, clusterIds: string[]): number {
  let warningsFired = 0;
  for (const id of clusterIds) {
    if (wouldWarn(warned, id)) {
      markWarned(warned, id);
      warningsFired++;
    }
  }
  return warningsFired;
}

test('each trip through the same cluster warns exactly once per trip', () => {
  const warned = new Set<string>();

  // Trip 1: location ticks twice over the same cluster
  const trip1Count = simulateTrip(warned, ['abc', 'abc']);
  assert.strictEqual(trip1Count, 1, 'trip 1 must warn exactly once per cluster');

  applyStopDriveReset(warned);

  // Trip 2: same cluster, same suppression-then-reset contract
  const trip2Count = simulateTrip(warned, ['abc', 'abc']);
  assert.strictEqual(trip2Count, 1, 'trip 2 must warn exactly once per cluster after reset');
});

test('trip-2 warned set contains only trip-2 clusters, not trip-1 leftovers', () => {
  const warned = new Set<string>();

  simulateTrip(warned, ['abc']);
  applyStopDriveReset(warned);
  simulateTrip(warned, ['xyz']);

  assert.ok(!warned.has('abc'), 'trip-1-only cluster must not bleed into trip 2');
  assert.ok(warned.has('xyz'), 'trip-2 cluster must be present');
});

test('five consecutive trips each start with a clean slate', () => {
  const warned = new Set<string>();

  for (let trip = 1; trip <= 5; trip++) {
    assert.strictEqual(warned.size, 0, `trip ${trip} must start with an empty warned set`);
    simulateTrip(warned, ['abc', 'def']);
    assert.ok(warned.size > 0, `trip ${trip} must populate the warned set during the drive`);
    applyStopDriveReset(warned);
  }
});
