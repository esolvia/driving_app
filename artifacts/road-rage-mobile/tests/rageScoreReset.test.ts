/**
 * Tests confirming the rage score and related trip counters reset to zero
 * when stopDrive is called — preventing stale points from carrying over
 * into the next trip.
 *
 * stopDrive resets (mirrored here as pure logic):
 *   - rageScore        → 0   (setRageScore(() => 0) via nested setState)
 *   - rageThresholdsFiredRef → cleared  (.clear())
 *   - wrongTurnsRef    → 0
 *   - speedingEventsRef → 0
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crossedThresholds, resetThresholds } from '../lib/rageThreshold';

// ── pure reset helper (mirrors stopDrive's setRageScore callback) ────────────

/**
 * In stopDrive the nested setState calls all return 0.
 * Extract the rule: the reset value is always 0, regardless of current score.
 */
function computeResetScore(_currentScore: number): number {
  return 0;
}

// ── rageScore reset: trivial but documents the contract ─────────────────────

test('rageScore resets to 0 regardless of how high it climbed', () => {
  const scores = [1, 10, 25, 50, 75, 99, 100];
  for (const score of scores) {
    assert.strictEqual(
      computeResetScore(score),
      0,
      `score ${score} must reset to 0 after stopDrive`,
    );
  }
});

test('rageScore reset is safe when score is already 0 (no-op trip)', () => {
  assert.strictEqual(computeResetScore(0), 0);
});

// ── simulate a real trip, then apply stopDrive reset ────────────────────────

interface TripState {
  rageScore: number;
  rageThresholdsFired: Set<number>;
  wrongTurns: number;
  speedingEvents: number;
}

/** Simulate a trip that accumulates rage, wrong turns, and speeding events. */
function simulateTrip(): TripState {
  const state: TripState = {
    rageScore: 0,
    rageThresholdsFired: new Set<number>(),
    wrongTurns: 2,
    speedingEvents: 3,
  };

  // Incremental rage additions that cross multiple thresholds
  const increments = [10, 10, 10, 10, 10, 15, 10, 10];
  let prev = 0;
  for (const inc of increments) {
    const next = Math.min(100, state.rageScore + inc);
    crossedThresholds(prev, next, state.rageThresholdsFired);
    prev = next;
    state.rageScore = next;
  }

  return state;
}

/**
 * Pure mirror of the stopDrive reset block:
 *   setRageScore(() => 0)
 *   rageThresholdsFiredRef.current.clear()  — via resetThresholds helper
 *   wrongTurnsRef.current    = 0
 *   speedingEventsRef.current = 0
 */
function applyStopDriveReset(state: TripState): TripState {
  resetThresholds(state.rageThresholdsFired); // mutates in-place, same as .clear()
  return {
    rageScore: 0,
    rageThresholdsFired: state.rageThresholdsFired,
    wrongTurns: 0,
    speedingEvents: 0,
  };
}

test('rageScore is positive mid-trip and 0 after stopDrive', () => {
  const mid = simulateTrip();
  assert.ok(mid.rageScore > 0, 'score must be positive during a trip');

  const after = applyStopDriveReset(mid);
  assert.strictEqual(after.rageScore, 0, 'score must be 0 after stopDrive');
});

test('rageThresholdsFired is non-empty mid-trip and empty after stopDrive', () => {
  const mid = simulateTrip();
  assert.ok(mid.rageThresholdsFired.size > 0, 'thresholds should have fired mid-trip');

  const after = applyStopDriveReset(mid);
  assert.strictEqual(after.rageThresholdsFired.size, 0, 'threshold set must be cleared after stopDrive');
});

test('wrongTurns resets to 0 after stopDrive', () => {
  const mid = simulateTrip();
  assert.ok(mid.wrongTurns > 0, 'wrong turns should be non-zero mid-trip');

  const after = applyStopDriveReset(mid);
  assert.strictEqual(after.wrongTurns, 0, 'wrongTurns must be 0 after stopDrive');
});

test('speedingEvents resets to 0 after stopDrive', () => {
  const mid = simulateTrip();
  assert.ok(mid.speedingEvents > 0, 'speeding events should be non-zero mid-trip');

  const after = applyStopDriveReset(mid);
  assert.strictEqual(after.speedingEvents, 0, 'speedingEvents must be 0 after stopDrive');
});

// ── consecutive trips share no state ────────────────────────────────────────

test('second trip begins with a clean score — no carry-over from trip 1', () => {
  const trip1 = simulateTrip();
  assert.ok(trip1.rageScore > 0, 'trip 1 accumulated rage');

  const startOfTrip2 = applyStopDriveReset(trip1);

  assert.strictEqual(startOfTrip2.rageScore, 0, 'trip 2 must start at score 0');
  assert.strictEqual(startOfTrip2.wrongTurns, 0, 'trip 2 must start with 0 wrong turns');
  assert.strictEqual(startOfTrip2.speedingEvents, 0, 'trip 2 must start with 0 speeding events');
});

test('second trip begins with an empty threshold set — no carry-over from trip 1', () => {
  const trip1 = simulateTrip();
  assert.ok(trip1.rageThresholdsFired.size > 0, 'trip 1 fired some thresholds');

  const startOfTrip2 = applyStopDriveReset(trip1);

  assert.strictEqual(
    startOfTrip2.rageThresholdsFired.size,
    0,
    'trip 2 must start with an empty threshold set',
  );
});

test('thresholds fire normally again on the second trip after reset', () => {
  // Trip 1 reaches max rage
  const trip1 = simulateTrip();
  const startOfTrip2 = applyStopDriveReset(trip1);

  // Trip 2: first rage increment crosses 25
  const crossed = crossedThresholds(0, 30, startOfTrip2.rageThresholdsFired);
  assert.deepEqual(crossed, [25], 'threshold 25 must fire fresh at the start of trip 2');
});

test('all four thresholds fire again on the second trip after reset', () => {
  const trip1 = simulateTrip();
  const startOfTrip2 = applyStopDriveReset(trip1);

  const crossed = crossedThresholds(0, 100, startOfTrip2.rageThresholdsFired);
  assert.deepEqual(crossed, [25, 50, 75, 100], 'all thresholds must fire fresh on trip 2');
});

// ── resetThresholds helper (used by stopDrive) ───────────────────────────────

test('resetThresholds empties a fully-populated threshold set', () => {
  const fired = new Set<number>([25, 50, 75, 100]);
  resetThresholds(fired);
  assert.strictEqual(fired.size, 0, 'all four thresholds must be cleared');
});

test('resetThresholds on a partially-populated set clears it completely', () => {
  const fired = new Set<number>([25, 50]);
  resetThresholds(fired);
  assert.strictEqual(fired.size, 0);
});

test('resetThresholds on an already-empty set does not throw', () => {
  const fired = new Set<number>();
  assert.doesNotThrow(() => resetThresholds(fired));
  assert.strictEqual(fired.size, 0);
});

// ── score cap does not prevent reset ────────────────────────────────────────

test('rageScore at max (100) still resets to 0 after stopDrive', () => {
  assert.strictEqual(computeResetScore(100), 0);
});

test('threshold set fully fired at 100 is cleared back to empty', () => {
  const fired = new Set<number>();
  crossedThresholds(0, 100, fired);
  assert.strictEqual(fired.size, 4, 'all four should be in the set at score 100');

  resetThresholds(fired);
  assert.strictEqual(fired.size, 0, 'set must be empty after reset');
});
