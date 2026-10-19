/**
 * Tests confirming stepPreviewFiredRef resets cleanly between trips so
 * turn-preview announcements fire again on trip 2 for every step that was
 * already previewed on trip 1.
 *
 * Production keys are compound strings: `${stepIdx}:far` (600–1000 m out)
 * and `${stepIdx}:near` (80–250 m out).  If the Set is not cleared between
 * trips those keys collide and the driver hears nothing.
 *
 * Two layers:
 *   1. Source-level wiring — reads map.tsx and asserts:
 *        • stepPreviewFiredRef declared as Set<string>
 *        • compound `:far` / `:near` keys used for .has() and .add()
 *        • stepPreviewFiredRef.current.clear() is present inside stopDrive
 *   2. Pure-logic multi-trip mirror — mirrors the exact compound-key logic
 *      from the location-tick loop; catches regressions if logic is refactored.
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

test('map.tsx declares stepPreviewFiredRef as Set<string> (compound string keys)', () => {
  assert.ok(
    mapSrc.includes('stepPreviewFiredRef = useRef<Set<string>>(new Set<string>())'),
    'stepPreviewFiredRef must be Set<string> — compound keys like "2:far" require strings, not numbers',
  );
});

test('map.tsx guards the :far threshold with stepPreviewFiredRef.current.has()', () => {
  assert.ok(
    mapSrc.includes('stepPreviewFiredRef.current.has(`${idx}:far`)') ||
      mapSrc.includes("stepPreviewFiredRef.current.has(`${idx}:far`)"),
    'Expected stepPreviewFiredRef.current.has(`${idx}:far`) guard — prevents re-announcing the far preview',
  );
});

test('map.tsx records the :far threshold with stepPreviewFiredRef.current.add()', () => {
  assert.ok(
    mapSrc.includes('stepPreviewFiredRef.current.add(`${idx}:far`)') ||
      mapSrc.includes("stepPreviewFiredRef.current.add(`${idx}:far`)"),
    'Expected stepPreviewFiredRef.current.add(`${idx}:far`) — records that far-preview fired for this step',
  );
});

test('map.tsx guards the :near threshold with stepPreviewFiredRef.current.has()', () => {
  assert.ok(
    mapSrc.includes('stepPreviewFiredRef.current.has(`${idx}:near`)') ||
      mapSrc.includes("stepPreviewFiredRef.current.has(`${idx}:near`)"),
    'Expected stepPreviewFiredRef.current.has(`${idx}:near`) guard — prevents re-announcing the near preview',
  );
});

test('map.tsx records the :near threshold with stepPreviewFiredRef.current.add()', () => {
  assert.ok(
    mapSrc.includes('stepPreviewFiredRef.current.add(`${idx}:near`)') ||
      mapSrc.includes("stepPreviewFiredRef.current.add(`${idx}:near`)"),
    'Expected stepPreviewFiredRef.current.add(`${idx}:near`) — records that near-preview fired for this step',
  );
});

test('stopDrive contains stepPreviewFiredRef.current.clear()', () => {
  const stopDriveStart = mapSrc.indexOf('const stopDrive = useCallback(');
  assert.ok(stopDriveStart !== -1, 'stopDrive must be defined in map.tsx');

  const clearIdx = mapSrc.indexOf('stepPreviewFiredRef.current.clear()', stopDriveStart);
  assert.ok(
    clearIdx !== -1,
    'stepPreviewFiredRef.current.clear() must appear inside stopDrive — ' +
      'without this, trip-1 compound keys bleed into trip 2 and silence turn previews',
  );

  // Must land before the closing deps array `}, [` of stopDrive's useCallback
  const closingDepsIdx = mapSrc.indexOf('\n  }, [', stopDriveStart + 1);
  assert.ok(
    clearIdx < closingDepsIdx,
    'stepPreviewFiredRef.current.clear() must be inside the stopDrive useCallback body, not after it',
  );
});

function functionBodyAfter(signature: string): string {
  const start = mapSrc.indexOf(signature);
  assert.ok(start !== -1, `${signature} must be defined in map.tsx`);

  const nextFunction = mapSrc.indexOf('\n  const ', start + signature.length);
  assert.ok(nextFunction !== -1, `${signature} must end before the next component function`);
  return mapSrc.slice(start, nextFunction);
}

test('startSimulatedDrive clears step-preview keys before beginning a new simulated trip', () => {
  const body = functionBodyAfter('const startSimulatedDrive = () => {');
  assert.ok(
    body.includes('stepPreviewFiredRef.current.clear()'),
    'startSimulatedDrive must clear prior :far/:near keys so a repeat simulated route announces again',
  );
});

test('startGpsDrive clears step-preview keys before beginning a new GPS trip', () => {
  const body = functionBodyAfter('const startGpsDrive = async () => {');
  assert.ok(
    body.includes('stepPreviewFiredRef.current.clear()'),
    'startGpsDrive must clear prior :far/:near keys so a repeat GPS route announces again',
  );
});

// ── pure-logic multi-trip mirror ──────────────────────────────────────────────
// Mirrors the exact compound-key logic in the location-tick loop so that if
// the keys or the dedup pattern change, these tests catch it immediately.

/** Compound key for the far-threshold announcement (600–1000 m out). */
function farKey(stepIdx: number): string {
  return `${stepIdx}:far`;
}

/** Compound key for the near-threshold announcement (80–250 m out). */
function nearKey(stepIdx: number): string {
  return `${stepIdx}:near`;
}

/**
 * Mirror of the location-tick guard:
 *   if (!stepPreviewFiredRef.current.has(`${idx}:far`) && distToStep >= 600 && distToStep <= 1000)
 * Returns true when the announcement should fire.
 */
function wouldFireFar(fired: Set<string>, stepIdx: number): boolean {
  return !fired.has(farKey(stepIdx));
}

/**
 * Mirror of:
 *   if (!stepPreviewFiredRef.current.has(`${idx}:near`) && distToStep > 80 && distToStep <= 250)
 */
function wouldFireNear(fired: Set<string>, stepIdx: number): boolean {
  return !fired.has(nearKey(stepIdx));
}

/** Mirror of stepPreviewFiredRef.current.add(`${idx}:far`). */
function markFarFired(fired: Set<string>, stepIdx: number): void {
  fired.add(farKey(stepIdx));
}

/** Mirror of stepPreviewFiredRef.current.add(`${idx}:near`). */
function markNearFired(fired: Set<string>, stepIdx: number): void {
  fired.add(nearKey(stepIdx));
}

/** Mirror of stopDrive's stepPreviewFiredRef.current.clear(). */
function applyStopDriveClear(fired: Set<string>): void {
  fired.clear();
}

// ── single-trip dedup behaviour ───────────────────────────────────────────────

test('far-preview fires on first approach to a step', () => {
  const fired = new Set<string>();
  assert.ok(wouldFireFar(fired, 2), 'far-preview must fire when step 2:far has not been seen this trip');
});

test('far-preview is suppressed on second approach within the same trip', () => {
  const fired = new Set<string>();
  markFarFired(fired, 2);
  assert.ok(!wouldFireFar(fired, 2), 'far-preview must NOT fire again for step 2 within the same trip');
});

test('near-preview fires on first approach to a step', () => {
  const fired = new Set<string>();
  assert.ok(wouldFireNear(fired, 2), 'near-preview must fire when step 2:near has not been seen this trip');
});

test('near-preview is suppressed on second approach within the same trip', () => {
  const fired = new Set<string>();
  markNearFired(fired, 2);
  assert.ok(!wouldFireNear(fired, 2), 'near-preview must NOT fire again for step 2 within the same trip');
});

test('far and near keys are independent — marking far does not suppress near', () => {
  const fired = new Set<string>();
  markFarFired(fired, 3);
  assert.ok(wouldFireNear(fired, 3), 'near-preview must still fire after only far has been marked');
});

test('near and far keys are independent — marking near does not suppress far', () => {
  const fired = new Set<string>();
  markNearFired(fired, 3);
  assert.ok(wouldFireFar(fired, 3), 'far-preview must still fire after only near has been marked');
});

// ── applyStopDriveClear (reset between trips) ─────────────────────────────────

test('applyStopDriveClear empties the compound-key fired set', () => {
  const fired = new Set<string>();
  markFarFired(fired, 1);
  markNearFired(fired, 1);
  assert.strictEqual(fired.size, 2, 'pre-condition: two compound keys must be present before clear');

  applyStopDriveClear(fired);

  assert.strictEqual(fired.size, 0, 'fired set must be empty after stopDrive clears it');
});

test('applyStopDriveClear removes keys for all previously-seen steps', () => {
  const fired = new Set<string>();
  [0, 1, 2, 3].forEach((i) => {
    markFarFired(fired, i);
    markNearFired(fired, i);
  });
  assert.strictEqual(fired.size, 8, 'pre-condition: 4 steps × 2 keys = 8 entries');

  applyStopDriveClear(fired);

  assert.strictEqual(fired.size, 0, 'all compound keys must be removed by stopDrive clear');
});

test('applyStopDriveClear on already-empty set does not throw', () => {
  const fired = new Set<string>();
  assert.doesNotThrow(() => applyStopDriveClear(fired));
  assert.strictEqual(fired.size, 0);
});

// ── multi-trip: step 2 fires again on trip 2 ─────────────────────────────────

test('far-preview for step 2 fires again on trip 2 after stopDrive clear', () => {
  const fired = new Set<string>();

  // Trip 1: step 2 far-preview fires and is recorded
  assert.ok(wouldFireFar(fired, 2), 'trip 1 pre-condition: far-preview must be eligible before marking');
  markFarFired(fired, 2);
  assert.ok(!wouldFireFar(fired, 2), 'trip 1: far-preview must be suppressed after marking');

  // stopDrive between trips
  applyStopDriveClear(fired);

  // Trip 2: same step must be eligible again
  assert.ok(
    wouldFireFar(fired, 2),
    'trip 2: far-preview for step 2 must fire again after stopDrive clears the Set — ' +
      'without clear(), the driver hears no far announcement on trip 2',
  );
});

test('near-preview for step 2 fires again on trip 2 after stopDrive clear', () => {
  const fired = new Set<string>();

  // Trip 1
  assert.ok(wouldFireNear(fired, 2), 'trip 1 pre-condition: near-preview must be eligible');
  markNearFired(fired, 2);
  assert.ok(!wouldFireNear(fired, 2), 'trip 1: near-preview must be suppressed after marking');

  // stopDrive
  applyStopDriveClear(fired);

  // Trip 2
  assert.ok(
    wouldFireNear(fired, 2),
    'trip 2: near-preview for step 2 must fire again after stopDrive clear',
  );
});

test('both far and near previews fire again on trip 2 for all steps previewed in trip 1', () => {
  const fired = new Set<string>();
  const steps = [0, 1, 2, 3];

  // Trip 1: mark all steps
  for (const idx of steps) {
    markFarFired(fired, idx);
    markNearFired(fired, idx);
  }
  assert.strictEqual(fired.size, steps.length * 2, 'pre-condition: all compound keys recorded in trip 1');

  // stopDrive
  applyStopDriveClear(fired);

  // Trip 2: every step must be eligible again
  for (const idx of steps) {
    assert.ok(
      wouldFireFar(fired, idx),
      `trip 2: step ${idx}:far must fire again after stopDrive — bleed check`,
    );
    assert.ok(
      wouldFireNear(fired, idx),
      `trip 2: step ${idx}:near must fire again after stopDrive — bleed check`,
    );
  }
});

// ── simulate realistic two-trip sequence ─────────────────────────────────────

/**
 * One location-tick: fires far-preview if in [600, 1000] m range and not already
 * seen, fires near-preview if in (80, 250] m range and not already seen.
 * Returns which announcements fired this tick.
 */
function locationTick(
  fired: Set<string>,
  stepIdx: number,
  distToStep: number,
): { far: boolean; near: boolean } {
  let far = false;
  let near = false;

  if (!fired.has(farKey(stepIdx)) && distToStep >= 600 && distToStep <= 1000) {
    fired.add(farKey(stepIdx));
    far = true;
  }
  if (!fired.has(nearKey(stepIdx)) && distToStep > 80 && distToStep <= 250) {
    fired.add(nearKey(stepIdx));
    near = true;
  }

  return { far, near };
}

test('realistic two-trip sequence: step 2 announces both thresholds on each trip exactly once', () => {
  const fired = new Set<string>();

  // ── Trip 1 ─────────────────────────────────────────────────────────────────
  // Simulate approaching step 2: driver is polled multiple times in each range.
  const trip1FarTick1 = locationTick(fired, 2, 800);   // inside far window → fire
  const trip1FarTick2 = locationTick(fired, 2, 700);   // still in far window → suppress
  const trip1NearTick1 = locationTick(fired, 2, 200);  // inside near window → fire
  const trip1NearTick2 = locationTick(fired, 2, 150);  // still in near window → suppress

  assert.ok(trip1FarTick1.far, 'trip 1: far-preview must fire on first far-range tick');
  assert.ok(!trip1FarTick2.far, 'trip 1: far-preview must be suppressed on second far-range tick');
  assert.ok(trip1NearTick1.near, 'trip 1: near-preview must fire on first near-range tick');
  assert.ok(!trip1NearTick2.near, 'trip 1: near-preview must be suppressed on second near-range tick');

  // Exactly two compound keys for step 2
  assert.ok(fired.has('2:far'), 'trip 1: 2:far key must be in the Set after far-preview fires');
  assert.ok(fired.has('2:near'), 'trip 1: 2:near key must be in the Set after near-preview fires');

  // ── stopDrive ──────────────────────────────────────────────────────────────
  applyStopDriveClear(fired);
  assert.strictEqual(fired.size, 0, 'fired set must be empty after stopDrive clear');

  // ── Trip 2 ─────────────────────────────────────────────────────────────────
  const trip2FarTick1 = locationTick(fired, 2, 900);   // same step, same window → must fire again
  const trip2FarTick2 = locationTick(fired, 2, 650);   // second tick → suppress
  const trip2NearTick1 = locationTick(fired, 2, 120);  // near window → must fire again
  const trip2NearTick2 = locationTick(fired, 2, 100);  // second tick → suppress

  assert.ok(
    trip2FarTick1.far,
    'trip 2: far-preview must fire again for step 2 — ' +
      'stopDrive.clear() must have removed 2:far or this tick is a silent skip',
  );
  assert.ok(!trip2FarTick2.far, 'trip 2: far-preview must still be suppressed within the same trip');
  assert.ok(
    trip2NearTick1.near,
    'trip 2: near-preview must fire again for step 2 — ' +
      'stopDrive.clear() must have removed 2:near or this tick is a silent skip',
  );
  assert.ok(!trip2NearTick2.near, 'trip 2: near-preview must still be suppressed within the same trip');
});

test('same route announces its far and near previews again after either drive-start reset', () => {
  const routeSteps = [2, 5];

  for (const startKind of ['simulated', 'gps'] as const) {
    const fired = new Set<string>();

    // Trip 1 reaches both preview bands for two upcoming turns.
    for (const stepIdx of routeSteps) {
      assert.deepStrictEqual(
        locationTick(fired, stepIdx, 800),
        { far: true, near: false },
        `${startKind}: trip 1 must announce the far preview for step ${stepIdx}`,
      );
      assert.deepStrictEqual(
        locationTick(fired, stepIdx, 180),
        { far: false, near: true },
        `${startKind}: trip 1 must announce the near preview for step ${stepIdx}`,
      );
    }

    // Both production start paths own a clear() in addition to stopDrive:
    // model the new route beginning with that fresh Set.
    applyStopDriveClear(fired);

    for (const stepIdx of routeSteps) {
      assert.deepStrictEqual(
        locationTick(fired, stepIdx, 800),
        { far: true, near: false },
        `${startKind}: trip 2 must repeat the far preview for step ${stepIdx}`,
      );
      assert.deepStrictEqual(
        locationTick(fired, stepIdx, 180),
        { far: false, near: true },
        `${startKind}: trip 2 must repeat the near preview for step ${stepIdx}`,
      );
    }
  }
});

test('five consecutive trips: far and near previews fire exactly once per step per trip', () => {
  const fired = new Set<string>();

  for (let trip = 1; trip <= 5; trip++) {
    assert.strictEqual(
      fired.size,
      0,
      `trip ${trip} must start with an empty compound-key set — stopDrive.clear() is missing or skipped`,
    );

    // Simulate two ticks in far window and two in near window for step 0
    const far1 = locationTick(fired, 0, 750);
    const far2 = locationTick(fired, 0, 700);
    const near1 = locationTick(fired, 0, 200);
    const near2 = locationTick(fired, 0, 150);

    assert.ok(far1.far, `trip ${trip}: first far tick must fire`);
    assert.ok(!far2.far, `trip ${trip}: second far tick must be suppressed`);
    assert.ok(near1.near, `trip ${trip}: first near tick must fire`);
    assert.ok(!near2.near, `trip ${trip}: second near tick must be suppressed`);

    // stopDrive clears for next trip
    applyStopDriveClear(fired);
  }
});

test('trip-1-only step keys do not appear in trip-2 fired set', () => {
  const fired = new Set<string>();

  // Trip 1: only step 1
  locationTick(fired, 1, 800);
  locationTick(fired, 1, 180);

  applyStopDriveClear(fired);

  // Trip 2: only step 5
  locationTick(fired, 5, 700);
  locationTick(fired, 5, 200);

  // Trip 1 step keys must not bleed through
  assert.ok(!fired.has('1:far'), 'trip-1 step 1:far must not bleed into trip 2 after clear');
  assert.ok(!fired.has('1:near'), 'trip-1 step 1:near must not bleed into trip 2 after clear');

  // Trip 2 step keys must be present
  assert.ok(fired.has('5:far'), 'trip-2 step 5:far must be recorded after firing');
  assert.ok(fired.has('5:near'), 'trip-2 step 5:near must be recorded after firing');
});
