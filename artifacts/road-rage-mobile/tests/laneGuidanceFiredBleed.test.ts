/**
 * Tests confirming laneGuidanceFiredRef never bleeds from trip 1 into trip 2.
 *
 * If stopDrive does not call laneGuidanceFiredRef.current.clear(), any step
 * index that fired lane guidance in trip 1 will be silently skipped in trip 2
 * — the driver misses a critical lane instruction with no error or warning.
 *
 * Two layers tested:
 *   1. Source-level wiring — reads map.tsx and asserts:
 *        • laneGuidanceFiredRef.current.clear() is present inside stopDrive
 *        • The clear() appears before stopDrive's closing deps array (i.e. it
 *          is actually inside the callback body, not accidentally outside it)
 *      These tests FAIL immediately if the reset line is removed or moved.
 *
 *   2. Pure-logic multi-trip tests — document the fire/suppress/reset contract
 *      using plain Set helpers that mirror the production tryFireLaneGuidance
 *      flow:
 *        • step 3 fires lane guidance in trip 1 → is suppressed on a repeat
 *          approach within trip 1 → stopDrive clears the set → step 3 fires
 *          lane guidance again in trip 2
 *        • Confirms no step index from trip 1 silently blocks any step in trip 2
 *
 * Follows the same pattern as laneWarningRage.test.ts and
 * stepPreviewLaneGuidanceReset.test.ts.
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

// ── source-level wiring ───────────────────────────────────────────────────────

test('map.tsx declares laneGuidanceFiredRef as a Set<number> ref', () => {
  assert.ok(
    mapSrc.includes('laneGuidanceFiredRef = useRef<Set<number>>(new Set<number>())'),
    'Expected: laneGuidanceFiredRef = useRef<Set<number>>(new Set<number>()) in map.tsx',
  );
});

test('stopDrive calls laneGuidanceFiredRef.current.clear()', () => {
  assert.ok(
    mapSrc.includes('laneGuidanceFiredRef.current.clear()'),
    'Expected: laneGuidanceFiredRef.current.clear() in map.tsx — missing this leaks step indices into the next trip',
  );
});

test('laneGuidanceFiredRef.current.clear() is inside the stopDrive useCallback body', () => {
  const stopDriveIdx = mapSrc.indexOf('const stopDrive = useCallback(');
  assert.ok(stopDriveIdx !== -1, 'stopDrive must be defined in map.tsx');

  // The clear() must appear after stopDrive starts …
  const clearIdx = mapSrc.indexOf('laneGuidanceFiredRef.current.clear()', stopDriveIdx);
  assert.ok(
    clearIdx !== -1,
    'laneGuidanceFiredRef.current.clear() must appear inside the stopDrive callback body — it was not found after the stopDrive definition',
  );

  // … and before stopDrive's closing deps array.
  const depsArrayIdx = mapSrc.indexOf('\n  }, [', stopDriveIdx + 1);
  assert.ok(
    clearIdx < depsArrayIdx,
    'laneGuidanceFiredRef.current.clear() must be before stopDrive\'s closing deps array — it must be inside the callback, not after it',
  );
});

// ── pure-logic helpers ────────────────────────────────────────────────────────
// Mirror of tryFireLaneGuidance / stopDrive without any React dependency.

/**
 * Mirror of tryFireLaneGuidance: returns true and records the step only on the
 * first approach within the trip.
 */
function tryFire(firedSet: Set<number>, stepIdx: number): boolean {
  if (firedSet.has(stepIdx)) return false;
  firedSet.add(stepIdx);
  return true;
}

/**
 * Mirror of stopDrive's laneGuidanceFiredRef.current.clear().
 */
function stopDriveClear(firedSet: Set<number>): void {
  firedSet.clear();
}

// ── basic fire / suppress contract ───────────────────────────────────────────

test('lane guidance fires on first approach to step 3 (empty set)', () => {
  const fired = new Set<number>();
  assert.ok(tryFire(fired, 3), 'must fire on first approach — set is empty');
  assert.ok(fired.has(3), 'step 3 must be recorded in the set after firing');
});

test('lane guidance is suppressed on a repeat approach to step 3 within the same trip', () => {
  const fired = new Set<number>();
  tryFire(fired, 3); // first approach — fires
  const secondFired = tryFire(fired, 3); // second approach — must not fire
  assert.ok(!secondFired, 'must NOT fire a second time for the same step within the same trip');
});

test('lane guidance is suppressed for step 3 even after multiple subsequent ticks', () => {
  const fired = new Set<number>();
  tryFire(fired, 3);
  for (let tick = 0; tick < 10; tick++) {
    assert.ok(!tryFire(fired, 3), `must stay suppressed on tick ${tick + 2} — no double-fire`);
  }
});

// ── stopDrive reset ───────────────────────────────────────────────────────────

test('stopDriveClear empties the fired set so trip 2 starts clean', () => {
  const fired = new Set<number>();
  tryFire(fired, 3);
  assert.strictEqual(fired.size, 1, 'pre-condition: set has one entry after trip 1');

  stopDriveClear(fired);

  assert.strictEqual(fired.size, 0, 'fired set must be empty after stopDrive — no bleed into trip 2');
});

test('stopDriveClear on an already-empty set does not throw', () => {
  const fired = new Set<number>();
  assert.doesNotThrow(() => stopDriveClear(fired));
  assert.strictEqual(fired.size, 0);
});

// ── core multi-trip bleed scenario ───────────────────────────────────────────
// These tests directly mirror the failure mode described in the task:
//   step 3 fires in trip 1 → without clear(), step 3 would be silently
//   skipped in trip 2 because the Set still contains it.

test('step 3 lane guidance fires in trip 1 then fires again in trip 2 after stopDrive', () => {
  const fired = new Set<number>();

  // Trip 1: step 3 fires
  const trip1Fired = tryFire(fired, 3);
  assert.ok(trip1Fired, 'trip 1: lane guidance must fire for step 3');
  assert.ok(fired.has(3), 'trip 1: step 3 must be recorded in the set');

  // stopDrive
  stopDriveClear(fired);

  // Trip 2: step 3 must fire again
  const trip2Fired = tryFire(fired, 3);
  assert.ok(trip2Fired, 'trip 2: lane guidance must fire for step 3 again — stopDrive must have cleared the set');
});

test('without stopDriveClear, step 3 would be silently skipped in trip 2', () => {
  // This test documents the bug that would exist WITHOUT the clear() call.
  const fired = new Set<number>();

  // Trip 1
  tryFire(fired, 3);

  // ❌ stopDrive NOT called — simulates the missing-reset bug
  // (do NOT call stopDriveClear here)

  // Trip 2 — step 3 is already in the set from trip 1
  const trip2Fired = tryFire(fired, 3);
  assert.ok(
    !trip2Fired,
    'without stopDriveClear, step 3 is silently skipped in trip 2 — this is the bug the clear() fixes',
  );
});

test('step 3 lane guidance fires exactly once per trip across three consecutive trips', () => {
  const fired = new Set<number>();
  const stepIdx = 3;

  for (let trip = 1; trip <= 3; trip++) {
    // First approach this trip — must fire
    const firstApproach = tryFire(fired, stepIdx);
    assert.ok(firstApproach, `trip ${trip}: lane guidance must fire on first approach`);

    // Repeat approach same trip — must be suppressed
    const secondApproach = tryFire(fired, stepIdx);
    assert.ok(!secondApproach, `trip ${trip}: lane guidance must be suppressed on second approach within trip ${trip}`);

    // stopDrive at end of trip
    stopDriveClear(fired);
    assert.strictEqual(fired.size, 0, `after trip ${trip} stopDrive: set must be empty`);
  }
});

// ── multi-step bleed coverage ─────────────────────────────────────────────────
// Confirms that ALL steps from trip 1 are cleared, not just the last one.

test('all step indices fired in trip 1 fire again in trip 2 after stopDrive', () => {
  const fired = new Set<number>();
  const steps = [0, 1, 2, 3, 4, 5];

  // Trip 1: every step fires
  for (const idx of steps) {
    assert.ok(tryFire(fired, idx), `trip 1: step ${idx} must fire`);
  }
  assert.strictEqual(fired.size, steps.length, 'trip 1: all steps recorded');

  stopDriveClear(fired);

  // Trip 2: every step fires again
  for (const idx of steps) {
    assert.ok(tryFire(fired, idx), `trip 2: step ${idx} must fire again after stopDrive reset`);
  }
});

test('no step index from trip 1 bleeds into trip 2', () => {
  const fired = new Set<number>();

  // Trip 1 visits steps 0, 1, 2, 3
  [0, 1, 2, 3].forEach((idx) => tryFire(fired, idx));

  stopDriveClear(fired);

  // After reset, none of the trip-1 steps should be in the set
  for (const idx of [0, 1, 2, 3]) {
    assert.ok(
      !fired.has(idx),
      `step ${idx} from trip 1 must not be present in the set after stopDrive — bleed detected`,
    );
  }
});

test('trip 2 fired set contains only trip-2 steps, not trip-1 leftovers', () => {
  const fired = new Set<number>();

  // Trip 1 visits steps 0–3
  [0, 1, 2, 3].forEach((idx) => tryFire(fired, idx));
  stopDriveClear(fired);

  // Trip 2 visits steps 4–6 (different indices)
  [4, 5, 6].forEach((idx) => tryFire(fired, idx));

  // Trip-1 steps must not appear
  for (const idx of [0, 1, 2, 3]) {
    assert.ok(!fired.has(idx), `trip-1 step ${idx} must not appear in the fired set during trip 2`);
  }
  // Trip-2 steps must appear
  for (const idx of [4, 5, 6]) {
    assert.ok(fired.has(idx), `trip-2 step ${idx} must be present in the fired set`);
  }
});

// ── step 3 specific: reroute mid-trip then step 3 re-approached ───────────────
// After a reroute map.tsx also calls laneGuidanceFiredRef.current.clear() so
// the recalculated route can fire lane guidance for its own steps fresh.
// The source-level wiring for this additional clear is already exercised by
// stepPreviewLaneGuidanceReset.test.ts; here we focus on the stopDrive path.

test('step 3 fired in trip 1 does not prevent step 3 from firing in a brand-new trip 2', () => {
  const firedTrip1 = new Set<number>();
  tryFire(firedTrip1, 3);

  // End trip 1
  stopDriveClear(firedTrip1);

  // Trip 2 uses a fresh conceptual "ref.current" — represented here by checking
  // the same set after clear(), which is what the production code does.
  const wouldFire = !firedTrip1.has(3);
  assert.ok(
    wouldFire,
    'step 3 must be eligible to fire on trip 2 — the clear() must remove it from the set',
  );
});
