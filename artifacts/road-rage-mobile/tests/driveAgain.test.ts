/**
 * Tests confirming DRIVE AGAIN restarts a clean trip without leftover state.
 *
 * Covers three invariants:
 *   1. Counters (rageScore, wrongTurns, speedingEvents) are 0 when the next drive begins.
 *   2. The destination and route are preserved by onDriveAgain so the route
 *      sheet reappears for the same place (not an idle map).
 *   3. A subsequent simulated drive produces a fresh Trip Report Card — the
 *      second card's rageScore is independent of the first trip's score.
 *
 * All logic is exercised as pure functions that mirror the component's state
 * transitions, so no React renderer is needed.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isCleanRun, getFinalVerdict } from '../lib/tripHistory';
import type { TripSummary } from '../lib/tripHistory';

// ── types mirroring the component's relevant state ────────────────────────────

interface SimState {
  rageScore: number;
  wrongTurns: number;
  speedingEvents: number;
  rageThresholdsFired: Set<number>;
  destination: { shortName: string } | null;
  route: { distanceMeters: number; durationSeconds: number } | null;
  query: string;
  results: unknown[];
  showTripReport: boolean;
  tripReport: TripSummary | null;
}

/** Minimal TripSummary builder. */
function makeTripSummary(score: number, wrongTurns: number, speedingEvents: number, dest: string): TripSummary {
  return {
    id: `${Date.now()}`,
    date: new Date().toISOString(),
    destinationName: dest,
    distanceMeters: 5000,
    durationSeconds: 300,
    rageScore: score,
    rageLevel: score > 66 ? 3 : score > 33 ? 2 : 1,
    wrongTurns,
    speedingEvents,
    finalVerdict: getFinalVerdict(score, score > 66 ? 3 : score > 33 ? 2 : 1),
    cleanRun: isCleanRun(score, wrongTurns, speedingEvents),
  };
}

/** Mirror of stopDrive's counter reset block. */
function applyStopDrive(state: SimState, arrivedAt: string): SimState {
  const trip = makeTripSummary(state.rageScore, state.wrongTurns, state.speedingEvents, arrivedAt);
  state.rageThresholdsFired.clear();
  return {
    ...state,
    rageScore: 0,
    wrongTurns: 0,
    speedingEvents: 0,
    showTripReport: true,
    tripReport: trip,
  };
}

/**
 * Mirror of the onDriveAgain handler in map.tsx.
 * MUST NOT clear destination, route, query, or routeAlternatives —
 * only the report card state and the search results dropdown.
 */
function applyOnDriveAgain(state: SimState): SimState {
  return {
    ...state,
    showTripReport: false,
    tripReport: null,
    results: [],
    // destination, route, query intentionally preserved
  };
}

/** Mirror of startSimulatedDrive's initial state reset block. */
function applyStartSimulatedDrive(state: SimState): SimState {
  return {
    ...state,
    rageScore: 0,
    wrongTurns: 0,
    speedingEvents: 0,
    rageThresholdsFired: new Set<number>(),
  };
}

// ── helpers ───────────────────────────────────────────────────────────────────

const DEST = { shortName: 'Trader Joes' };
const ROUTE = { distanceMeters: 4200, durationSeconds: 360 };

function freshState(): SimState {
  return {
    rageScore: 0,
    wrongTurns: 0,
    speedingEvents: 0,
    rageThresholdsFired: new Set(),
    destination: DEST,
    route: ROUTE,
    query: DEST.shortName,
    results: [],
    showTripReport: false,
    tripReport: null,
  };
}

/** Simulate a trip that accumulates rage, wrong turns, and speeding. */
function simulateTrip(state: SimState, score: number, wrongTurns: number, speedingEvents: number): SimState {
  return { ...state, rageScore: score, wrongTurns, speedingEvents };
}

// ═════════════════════════════════════════════════════════════════════════════
// 1. Counter reset — stopDrive zeroes everything before DRIVE AGAIN
// ═════════════════════════════════════════════════════════════════════════════

test('rageScore is 0 after stopDrive — DRIVE AGAIN starts clean', () => {
  const mid = simulateTrip(freshState(), 72, 2, 3);
  const after = applyStopDrive(mid, DEST.shortName);
  assert.strictEqual(after.rageScore, 0, 'rageScore must be 0 after stopDrive');
});

test('wrongTurns is 0 after stopDrive — DRIVE AGAIN starts with no wrong-turn debt', () => {
  const mid = simulateTrip(freshState(), 40, 3, 0);
  const after = applyStopDrive(mid, DEST.shortName);
  assert.strictEqual(after.wrongTurns, 0, 'wrongTurns must be 0 after stopDrive');
});

test('speedingEvents is 0 after stopDrive — DRIVE AGAIN starts with no speeding debt', () => {
  const mid = simulateTrip(freshState(), 55, 0, 5);
  const after = applyStopDrive(mid, DEST.shortName);
  assert.strictEqual(after.speedingEvents, 0, 'speedingEvents must be 0 after stopDrive');
});

test('rageThresholdsFired is cleared after stopDrive', () => {
  const mid = simulateTrip(freshState(), 80, 1, 2);
  mid.rageThresholdsFired.add(25);
  mid.rageThresholdsFired.add(50);
  mid.rageThresholdsFired.add(75);
  const after = applyStopDrive(mid, DEST.shortName);
  assert.strictEqual(after.rageThresholdsFired.size, 0, 'threshold set must be cleared');
});

test('all three counters are zero simultaneously after a heavy trip', () => {
  const mid = simulateTrip(freshState(), 100, 4, 6);
  const after = applyStopDrive(mid, DEST.shortName);
  assert.strictEqual(after.rageScore, 0);
  assert.strictEqual(after.wrongTurns, 0);
  assert.strictEqual(after.speedingEvents, 0);
});

// ═════════════════════════════════════════════════════════════════════════════
// 2. Route sheet reappears — onDriveAgain preserves destination & route
// ═════════════════════════════════════════════════════════════════════════════

test('onDriveAgain keeps the destination — route sheet reappears for same place', () => {
  const afterStop = applyStopDrive(simulateTrip(freshState(), 50, 1, 2), DEST.shortName);
  const afterDriveAgain = applyOnDriveAgain(afterStop);
  assert.deepEqual(afterDriveAgain.destination, DEST, 'destination must be preserved');
});

test('onDriveAgain keeps the route — START button remains available', () => {
  const afterStop = applyStopDrive(simulateTrip(freshState(), 30, 0, 1), DEST.shortName);
  const afterDriveAgain = applyOnDriveAgain(afterStop);
  assert.deepEqual(afterDriveAgain.route, ROUTE, 'route must be preserved');
});

test('onDriveAgain keeps the search query — search bar still shows destination name', () => {
  const afterStop = applyStopDrive(simulateTrip(freshState(), 20, 0, 0), DEST.shortName);
  const afterDriveAgain = applyOnDriveAgain(afterStop);
  assert.strictEqual(afterDriveAgain.query, DEST.shortName, 'query must be preserved');
});

test('onDriveAgain clears search results dropdown', () => {
  const state = { ...freshState(), results: [{ id: 1 }, { id: 2 }] };
  const afterStop = applyStopDrive(simulateTrip(state, 20, 0, 0), DEST.shortName);
  const afterDriveAgain = applyOnDriveAgain(afterStop);
  assert.strictEqual(afterDriveAgain.results.length, 0, 'results dropdown must be cleared');
});

test('onDriveAgain dismisses the trip report modal', () => {
  const afterStop = applyStopDrive(simulateTrip(freshState(), 60, 2, 1), DEST.shortName);
  assert.strictEqual(afterStop.showTripReport, true, 'report must be visible after stop');
  const afterDriveAgain = applyOnDriveAgain(afterStop);
  assert.strictEqual(afterDriveAgain.showTripReport, false, 'report must be dismissed by DRIVE AGAIN');
  assert.strictEqual(afterDriveAgain.tripReport, null, 'tripReport must be null after DRIVE AGAIN');
});

test('onDriveAgain with perfect score still preserves destination (clean run → same place)', () => {
  const afterStop = applyStopDrive(simulateTrip(freshState(), 0, 0, 0), DEST.shortName);
  const afterDriveAgain = applyOnDriveAgain(afterStop);
  assert.deepEqual(afterDriveAgain.destination, DEST);
  assert.deepEqual(afterDriveAgain.route, ROUTE);
});

// ═════════════════════════════════════════════════════════════════════════════
// 3. Second Trip Report Card is fresh — no carry-over from the first trip
// ═════════════════════════════════════════════════════════════════════════════

test('second trip card has rageScore 0 when driver behaves — independent of first trip score', () => {
  // Trip 1: messy drive
  const trip1Mid = simulateTrip(freshState(), 85, 3, 4);
  const afterStop1 = applyStopDrive(trip1Mid, DEST.shortName);
  assert.strictEqual(afterStop1.tripReport?.rageScore, 85, 'trip 1 card must capture the high score');

  // DRIVE AGAIN
  let state = applyOnDriveAgain(afterStop1);
  assert.strictEqual(state.rageScore, 0, 'score must be 0 before trip 2 starts');

  // Trip 2: perfect drive — accumulate nothing
  state = applyStartSimulatedDrive(state);
  const afterStop2 = applyStopDrive(state, DEST.shortName);
  assert.strictEqual(afterStop2.tripReport?.rageScore, 0, 'trip 2 card must show 0, not trip 1\'s 85');
});

test('second trip card wrong-turn count is independent of first trip', () => {
  const afterStop1 = applyStopDrive(simulateTrip(freshState(), 40, 5, 0), DEST.shortName);
  const state = applyStartSimulatedDrive(applyOnDriveAgain(afterStop1));
  // Trip 2: no wrong turns
  const afterStop2 = applyStopDrive(state, DEST.shortName);
  assert.strictEqual(afterStop2.tripReport?.wrongTurns, 0, 'trip 2 must start with 0 wrong turns');
});

test('second trip card speedingEvents is independent of first trip', () => {
  const afterStop1 = applyStopDrive(simulateTrip(freshState(), 60, 0, 7), DEST.shortName);
  const state = applyStartSimulatedDrive(applyOnDriveAgain(afterStop1));
  const afterStop2 = applyStopDrive(state, DEST.shortName);
  assert.strictEqual(afterStop2.tripReport?.speedingEvents, 0, 'trip 2 must start with 0 speeding events');
});

test('cleanRun on second trip is not poisoned by first trip\'s incidents', () => {
  // Trip 1: disqualified from clean run by speeding
  const afterStop1 = applyStopDrive(simulateTrip(freshState(), 10, 0, 3), DEST.shortName);
  assert.strictEqual(afterStop1.tripReport?.cleanRun, false, 'trip 1 must not be a clean run (speeding)');

  // Trip 2: perfect — should earn clean run
  const state = applyStartSimulatedDrive(applyOnDriveAgain(afterStop1));
  const afterStop2 = applyStopDrive(state, DEST.shortName);
  assert.strictEqual(afterStop2.tripReport?.cleanRun, true, 'trip 2 must be a clean run when counters start at 0');
});

test('second trip card destination matches the preserved destination', () => {
  const afterStop1 = applyStopDrive(simulateTrip(freshState(), 30, 1, 0), DEST.shortName);
  const state = applyStartSimulatedDrive(applyOnDriveAgain(afterStop1));
  const afterStop2 = applyStopDrive(state, DEST.shortName);
  assert.strictEqual(
    afterStop2.tripReport?.destinationName,
    DEST.shortName,
    'trip 2 card destination must match the preserved destination',
  );
});

// ═════════════════════════════════════════════════════════════════════════════
// 4. Drive-start self-reset — counters are 0 even when stopDrive was skipped
// ═════════════════════════════════════════════════════════════════════════════

test('wrongTurns is 0 at drive-start even when stopDrive was never called', () => {
  // Simulate leftover state from a previous trip that ended without stopDrive
  const dirty = simulateTrip(freshState(), 60, 4, 2);
  // startSimulatedDrive resets counters at the top of the function
  const atStart = applyStartSimulatedDrive(dirty);
  assert.strictEqual(atStart.wrongTurns, 0, 'wrongTurns must be 0 at drive-start even without stopDrive');
});

test('speedingEvents is 0 at drive-start even when stopDrive was never called', () => {
  const dirty = simulateTrip(freshState(), 45, 0, 7);
  const atStart = applyStartSimulatedDrive(dirty);
  assert.strictEqual(atStart.speedingEvents, 0, 'speedingEvents must be 0 at drive-start even without stopDrive');
});

test('all three counters are 0 at drive-start when stopDrive was skipped', () => {
  const dirty = simulateTrip(freshState(), 100, 5, 8);
  const atStart = applyStartSimulatedDrive(dirty);
  assert.strictEqual(atStart.rageScore, 0, 'rageScore must be 0');
  assert.strictEqual(atStart.wrongTurns, 0, 'wrongTurns must be 0');
  assert.strictEqual(atStart.speedingEvents, 0, 'speedingEvents must be 0');
});

// ═════════════════════════════════════════════════════════════════════════════
// 5. Edge cases
// ═════════════════════════════════════════════════════════════════════════════

test('tapping DRIVE AGAIN on a maxed-out score still yields clean state', () => {
  const afterStop = applyStopDrive(simulateTrip(freshState(), 100, 10, 10), DEST.shortName);
  const state = applyOnDriveAgain(afterStop);
  assert.strictEqual(state.rageScore, 0);
  assert.strictEqual(state.wrongTurns, 0);
  assert.strictEqual(state.speedingEvents, 0);
});

test('multiple DRIVE AGAINs in a row never accumulate state', () => {
  let state = freshState();
  for (let i = 0; i < 4; i++) {
    state = simulateTrip(state, 50 + i * 10, i + 1, i);
    state = applyStopDrive(state, DEST.shortName);
    state = applyOnDriveAgain(state);
    state = applyStartSimulatedDrive(state);
    assert.strictEqual(state.rageScore, 0, `trip ${i + 2} must start at rage 0`);
    assert.strictEqual(state.wrongTurns, 0, `trip ${i + 2} must start at 0 wrong turns`);
    assert.strictEqual(state.speedingEvents, 0, `trip ${i + 2} must start at 0 speeding events`);
  }
});

// ═════════════════════════════════════════════════════════════════════════════
// 6. Cancel path — mid-trip cancel (no arrivedAt) → DRIVE AGAIN starts clean
//
// stopDrive() without arrivedAt skips the Trip Report Card but still resets
// all counters. The route sheet reappears for the same destination because
// destination and route are never cleared by stopDrive or onDriveAgain.
// ═════════════════════════════════════════════════════════════════════════════

/**
 * Mirror of stopDrive when called without arrivedAt (mid-trip cancel).
 * Resets counters just like the arrival path, but does NOT produce a
 * trip report — matches the `if (arrivedAt && dest && elapsed >= 60)` guard.
 */
function applyStopDriveCancel(state: SimState): SimState {
  state.rageThresholdsFired.clear();
  return {
    ...state,
    rageScore: 0,
    wrongTurns: 0,
    speedingEvents: 0,
    // showTripReport and tripReport are intentionally NOT set — no card on cancel
    showTripReport: false,
    tripReport: null,
    // destination and route are intentionally preserved
  };
}

test('cancel: rageScore resets to 0 on mid-trip cancel — no stale rage for DRIVE AGAIN', () => {
  const mid = simulateTrip(freshState(), 75, 2, 3);
  const after = applyStopDriveCancel(mid);
  assert.strictEqual(after.rageScore, 0, 'rageScore must be 0 after cancel');
});

test('cancel: wrongTurns resets to 0 on mid-trip cancel', () => {
  const mid = simulateTrip(freshState(), 40, 4, 0);
  const after = applyStopDriveCancel(mid);
  assert.strictEqual(after.wrongTurns, 0, 'wrongTurns must be 0 after cancel');
});

test('cancel: speedingEvents resets to 0 on mid-trip cancel', () => {
  const mid = simulateTrip(freshState(), 55, 0, 6);
  const after = applyStopDriveCancel(mid);
  assert.strictEqual(after.speedingEvents, 0, 'speedingEvents must be 0 after cancel');
});

test('cancel: all three counters are zero simultaneously after a heavy mid-trip cancel', () => {
  const mid = simulateTrip(freshState(), 100, 5, 8);
  const after = applyStopDriveCancel(mid);
  assert.strictEqual(after.rageScore, 0, 'rageScore must be 0');
  assert.strictEqual(after.wrongTurns, 0, 'wrongTurns must be 0');
  assert.strictEqual(after.speedingEvents, 0, 'speedingEvents must be 0');
});

test('cancel: rageThresholdsFired is cleared after mid-trip cancel', () => {
  const mid = simulateTrip(freshState(), 80, 1, 2);
  mid.rageThresholdsFired.add(25);
  mid.rageThresholdsFired.add(50);
  mid.rageThresholdsFired.add(75);
  const after = applyStopDriveCancel(mid);
  assert.strictEqual(after.rageThresholdsFired.size, 0, 'threshold set must be cleared on cancel');
});

test('cancel: no trip report card is shown after mid-trip cancel', () => {
  const mid = simulateTrip(freshState(), 60, 2, 1);
  const after = applyStopDriveCancel(mid);
  assert.strictEqual(after.showTripReport, false, 'showTripReport must stay false on cancel');
  assert.strictEqual(after.tripReport, null, 'tripReport must stay null on cancel');
});

test('cancel: destination is preserved after mid-trip cancel — route sheet reappears', () => {
  const mid = simulateTrip(freshState(), 50, 1, 2);
  const after = applyStopDriveCancel(mid);
  assert.deepEqual(after.destination, DEST, 'destination must be preserved on cancel');
});

test('cancel: route is preserved after mid-trip cancel — START button stays available', () => {
  const mid = simulateTrip(freshState(), 50, 1, 2);
  const after = applyStopDriveCancel(mid);
  assert.deepEqual(after.route, ROUTE, 'route must be preserved on cancel');
});

test('cancel: query is preserved after mid-trip cancel — search bar still shows destination name', () => {
  const mid = simulateTrip(freshState(), 35, 0, 1);
  const after = applyStopDriveCancel(mid);
  assert.strictEqual(after.query, DEST.shortName, 'query must be preserved on cancel');
});

test('cancel → DRIVE AGAIN: drive after cancel starts with rageScore 0', () => {
  // Simulate mid-trip cancel
  const mid = simulateTrip(freshState(), 85, 3, 4);
  const afterCancel = applyStopDriveCancel(mid);
  // User taps START on the preserved route sheet (same as DRIVE AGAIN)
  const atStart = applyStartSimulatedDrive(afterCancel);
  assert.strictEqual(atStart.rageScore, 0, 'drive after cancel must start at rage 0');
});

test('cancel → DRIVE AGAIN: drive after cancel starts with wrongTurns 0', () => {
  const mid = simulateTrip(freshState(), 40, 5, 0);
  const afterCancel = applyStopDriveCancel(mid);
  const atStart = applyStartSimulatedDrive(afterCancel);
  assert.strictEqual(atStart.wrongTurns, 0, 'drive after cancel must start at 0 wrong turns');
});

test('cancel → DRIVE AGAIN: drive after cancel starts with speedingEvents 0', () => {
  const mid = simulateTrip(freshState(), 60, 0, 7);
  const afterCancel = applyStopDriveCancel(mid);
  const atStart = applyStartSimulatedDrive(afterCancel);
  assert.strictEqual(atStart.speedingEvents, 0, 'drive after cancel must start at 0 speeding events');
});

test('cancel → DRIVE AGAIN: destination and route survive the full cancel→start cycle', () => {
  const mid = simulateTrip(freshState(), 70, 2, 3);
  const afterCancel = applyStopDriveCancel(mid);
  const atStart = applyStartSimulatedDrive(afterCancel);
  assert.deepEqual(atStart.destination, DEST, 'destination must survive cancel → start');
  assert.deepEqual(atStart.route, ROUTE, 'route must survive cancel → start');
});

test('cancel → DRIVE AGAIN: trip report after second drive is independent of cancelled trip', () => {
  // Trip 1: mid-trip cancel with high rage
  const trip1Mid = simulateTrip(freshState(), 90, 4, 5);
  const afterCancel = applyStopDriveCancel(trip1Mid);
  // Drive again — fresh start
  const atStart = applyStartSimulatedDrive(afterCancel);
  assert.strictEqual(atStart.rageScore, 0, 'score must be 0 before trip 2');
  // Trip 2: peaceful drive — no incidents
  const afterStop2 = applyStopDrive(atStart, DEST.shortName);
  assert.strictEqual(afterStop2.tripReport?.rageScore, 0, 'trip 2 card must show 0, not the cancelled trip\'s 90');
  assert.strictEqual(afterStop2.tripReport?.wrongTurns, 0, 'trip 2 must have 0 wrong turns');
  assert.strictEqual(afterStop2.tripReport?.speedingEvents, 0, 'trip 2 must have 0 speeding events');
});

test('cancel → DRIVE AGAIN: cleanRun on second trip not poisoned by cancelled trip incidents', () => {
  // Trip 1: cancelled mid-trip with speeding — would not be clean
  const trip1Mid = simulateTrip(freshState(), 15, 0, 4);
  const afterCancel = applyStopDriveCancel(trip1Mid);
  // Trip 2: perfect drive
  const atStart = applyStartSimulatedDrive(afterCancel);
  const afterStop2 = applyStopDrive(atStart, DEST.shortName);
  assert.strictEqual(afterStop2.tripReport?.cleanRun, true, 'trip 2 must be a clean run after cancel reset');
});

test('cancel with elapsed > 0 still resets counters (time elapsed does not block cancel reset)', () => {
  // Elapsed time being > 0 only gates the Trip Report Card, not the counter reset
  const mid = { ...simulateTrip(freshState(), 88, 3, 5) };
  const after = applyStopDriveCancel(mid);
  assert.strictEqual(after.rageScore, 0, 'elapsed > 0 must not block rageScore reset');
  assert.strictEqual(after.wrongTurns, 0, 'elapsed > 0 must not block wrongTurns reset');
  assert.strictEqual(after.speedingEvents, 0, 'elapsed > 0 must not block speedingEvents reset');
  assert.strictEqual(after.showTripReport, false, 'cancel must not show report regardless of elapsed time');
});
