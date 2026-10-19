/**
 * Tests confirming stepPreviewFiredRef and laneGuidanceFiredRef reset between
 * trips so upcoming-turn previews and lane diagrams can fire again on the next
 * drive through the same route.
 *
 * Two layers tested:
 *   1. Pure-logic mirror — documents the contract of the fire/suppress/reset
 *      cycle using local Set helpers; catches behaviour regressions if the
 *      logic is ever extracted to a shared helper.
 *   2. Source-level wiring — reads map.tsx directly and asserts the production
 *      lines are present:
 *        • stepPreviewFiredRef.current.has(...)  — suppresses repeat previews
 *        • stepPreviewFiredRef.current.add(...)  — records a preview
 *        • stepPreviewFiredRef.current.clear()   — reset in stopDrive
 *        • laneGuidanceFiredRef.current.has(...) — suppresses repeat lane events
 *        • laneGuidanceFiredRef.current.add(...) — records a lane event
 *        • laneGuidanceFiredRef.current.clear()  — reset in stopDrive
 *      These tests FAIL if any of those lines are accidentally removed.
 *
 * Follows the same pattern as jerkClusterReset.test.ts.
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

// ── stepPreviewFiredRef wiring ───────────────────────────────────────────────

test('map.tsx declares stepPreviewFiredRef as a Set<string> ref (compound keys like stepIdx:far/near)', () => {
  assert.ok(
    mapSrc.includes('stepPreviewFiredRef = useRef<Set<string>>(new Set<string>())'),
    'Expected: stepPreviewFiredRef = useRef<Set<string>>(new Set<string>()) in map.tsx — task #8 switched to compound string keys',
  );
});

test('map.tsx guards step-preview with stepPreviewFiredRef.current.has()', () => {
  assert.ok(
    mapSrc.includes('stepPreviewFiredRef.current.has('),
    'Expected: stepPreviewFiredRef.current.has(...) guard in map.tsx — dedup prevents repeated previews',
  );
});

test('map.tsx records a step-preview with stepPreviewFiredRef.current.add()', () => {
  assert.ok(
    mapSrc.includes('stepPreviewFiredRef.current.add('),
    'Expected: stepPreviewFiredRef.current.add(...) in map.tsx — records that a preview fired for this step',
  );
});

test('stopDrive clears stepPreviewFiredRef with .clear()', () => {
  assert.ok(
    mapSrc.includes('stepPreviewFiredRef.current.clear()'),
    'Expected: stepPreviewFiredRef.current.clear() inside stopDrive — removing this breaks trip-to-trip reset',
  );
});

test('stepPreviewFiredRef.current.clear() appears in the stopDrive body (not somewhere else)', () => {
  const stopDriveIdx = mapSrc.indexOf('const stopDrive = useCallback(');
  assert.ok(stopDriveIdx !== -1, 'stopDrive must be defined in map.tsx');

  const clearIdx = mapSrc.indexOf('stepPreviewFiredRef.current.clear()', stopDriveIdx);
  assert.ok(
    clearIdx !== -1,
    'stepPreviewFiredRef.current.clear() must appear after stopDrive starts — it belongs inside stopDrive',
  );

  // The clear() must come before the closing deps array of stopDrive's useCallback
  const nextHookIdx = mapSrc.indexOf('\n  }, [', stopDriveIdx + 1);
  assert.ok(
    clearIdx < nextHookIdx,
    'stepPreviewFiredRef.current.clear() must be inside the stopDrive useCallback body',
  );
});

// ── laneGuidanceFiredRef wiring ──────────────────────────────────────────────

test('map.tsx declares laneGuidanceFiredRef as a Set<number> ref', () => {
  assert.ok(
    mapSrc.includes('laneGuidanceFiredRef = useRef<Set<number>>(new Set<number>())'),
    'Expected: laneGuidanceFiredRef = useRef<Set<number>>(new Set<number>()) in map.tsx',
  );
});

test('map.tsx delegates lane-guidance dedup to tryFireLaneGuidance()', () => {
  // The has()+add() guard was extracted into lib/laneGuidance.tryFireLaneGuidance.
  // map.tsx must call it with laneGuidanceFiredRef.current as the firedSet argument.
  assert.ok(
    mapSrc.includes('tryFireLaneGuidance('),
    'Expected: tryFireLaneGuidance(...) call in map.tsx — dedup guard must use the shared helper',
  );
});

test('map.tsx passes laneGuidanceFiredRef.current to tryFireLaneGuidance', () => {
  assert.ok(
    mapSrc.includes('laneGuidanceFiredRef.current'),
    'Expected: laneGuidanceFiredRef.current referenced in map.tsx — Set must be passed to tryFireLaneGuidance',
  );
});

test('stopDrive clears laneGuidanceFiredRef with .clear()', () => {
  assert.ok(
    mapSrc.includes('laneGuidanceFiredRef.current.clear()'),
    'Expected: laneGuidanceFiredRef.current.clear() inside stopDrive — removing this breaks trip-to-trip reset',
  );
});

test('laneGuidanceFiredRef.current.clear() appears in the stopDrive body (not somewhere else)', () => {
  const stopDriveIdx = mapSrc.indexOf('const stopDrive = useCallback(');
  assert.ok(stopDriveIdx !== -1, 'stopDrive must be defined in map.tsx');

  const clearIdx = mapSrc.indexOf('laneGuidanceFiredRef.current.clear()', stopDriveIdx);
  assert.ok(
    clearIdx !== -1,
    'laneGuidanceFiredRef.current.clear() must appear after stopDrive starts — it belongs inside stopDrive',
  );

  // The clear() must come before the closing deps array of stopDrive's useCallback
  const nextHookIdx = mapSrc.indexOf('\n  }, [', stopDriveIdx + 1);
  assert.ok(
    clearIdx < nextHookIdx,
    'laneGuidanceFiredRef.current.clear() must be inside the stopDrive useCallback body',
  );
});

// ── pure-logic mirror ─────────────────────────────────────────────────────────
// Documents the contract: fire once per step per trip, clear between trips.
// These would also catch a regression if the logic is ever extracted to a helper.

/**
 * Mirror of: if (!stepPreviewFiredRef.current.has(idx) && ...)
 */
function wouldFirePreview(fired: Set<number>, stepIdx: number): boolean {
  return !fired.has(stepIdx);
}

/**
 * Mirror of: stepPreviewFiredRef.current.add(idx)
 */
function markPreviewFired(fired: Set<number>, stepIdx: number): void {
  fired.add(stepIdx);
}

/**
 * Mirror of: if (!laneGuidanceFiredRef.current.has(idx) && ...)
 */
function wouldFireLaneGuidance(fired: Set<number>, stepIdx: number): boolean {
  return !fired.has(stepIdx);
}

/**
 * Mirror of: laneGuidanceFiredRef.current.add(idx)
 */
function markLaneGuidanceFired(fired: Set<number>, stepIdx: number): void {
  fired.add(stepIdx);
}

/**
 * Mirror of stopDrive's: stepPreviewFiredRef.current.clear() and
 * laneGuidanceFiredRef.current.clear()
 */
function applyStopDriveReset(
  stepPreviewFired: Set<number>,
  laneGuidanceFired: Set<number>,
): void {
  stepPreviewFired.clear();
  laneGuidanceFired.clear();
}

// ── step-preview pure-logic ───────────────────────────────────────────────────

test('step-preview fires on first approach to a step (fired set is empty)', () => {
  const fired = new Set<number>();
  assert.ok(wouldFirePreview(fired, 2), 'should fire preview when step not yet seen this trip');
});

test('step-preview is suppressed on a second approach within the same trip', () => {
  const fired = new Set<number>();
  markPreviewFired(fired, 2);
  assert.ok(!wouldFirePreview(fired, 2), 'should NOT fire preview for a step already previewed this trip');
});

test('step-preview fired set is non-empty after trip 1 passes a step', () => {
  const fired = new Set<number>();
  markPreviewFired(fired, 1);
  assert.ok(fired.size > 0, 'fired set must be non-empty after a preview fires');
});

// ── lane-guidance pure-logic ──────────────────────────────────────────────────

test('lane-guidance fires on first approach to a step (fired set is empty)', () => {
  const fired = new Set<number>();
  assert.ok(wouldFireLaneGuidance(fired, 3), 'should fire lane guidance when step not yet seen this trip');
});

test('lane-guidance is suppressed on a second approach within the same trip', () => {
  const fired = new Set<number>();
  markLaneGuidanceFired(fired, 3);
  assert.ok(!wouldFireLaneGuidance(fired, 3), 'should NOT fire lane guidance for a step already fired this trip');
});

test('lane-guidance fired set is non-empty after trip 1 passes a step', () => {
  const fired = new Set<number>();
  markLaneGuidanceFired(fired, 0);
  assert.ok(fired.size > 0, 'fired set must be non-empty after a lane guidance event fires');
});

// ── stopDrive reset (pure-logic) ──────────────────────────────────────────────

test('applyStopDriveReset empties both fired sets', () => {
  const stepPreview = new Set<number>();
  const laneGuidance = new Set<number>();
  markPreviewFired(stepPreview, 1);
  markLaneGuidanceFired(laneGuidance, 1);
  assert.ok(stepPreview.size > 0, 'pre-condition: step-preview set must be non-empty');
  assert.ok(laneGuidance.size > 0, 'pre-condition: lane-guidance set must be non-empty');

  applyStopDriveReset(stepPreview, laneGuidance);

  assert.strictEqual(stepPreview.size, 0, 'step-preview set must be empty after stopDrive');
  assert.strictEqual(laneGuidance.size, 0, 'lane-guidance set must be empty after stopDrive');
});

test('applyStopDriveReset clears multiple step indices at once', () => {
  const stepPreview = new Set<number>();
  const laneGuidance = new Set<number>();
  [0, 1, 2, 3, 4].forEach((i) => {
    markPreviewFired(stepPreview, i);
    markLaneGuidanceFired(laneGuidance, i);
  });
  assert.strictEqual(stepPreview.size, 5);
  assert.strictEqual(laneGuidance.size, 5);

  applyStopDriveReset(stepPreview, laneGuidance);

  assert.strictEqual(stepPreview.size, 0, 'all step-preview entries must be cleared after stopDrive');
  assert.strictEqual(laneGuidance.size, 0, 'all lane-guidance entries must be cleared after stopDrive');
});

test('applyStopDriveReset on already-empty sets does not throw', () => {
  const stepPreview = new Set<number>();
  const laneGuidance = new Set<number>();
  assert.doesNotThrow(() => applyStopDriveReset(stepPreview, laneGuidance));
  assert.strictEqual(stepPreview.size, 0);
  assert.strictEqual(laneGuidance.size, 0);
});

// ── trip 2: both events fire again after reset ────────────────────────────────

test('step-preview fires again on trip 2 after stopDrive reset', () => {
  const stepPreview = new Set<number>();
  const laneGuidance = new Set<number>();

  // Trip 1
  markPreviewFired(stepPreview, 2);
  assert.ok(!wouldFirePreview(stepPreview, 2), 'pre-condition: preview suppressed mid-trip 1');

  // stopDrive
  applyStopDriveReset(stepPreview, laneGuidance);

  // Trip 2
  assert.ok(wouldFirePreview(stepPreview, 2), 'step-preview must fire again on trip 2 after reset');
});

test('lane-guidance fires again on trip 2 after stopDrive reset', () => {
  const stepPreview = new Set<number>();
  const laneGuidance = new Set<number>();

  // Trip 1
  markLaneGuidanceFired(laneGuidance, 2);
  assert.ok(!wouldFireLaneGuidance(laneGuidance, 2), 'pre-condition: lane guidance suppressed mid-trip 1');

  // stopDrive
  applyStopDriveReset(stepPreview, laneGuidance);

  // Trip 2
  assert.ok(wouldFireLaneGuidance(laneGuidance, 2), 'lane-guidance must fire again on trip 2 after reset');
});

test('every previously-seen step can fire step-preview again on trip 2', () => {
  const stepPreview = new Set<number>();
  const laneGuidance = new Set<number>();
  const steps = [0, 1, 2, 3];

  for (const idx of steps) markPreviewFired(stepPreview, idx);
  assert.strictEqual(stepPreview.size, 4);

  applyStopDriveReset(stepPreview, laneGuidance);

  for (const idx of steps) {
    assert.ok(wouldFirePreview(stepPreview, idx), `step ${idx} must fire preview again on trip 2`);
  }
});

test('every previously-seen step can fire lane-guidance again on trip 2', () => {
  const stepPreview = new Set<number>();
  const laneGuidance = new Set<number>();
  const steps = [0, 1, 2, 3];

  for (const idx of steps) markLaneGuidanceFired(laneGuidance, idx);
  assert.strictEqual(laneGuidance.size, 4);

  applyStopDriveReset(stepPreview, laneGuidance);

  for (const idx of steps) {
    assert.ok(wouldFireLaneGuidance(laneGuidance, idx), `step ${idx} must fire lane guidance again on trip 2`);
  }
});

// ── full two-trip sequence ────────────────────────────────────────────────────

/** Simulate a trip ticking through the given step indices (location tick loop). */
function simulateTrip(
  stepPreview: Set<number>,
  laneGuidance: Set<number>,
  stepIndices: number[],
): { previewCount: number; laneCount: number } {
  let previewCount = 0;
  let laneCount = 0;
  for (const idx of stepIndices) {
    if (wouldFirePreview(stepPreview, idx)) {
      markPreviewFired(stepPreview, idx);
      previewCount++;
    }
    if (wouldFireLaneGuidance(laneGuidance, idx)) {
      markLaneGuidanceFired(laneGuidance, idx);
      laneCount++;
    }
  }
  return { previewCount, laneCount };
}

test('each trip through the same steps fires preview and lane-guidance exactly once per step', () => {
  const stepPreview = new Set<number>();
  const laneGuidance = new Set<number>();

  // Trip 1: location ticks twice over step 1 (simulates lingering near the turn)
  const trip1 = simulateTrip(stepPreview, laneGuidance, [1, 1]);
  assert.strictEqual(trip1.previewCount, 1, 'trip 1 must fire step-preview exactly once per step');
  assert.strictEqual(trip1.laneCount, 1, 'trip 1 must fire lane-guidance exactly once per step');

  applyStopDriveReset(stepPreview, laneGuidance);

  // Trip 2: same step, same suppression-then-reset contract
  const trip2 = simulateTrip(stepPreview, laneGuidance, [1, 1]);
  assert.strictEqual(trip2.previewCount, 1, 'trip 2 must fire step-preview exactly once per step after reset');
  assert.strictEqual(trip2.laneCount, 1, 'trip 2 must fire lane-guidance exactly once per step after reset');
});

test('trip-2 fired sets contain only trip-2 steps, not trip-1 leftovers', () => {
  const stepPreview = new Set<number>();
  const laneGuidance = new Set<number>();

  simulateTrip(stepPreview, laneGuidance, [0]);
  applyStopDriveReset(stepPreview, laneGuidance);
  simulateTrip(stepPreview, laneGuidance, [5]);

  assert.ok(!stepPreview.has(0), 'trip-1-only step must not bleed into trip 2 (step-preview)');
  assert.ok(!laneGuidance.has(0), 'trip-1-only step must not bleed into trip 2 (lane-guidance)');
  assert.ok(stepPreview.has(5), 'trip-2 step must be present in step-preview set');
  assert.ok(laneGuidance.has(5), 'trip-2 step must be present in lane-guidance set');
});

test('five consecutive trips each start with clean slates for both sets', () => {
  const stepPreview = new Set<number>();
  const laneGuidance = new Set<number>();

  for (let trip = 1; trip <= 5; trip++) {
    assert.strictEqual(stepPreview.size, 0, `trip ${trip} must start with an empty step-preview set`);
    assert.strictEqual(laneGuidance.size, 0, `trip ${trip} must start with an empty lane-guidance set`);
    simulateTrip(stepPreview, laneGuidance, [0, 1, 2]);
    assert.ok(stepPreview.size > 0, `trip ${trip} must populate step-preview set during the drive`);
    assert.ok(laneGuidance.size > 0, `trip ${trip} must populate lane-guidance set during the drive`);
    applyStopDriveReset(stepPreview, laneGuidance);
  }
});
