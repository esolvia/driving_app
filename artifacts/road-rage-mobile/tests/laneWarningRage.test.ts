/**
 * Tests confirming the ignored-lane-warning rage fires exactly once and never
 * punishes a clean reroute or a stale warning from a previously-passed maneuver.
 *
 * Task #79 added +8 rage points when the driver goes off-route while a lane
 * warning is still active for the current step, with a 10-second suppression
 * window after a prior reroute.
 *
 * Two layers tested:
 *   1. Pure-logic mirror — documents the decision tree using local state helpers;
 *      catches behaviour regressions if the logic is ever extracted to a shared helper.
 *   2. Source-level wiring — reads map.tsx and asserts the production lines are present:
 *        • laneWarnedStepRef declaration (number ref, -1 = inactive)
 *        • lastRerouteTimeRef declaration
 *        • laneWarnedStepRef.current = idx  (set when lane guidance fires)
 *        • laneWarnedStepRef.current = -1   (cleared when step passed + on reroute + stopDrive)
 *        • addRagePoints(8)                 (the penalty)
 *        • lastRerouteTimeRef suppression guard (> 10_000)
 *        • lastRerouteTimeRef.current = 0   (cleared in stopDrive)
 *      These tests FAIL if any of those lines are accidentally removed.
 *
 * Follows the same pattern as stepPreviewLaneGuidanceReset.test.ts.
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

test('map.tsx declares laneWarnedStepRef as a number ref initialised to -1', () => {
  assert.ok(
    mapSrc.includes('laneWarnedStepRef = useRef<number>(-1)'),
    'Expected: laneWarnedStepRef = useRef<number>(-1) in map.tsx',
  );
});

test('map.tsx declares lastRerouteTimeRef as a number ref', () => {
  assert.ok(
    mapSrc.includes('lastRerouteTimeRef = useRef<number>(0)'),
    'Expected: lastRerouteTimeRef = useRef<number>(0) in map.tsx',
  );
});

test('map.tsx sets laneWarnedStepRef.current = idx when lane guidance fires', () => {
  assert.ok(
    mapSrc.includes('laneWarnedStepRef.current = idx'),
    'Expected: laneWarnedStepRef.current = idx in the lane guidance block of map.tsx',
  );
});

test('map.tsx clears laneWarnedStepRef to -1 when the driver passes the warned step', () => {
  // This clear is inside the step-advance loop (when driver reaches step within 80 m)
  assert.ok(
    mapSrc.includes('laneWarnedStepRef.current = -1'),
    'Expected: laneWarnedStepRef.current = -1 (step-advance clear) in map.tsx',
  );
});

test('map.tsx fires the lane-warning rage penalty via laneIgnorePoints helper', () => {
  // The penalty was refactored to use laneIgnorePoints() from lib/rageEventHelpers
  // instead of a hardcoded addRagePoints(8) call. Verify both the helper call and
  // the addRageEvent call using LANE_IGNORE_EVENT_ICON are present.
  assert.ok(
    mapSrc.includes('laneIgnorePoints(ignoreCount)'),
    'Expected: laneIgnorePoints(ignoreCount) in map.tsx — the escalating lane-warning penalty',
  );
  assert.ok(
    mapSrc.includes('LANE_IGNORE_EVENT_ICON'),
    'Expected: LANE_IGNORE_EVENT_ICON in map.tsx — the ⚠️ icon constant from rageEventHelpers',
  );
});

test('map.tsx suppresses the lane penalty within 10 s of a prior reroute', () => {
  assert.ok(
    mapSrc.includes('shouldFireLaneIgnorePenalty('),
    'Expected: shouldFireLaneIgnorePenalty( call in map.tsx — encapsulates the 10-second suppression and laneWarnedStep guard',
  );
});

test('map.tsx guards the lane penalty with laneWarnedStepRef.current !== -1', () => {
  assert.ok(
    mapSrc.includes('shouldFireLaneIgnorePenalty(laneWarnedStepRef.current, lastRerouteTimeRef.current)'),
    'Expected: shouldFireLaneIgnorePenalty(laneWarnedStepRef.current, lastRerouteTimeRef.current) in map.tsx — both guards delegated to helper',
  );
});

test('stopDrive resets laneWarnedStepRef to -1', () => {
  const stopDriveIdx = mapSrc.indexOf('const stopDrive = useCallback(');
  assert.ok(stopDriveIdx !== -1, 'stopDrive must be defined in map.tsx');

  const clearIdx = mapSrc.indexOf('laneWarnedStepRef.current = -1', stopDriveIdx);
  assert.ok(
    clearIdx !== -1,
    'laneWarnedStepRef.current = -1 must appear in stopDrive — removing this leaks state into the next trip',
  );
});

test('stopDrive resets lastRerouteTimeRef to 0', () => {
  const stopDriveIdx = mapSrc.indexOf('const stopDrive = useCallback(');
  assert.ok(stopDriveIdx !== -1, 'stopDrive must be defined in map.tsx');

  const clearIdx = mapSrc.indexOf('lastRerouteTimeRef.current = 0', stopDriveIdx);
  assert.ok(
    clearIdx !== -1,
    'lastRerouteTimeRef.current = 0 must appear in stopDrive — removing this leaks the timestamp into the next trip',
  );
});

test('map.tsx documents the rapid-tick guard preventing lane-penalty stacking (#219)', () => {
  // The comment must appear before the lane-penalty block so a reader
  // understands WHY rerouteLockRef prevents double-fire without having to trace
  // the entire async flow.
  assert.ok(
    mapSrc.includes('prevents rapid GPS tick from stacking') ||
    mapSrc.includes('laneWarnedStepRef penalty from stacking across rapid off-route ticks'),
    'Expected a comment in map.tsx explaining that rerouteLockRef set synchronously prevents rapid-tick lane-penalty stacking (#219)',
  );
});

// ── pure-logic mirror ─────────────────────────────────────────────────────────
// Documents the full decision tree without React.
// Mirrors the production logic from the reroute block + step-advance loop in map.tsx.

/**
 * Mirror of the lane guidance block:
 *   laneWarnedStepRef.current = idx
 */
function fireLaneGuidance(laneWarnedStep: { current: number }, stepIdx: number): void {
  laneWarnedStep.current = stepIdx;
}

/**
 * Mirror of the step-advance loop:
 *   if (laneWarnedStepRef.current === idx) laneWarnedStepRef.current = -1
 */
function advanceStep(laneWarnedStep: { current: number }, stepIdx: number): void {
  if (laneWarnedStep.current === stepIdx) laneWarnedStep.current = -1;
}

/**
 * Mirror of the lane-warning rage decision in map.tsx:
 *   if (laneWarnedStepRef.current !== -1 && Date.now() - lastRerouteTimeRef.current > 10_000)
 *     addRagePoints(8)
 *   lastRerouteTimeRef.current = Date.now()
 *   laneWarnedStepRef.current = -1
 */
function applyReroutePenalty(
  laneWarnedStep: { current: number },
  lastRerouteTime: { current: number },
  now: number,
): number {
  let pointsFired = 0;
  if (laneWarnedStep.current !== -1 && now - lastRerouteTime.current > 10_000) {
    pointsFired = 8;
  }
  lastRerouteTime.current = now;
  laneWarnedStep.current = -1;
  return pointsFired;
}

/**
 * Mirror of stopDrive reset:
 *   laneWarnedStepRef.current = -1
 *   lastRerouteTimeRef.current = 0
 */
function applyStopDriveReset(
  laneWarnedStep: { current: number },
  lastRerouteTime: { current: number },
): void {
  laneWarnedStep.current = -1;
  lastRerouteTime.current = 0;
}

// ── scenario 1: reroute while lane warning active → +8 points ────────────────

test('lane penalty fires (+8) when driver goes off-route while a lane warning is showing', () => {
  const laneWarnedStep = { current: -1 };
  const lastRerouteTime = { current: 0 };

  fireLaneGuidance(laneWarnedStep, 2);
  assert.strictEqual(laneWarnedStep.current, 2, 'pre-condition: laneWarnedStep must be 2 after lane guidance fires');

  const pts = applyReroutePenalty(laneWarnedStep, lastRerouteTime, 20_000);

  assert.strictEqual(pts, 8, 'must fire exactly +8 rage points for ignoring a lane warning');
  assert.strictEqual(laneWarnedStep.current, -1, 'laneWarnedStep must be cleared (-1) after the reroute');
  assert.strictEqual(lastRerouteTime.current, 20_000, 'lastRerouteTime must be updated to the reroute timestamp');
});

test('lane penalty fires only once for a single reroute event', () => {
  const laneWarnedStep = { current: -1 };
  const lastRerouteTime = { current: 0 };
  fireLaneGuidance(laneWarnedStep, 1);

  const pts = applyReroutePenalty(laneWarnedStep, lastRerouteTime, 20_000);
  assert.strictEqual(pts, 8, 'first reroute must fire +8');

  // A second call simulating a duplicate GPS tick — laneWarnedStep is already -1
  const pts2 = applyReroutePenalty(laneWarnedStep, lastRerouteTime, 20_001);
  assert.strictEqual(pts2, 0, 'second reroute call must not fire again — laneWarnedStep was cleared');
});

// ── scenario 2: reroute within 10 s of prior reroute → penalty suppressed ────

test('lane penalty is suppressed when a reroute happens within 10 s of a prior reroute', () => {
  const laneWarnedStep = { current: -1 };
  const lastRerouteTime = { current: 0 };

  // First reroute at t=5000 ms — no lane warning active, no penalty, but sets timestamp
  applyReroutePenalty(laneWarnedStep, lastRerouteTime, 5_000);
  assert.strictEqual(lastRerouteTime.current, 5_000, 'first reroute must record timestamp');

  // Lane warning fires between the two reroutes
  fireLaneGuidance(laneWarnedStep, 3);

  // Second reroute at t=12000 ms — only 7 s later, within the 10-second window
  const pts = applyReroutePenalty(laneWarnedStep, lastRerouteTime, 12_000);
  assert.strictEqual(pts, 0, 'lane penalty must be suppressed when second reroute is within 10 s of the first');
});

test('lane penalty fires once window > 10 s has elapsed after a prior reroute', () => {
  const laneWarnedStep = { current: -1 };
  const lastRerouteTime = { current: 0 };

  // First reroute at t=5000, no active lane warn
  applyReroutePenalty(laneWarnedStep, lastRerouteTime, 5_000);

  // Lane warning fires
  fireLaneGuidance(laneWarnedStep, 3);

  // Second reroute at t=16000 — 11 s later, outside the suppression window
  const pts = applyReroutePenalty(laneWarnedStep, lastRerouteTime, 16_000);
  assert.strictEqual(pts, 8, 'lane penalty must fire once the 10-s suppression window has elapsed');
});

test('suppression window boundary: exactly 10 s is still suppressed (not strictly greater)', () => {
  const laneWarnedStep = { current: -1 };
  const lastRerouteTime = { current: 0 };

  applyReroutePenalty(laneWarnedStep, lastRerouteTime, 5_000);
  fireLaneGuidance(laneWarnedStep, 3);

  // Exactly at the boundary (5000 + 10000 = 15000): NOT > 10_000, so suppressed
  const pts = applyReroutePenalty(laneWarnedStep, lastRerouteTime, 15_000);
  assert.strictEqual(pts, 0, 'lane penalty must be suppressed at exactly 10 s (boundary is exclusive)');
});

// ── scenario 3: no off-route → no penalty ────────────────────────────────────

test('no lane penalty fires when the driver stays on route (no reroute event)', () => {
  const laneWarnedStep = { current: -1 };

  // Lane guidance fires for the approaching maneuver
  fireLaneGuidance(laneWarnedStep, 2);
  assert.strictEqual(laneWarnedStep.current, 2, 'pre-condition: lane warn is active');

  // Driver follows the lane correctly — no reroute fires, applyReroutePenalty is never called.
  // laneWarnedStep stays set but no rage points are ever added.
  assert.strictEqual(laneWarnedStep.current, 2, 'laneWarnedStep stays set because no reroute happened');
});

test('no lane penalty fires when lane guidance never activated', () => {
  const laneWarnedStep = { current: -1 };
  const lastRerouteTime = { current: 0 };

  // Reroute happens but driver was never shown a lane warning
  const pts = applyReroutePenalty(laneWarnedStep, lastRerouteTime, 20_000);
  assert.strictEqual(pts, 0, 'no penalty when laneWarnedStep is -1 — driver was not shown a lane warning');
});

// ── scenario 4: stale warning — driver passes the warned step cleanly ─────────

test('no penalty fires for an unrelated reroute after the warned step was passed cleanly', () => {
  const laneWarnedStep = { current: -1 };
  const lastRerouteTime = { current: 0 };

  // Step 2 has lane guidance — warning becomes active
  fireLaneGuidance(laneWarnedStep, 2);
  assert.strictEqual(laneWarnedStep.current, 2, 'pre-condition: step 2 lane warning is active');

  // Driver navigates step 2 correctly — step-advance clears the warning
  advanceStep(laneWarnedStep, 2);
  assert.strictEqual(laneWarnedStep.current, -1, 'warning must be cleared when driver passes the warned step');

  // Later, the driver misses a completely different turn (step 5) and triggers a reroute
  // — well outside the 10 s window
  const pts = applyReroutePenalty(laneWarnedStep, lastRerouteTime, 60_000);
  assert.strictEqual(pts, 0, 'no penalty must fire for an unrelated reroute after the warned step was passed');
});

test('step-advance only clears the warning for the matching step index', () => {
  const laneWarnedStep = { current: -1 };

  fireLaneGuidance(laneWarnedStep, 3);

  // Driver passes step 1 (a different step) — should not clear the warning for step 3
  advanceStep(laneWarnedStep, 1);
  assert.strictEqual(laneWarnedStep.current, 3, 'advancing a different step must not clear the warning for step 3');

  // Driver then passes step 3 — warning clears
  advanceStep(laneWarnedStep, 3);
  assert.strictEqual(laneWarnedStep.current, -1, 'warning must clear when the matching step is passed');
});

test('second lane warning for a different step replaces the first', () => {
  const laneWarnedStep = { current: -1 };
  const lastRerouteTime = { current: 0 };

  // Step 1 gets a lane warning then driver passes it cleanly
  fireLaneGuidance(laneWarnedStep, 1);
  advanceStep(laneWarnedStep, 1);
  assert.strictEqual(laneWarnedStep.current, -1, 'step 1 warning cleared');

  // Step 4 gets a lane warning
  fireLaneGuidance(laneWarnedStep, 4);
  assert.strictEqual(laneWarnedStep.current, 4, 'step 4 warning is active');

  // Driver goes off-route — penalty fires for ignoring step 4's warning
  const pts = applyReroutePenalty(laneWarnedStep, lastRerouteTime, 30_000);
  assert.strictEqual(pts, 8, '+8 must fire for the active step 4 warning');
});

// ── rapid double-tick guard (#219) ───────────────────────────────────────────
// rerouteLockRef is set synchronously at the top of the reroute block before
// any penalty logic or await. A second GPS tick < 1 ms later would see the
// lock as true and skip the block entirely. In the pure-logic mirror,
// laneWarnedStepRef is cleared to -1 at the end of applyReroutePenalty (before
// any async work) so the second call always finds it as -1.

test('two rapid off-route GPS ticks while a lane warning is active apply the penalty at most once', () => {
  const laneWarnedStep = { current: -1 };
  const lastRerouteTime = { current: 0 };

  // Lane warning is active for step 2
  fireLaneGuidance(laneWarnedStep, 2);
  assert.strictEqual(laneWarnedStep.current, 2, 'pre-condition: lane warning is active');

  // First GPS tick — reroute block entered, penalty fires, refs cleared synchronously
  const now = 30_000;
  const pts1 = applyReroutePenalty(laneWarnedStep, lastRerouteTime, now);
  assert.strictEqual(pts1, 8, 'first tick must fire +8 rage points');
  assert.strictEqual(laneWarnedStep.current, -1, 'laneWarnedStep must be -1 after first tick — guard for second tick');

  // Second GPS tick < 1 ms later — in production rerouteLockRef is already true;
  // in the pure-logic mirror laneWarnedStep is already -1, so penalty cannot stack.
  const pts2 = applyReroutePenalty(laneWarnedStep, lastRerouteTime, now + 1);
  assert.strictEqual(pts2, 0, 'second rapid tick must not fire the penalty — laneWarnedStep was already cleared');

  // Total across both ticks: exactly 8 points, no stacking
  assert.strictEqual(pts1 + pts2, 8, 'combined penalty across two rapid ticks must be exactly 8 — no double-fire');
});

test('three rapid off-route GPS ticks while a lane warning is active never exceed one penalty', () => {
  const laneWarnedStep = { current: -1 };
  const lastRerouteTime = { current: 0 };

  fireLaneGuidance(laneWarnedStep, 1);

  const now = 20_000;
  const pts = [
    applyReroutePenalty(laneWarnedStep, lastRerouteTime, now),
    applyReroutePenalty(laneWarnedStep, lastRerouteTime, now + 1),
    applyReroutePenalty(laneWarnedStep, lastRerouteTime, now + 2),
  ];

  assert.strictEqual(pts[0], 8, 'first tick fires +8');
  assert.strictEqual(pts[1], 0, 'second tick fires 0 — laneWarnedStep cleared');
  assert.strictEqual(pts[2], 0, 'third tick fires 0 — laneWarnedStep still cleared');
  assert.strictEqual(pts.reduce((a, b) => a + b, 0), 8, 'total across three rapid ticks must be exactly 8');
});

// ── stopDrive reset ───────────────────────────────────────────────────────────

test('stopDrive clears laneWarnedStep so the next trip starts clean', () => {
  const laneWarnedStep = { current: -1 };
  const lastRerouteTime = { current: 0 };

  fireLaneGuidance(laneWarnedStep, 2);
  lastRerouteTime.current = 15_000;

  applyStopDriveReset(laneWarnedStep, lastRerouteTime);

  assert.strictEqual(laneWarnedStep.current, -1, 'laneWarnedStep must be -1 after stopDrive');
  assert.strictEqual(lastRerouteTime.current, 0, 'lastRerouteTime must be 0 after stopDrive');
});

test('trip 2 can fire the lane penalty again after stopDrive reset', () => {
  const laneWarnedStep = { current: -1 };
  const lastRerouteTime = { current: 0 };

  // Trip 1: penalty fires
  fireLaneGuidance(laneWarnedStep, 1);
  const pts1 = applyReroutePenalty(laneWarnedStep, lastRerouteTime, 20_000);
  assert.strictEqual(pts1, 8, 'trip 1 must fire the penalty');

  // stopDrive
  applyStopDriveReset(laneWarnedStep, lastRerouteTime);

  // Trip 2: new lane guidance + new reroute well outside the window
  fireLaneGuidance(laneWarnedStep, 1);
  const pts2 = applyReroutePenalty(laneWarnedStep, lastRerouteTime, 20_000);
  assert.strictEqual(pts2, 8, 'trip 2 must fire the penalty again after stopDrive reset');
});

// ── multi-trip sequence ───────────────────────────────────────────────────────
// Exercises the full stopDrive-then-restart path end-to-end to confirm no state
// bleeds from trip 1 into trip 2.

test('multi-trip: trip 1 lane guidance + reroute penalty then stopDrive leaves state fully clean', () => {
  const laneWarnedStep = { current: -1 };
  const lastRerouteTime = { current: 0 };

  // ── Trip 1 ──
  // Lane guidance fires for step 2 mid-trip
  fireLaneGuidance(laneWarnedStep, 2);
  assert.strictEqual(laneWarnedStep.current, 2, 'trip 1: lane warning is active for step 2');

  // Driver ignores the lane warning and goes off-route — penalty fires
  const pts1 = applyReroutePenalty(laneWarnedStep, lastRerouteTime, 30_000);
  assert.strictEqual(pts1, 8, 'trip 1: +8 rage penalty must fire for the ignored lane warning');
  assert.strictEqual(laneWarnedStep.current, -1, 'trip 1: laneWarnedStep cleared by reroute');
  assert.strictEqual(lastRerouteTime.current, 30_000, 'trip 1: lastRerouteTime set to reroute timestamp');

  // Driver arrives — stopDrive is called
  applyStopDriveReset(laneWarnedStep, lastRerouteTime);

  // ── Verify state after stopDrive ──
  assert.strictEqual(laneWarnedStep.current, -1, 'after stopDrive: laneWarnedStep must be -1 (no active lane warning)');
  assert.strictEqual(lastRerouteTime.current, 0, 'after stopDrive: lastRerouteTime must be 0 (suppression window cleared)');
});

test('multi-trip: trip 2 starts with no active lane warning and no suppression window', () => {
  const laneWarnedStep = { current: -1 };
  const lastRerouteTime = { current: 0 };

  // Simulate trip 1 leaving dirty state (as if stopDrive were never called)
  fireLaneGuidance(laneWarnedStep, 3);
  applyReroutePenalty(laneWarnedStep, lastRerouteTime, 50_000);
  // laneWarnedStep is -1, lastRerouteTime is 50_000 — this is the "dirty" pre-stopDrive state

  // stopDrive zeros both refs
  applyStopDriveReset(laneWarnedStep, lastRerouteTime);

  // Trip 2 begins — verify preconditions before any lane guidance fires
  assert.strictEqual(
    laneWarnedStep.current,
    -1,
    'trip 2 start: laneWarnedStep must be -1 — no phantom lane warning from trip 1',
  );
  assert.strictEqual(
    lastRerouteTime.current,
    0,
    'trip 2 start: lastRerouteTime must be 0 — suppression window must not carry over from trip 1',
  );
});

test('multi-trip: reroute on trip 2 with no lane warning scores 0 rage points', () => {
  const laneWarnedStep = { current: -1 };
  const lastRerouteTime = { current: 0 };

  // Trip 1: lane warning + reroute penalty, then stop
  fireLaneGuidance(laneWarnedStep, 1);
  applyReroutePenalty(laneWarnedStep, lastRerouteTime, 20_000);
  applyStopDriveReset(laneWarnedStep, lastRerouteTime);

  // Trip 2: driver goes off-route at a step that had NO lane guidance
  // (laneWarnedStep is still -1 from stopDrive reset)
  const pts2 = applyReroutePenalty(laneWarnedStep, lastRerouteTime, 20_000);
  assert.strictEqual(
    pts2,
    0,
    'trip 2: reroute without an active lane warning must score 0 — no bleed from trip 1',
  );
});
