/**
 * Tests confirming rageThresholdsFiredRef resets between trips so rage
 * milestone shouts (25 / 50 / 75 / 100 points) can fire again on the next
 * drive without being silently suppressed by stale trip-1 data.
 *
 * Two layers tested:
 *   1. Pure-logic mirror — documents the contract of the fire/suppress/reset
 *      cycle using local Set helpers; catches behaviour regressions if the
 *      logic is ever extracted to a shared helper.
 *   2. Source-level wiring — reads map.tsx directly and asserts the production
 *      lines are present:
 *        • rageThresholdsFiredRef = useRef<Set<number>>(new Set<number>()) — declaration
 *        • rageThresholdsFiredRef.current.has(...)  — suppresses repeat threshold events
 *        • rageThresholdsFiredRef.current.add(...)  — records a threshold firing
 *        • rageThresholdsFiredRef.current.clear()   — reset in stopDrive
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

// ── source-level wiring assertions ────────────────────────────────────────────
// These read the real map.tsx and fail immediately if the production lines are
// removed, renamed, or mistyped — providing a regression guardrail even though
// the React component cannot be rendered in this Node test environment.

const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

test('map.tsx declares rageThresholdsFiredRef as a Set<number> ref', () => {
  assert.ok(
    mapSrc.includes('rageThresholdsFiredRef = useRef<Set<number>>(new Set<number>())'),
    'Expected: rageThresholdsFiredRef = useRef<Set<number>>(new Set<number>()) in map.tsx',
  );
});

test('map.tsx guards threshold firing with rageThresholdsFiredRef.current.has()', () => {
  assert.ok(
    mapSrc.includes('rageThresholdsFiredRef.current.has('),
    'Expected: rageThresholdsFiredRef.current.has(...) guard in map.tsx — dedup prevents repeated milestone shouts',
  );
});

test('map.tsx records a threshold firing with rageThresholdsFiredRef.current.add()', () => {
  assert.ok(
    mapSrc.includes('rageThresholdsFiredRef.current.add('),
    'Expected: rageThresholdsFiredRef.current.add(...) in map.tsx — records that a milestone shout fired this trip',
  );
});

test('stopDrive clears rageThresholdsFiredRef with .clear()', () => {
  assert.ok(
    mapSrc.includes('rageThresholdsFiredRef.current.clear()'),
    'Expected: rageThresholdsFiredRef.current.clear() inside stopDrive — removing this breaks trip-to-trip reset',
  );
});

test('rageThresholdsFiredRef.current.clear() appears in the stopDrive body (not somewhere else)', () => {
  const stopDriveIdx = mapSrc.indexOf('const stopDrive = useCallback(');
  assert.ok(stopDriveIdx !== -1, 'stopDrive must be defined in map.tsx');

  const clearIdx = mapSrc.indexOf('rageThresholdsFiredRef.current.clear()', stopDriveIdx);
  assert.ok(
    clearIdx !== -1,
    'rageThresholdsFiredRef.current.clear() must appear after stopDrive starts — it belongs inside stopDrive',
  );

  // The clear() must come before the closing deps array of stopDrive's useCallback
  const nextHookIdx = mapSrc.indexOf('\n  }, [', stopDriveIdx + 1);
  assert.ok(
    clearIdx < nextHookIdx,
    'rageThresholdsFiredRef.current.clear() must be inside the stopDrive useCallback body',
  );
});

// ── pure-logic mirror ─────────────────────────────────────────────────────────
// Documents the contract: fire once per threshold per trip, clear between trips.
// Would also catch a regression if the logic is ever extracted to a helper.

const THRESHOLDS = [25, 50, 75, 100] as const;

/**
 * Mirror of:
 *   if (rageScore >= t && !rageThresholdsFiredRef.current.has(t)) { ... }
 */
function wouldFireThreshold(fired: Set<number>, threshold: number, score: number): boolean {
  return score >= threshold && !fired.has(threshold);
}

/**
 * Mirror of: rageThresholdsFiredRef.current.add(t)
 */
function markThresholdFired(fired: Set<number>, threshold: number): void {
  fired.add(threshold);
}

/**
 * Mirror of stopDrive's: rageThresholdsFiredRef.current.clear()
 */
function applyStopDriveReset(fired: Set<number>): void {
  fired.clear();
}

// ── guard logic ───────────────────────────────────────────────────────────────

test('threshold fires when score first crosses it (set empty)', () => {
  const fired = new Set<number>();
  assert.ok(
    wouldFireThreshold(fired, 25, 25),
    'threshold 25 should fire when score reaches 25 and set is empty',
  );
});

test('threshold is suppressed after already firing this trip', () => {
  const fired = new Set<number>();
  markThresholdFired(fired, 25);
  assert.ok(
    !wouldFireThreshold(fired, 25, 50),
    'threshold 25 must NOT fire again when already in the fired set',
  );
});

test('threshold does not fire when score is below it', () => {
  const fired = new Set<number>();
  assert.ok(
    !wouldFireThreshold(fired, 50, 30),
    'threshold 50 must not fire when score is only 30',
  );
});

test('all four thresholds fire exactly once during a trip where score reaches 100', () => {
  const fired = new Set<number>();
  let count = 0;
  for (const t of THRESHOLDS) {
    if (wouldFireThreshold(fired, t, 100)) {
      markThresholdFired(fired, t);
      count++;
    }
  }
  assert.strictEqual(count, 4, 'all four thresholds must fire once when score reaches 100');
  assert.strictEqual(fired.size, 4, 'fired set must contain all four thresholds');
});

test('fired set is non-empty after trip 1 crosses milestones', () => {
  const fired = new Set<number>();
  markThresholdFired(fired, 25);
  markThresholdFired(fired, 50);
  assert.ok(fired.size > 0, 'fired set must be non-empty after milestones fire');
});

// ── stopDrive reset ───────────────────────────────────────────────────────────

test('applyStopDriveReset empties the threshold fired set', () => {
  const fired = new Set<number>();
  for (const t of THRESHOLDS) markThresholdFired(fired, t);
  assert.strictEqual(fired.size, 4, 'pre-condition: all four thresholds must be in set');

  applyStopDriveReset(fired);

  assert.strictEqual(fired.size, 0, 'fired set must be empty after stopDrive reset');
});

test('applyStopDriveReset on already-empty set does not throw', () => {
  const fired = new Set<number>();
  assert.doesNotThrow(() => applyStopDriveReset(fired));
  assert.strictEqual(fired.size, 0);
});

// ── trip 2: all four thresholds fire again after reset ────────────────────────

test('all four thresholds fire again on trip 2 after stopDrive reset', () => {
  const fired = new Set<number>();

  // Trip 1: score ramps to 100, all thresholds fire
  for (const t of THRESHOLDS) {
    if (wouldFireThreshold(fired, t, 100)) markThresholdFired(fired, t);
  }
  assert.strictEqual(fired.size, 4, 'pre-condition: all thresholds fired on trip 1');

  // stopDrive
  applyStopDriveReset(fired);
  assert.strictEqual(fired.size, 0, 'set must be empty after stopDrive');

  // Trip 2: same milestones available again
  let count = 0;
  for (const t of THRESHOLDS) {
    if (wouldFireThreshold(fired, t, 100)) {
      markThresholdFired(fired, t);
      count++;
    }
  }
  assert.strictEqual(count, 4, 'all four thresholds must fire again on trip 2 after reset');
});

test('threshold 25 fires again on trip 2 after stopDrive reset', () => {
  const fired = new Set<number>();

  // Trip 1
  markThresholdFired(fired, 25);
  assert.ok(!wouldFireThreshold(fired, 25, 50), 'pre-condition: threshold 25 suppressed mid-trip 1');

  // stopDrive
  applyStopDriveReset(fired);

  // Trip 2
  assert.ok(
    wouldFireThreshold(fired, 25, 25),
    'threshold 25 must fire again on trip 2 after reset',
  );
});

test('threshold 100 fires again on trip 2 after stopDrive reset', () => {
  const fired = new Set<number>();

  // Trip 1
  markThresholdFired(fired, 100);
  assert.ok(!wouldFireThreshold(fired, 100, 100), 'pre-condition: threshold 100 suppressed mid-trip 1');

  // stopDrive
  applyStopDriveReset(fired);

  // Trip 2
  assert.ok(
    wouldFireThreshold(fired, 100, 100),
    'threshold 100 must fire again on trip 2 after reset',
  );
});

test('trip-1 fired thresholds do not bleed into trip 2 after reset', () => {
  const fired = new Set<number>();

  // Trip 1: fire all thresholds
  for (const t of THRESHOLDS) markThresholdFired(fired, t);
  applyStopDriveReset(fired);

  // Trip 2: none of the thresholds should still be in the set
  for (const t of THRESHOLDS) {
    assert.ok(
      !fired.has(t),
      `threshold ${t} from trip 1 must not be present in the fired set at the start of trip 2`,
    );
  }
});

// ── full two-trip sequence ────────────────────────────────────────────────────

/** Simulate a trip with a given peak score and return how many thresholds fired. */
function simulateTrip(fired: Set<number>, peakScore: number): number {
  let count = 0;
  for (const t of THRESHOLDS) {
    if (wouldFireThreshold(fired, t, peakScore)) {
      markThresholdFired(fired, t);
      count++;
    }
  }
  return count;
}

test('each trip fires each reachable threshold exactly once (score stays at 100)', () => {
  const fired = new Set<number>();

  const trip1Count = simulateTrip(fired, 100);
  assert.strictEqual(trip1Count, 4, 'trip 1 must fire all four thresholds');

  applyStopDriveReset(fired);

  const trip2Count = simulateTrip(fired, 100);
  assert.strictEqual(trip2Count, 4, 'trip 2 must fire all four thresholds again after reset');
});

test('only thresholds within the peak score fire per trip', () => {
  const fired = new Set<number>();

  // Trip 1: peak 40 — only threshold 25 should fire
  const trip1Count = simulateTrip(fired, 40);
  assert.strictEqual(trip1Count, 1, 'trip 1 (peak 40) must fire only threshold 25');
  assert.ok(fired.has(25), 'threshold 25 must be in the fired set');
  assert.ok(!fired.has(50), 'threshold 50 must NOT be in the fired set (score never reached 50)');

  applyStopDriveReset(fired);

  // Trip 2: peak 80 — thresholds 25, 50, 75 should fire
  const trip2Count = simulateTrip(fired, 80);
  assert.strictEqual(trip2Count, 3, 'trip 2 (peak 80) must fire thresholds 25, 50, and 75');
  assert.ok(!fired.has(100), 'threshold 100 must NOT fire when peak score is only 80');
});

test('five consecutive trips each start with a clean threshold slate', () => {
  const fired = new Set<number>();

  for (let trip = 1; trip <= 5; trip++) {
    assert.strictEqual(
      fired.size,
      0,
      `trip ${trip} must start with an empty rageThresholdsFiredRef set`,
    );
    simulateTrip(fired, 100);
    assert.strictEqual(
      fired.size,
      4,
      `trip ${trip} must populate all four thresholds during the drive`,
    );
    applyStopDriveReset(fired);
  }
});

test('re-entering the same score range mid-trip does not double-fire a threshold', () => {
  const fired = new Set<number>();

  // Score oscillates: 30 → 20 → 35 — threshold 25 should fire only once
  let count = 0;
  const scores = [30, 20, 35];
  for (const score of scores) {
    if (wouldFireThreshold(fired, 25, score)) {
      markThresholdFired(fired, 25);
      count++;
    }
  }
  assert.strictEqual(count, 1, 'threshold 25 must fire at most once per trip even if score dips and recovers');
});

// ── mid-trip wiring: thresholds live in the rageScore useEffect ───────────────
// These tests confirm that the .has()/.add() guard and the threshold values
// (25, 50, 75, 100) are inside the useEffect whose deps include rageScore —
// not in trip-start / trip-stop helpers which would silently skip mid-drive.

/**
 * Extract the body of the useEffect whose dependency array is [rageScore, driveMode].
 * Returns the substring from the `useEffect(() => {` that precedes the deps
 * up to (but not including) the closing `}, [rageScore, driveMode])` marker.
 */
function extractRageScoreEffect(src: string): string {
  const depsMarker = '}, [rageScore, driveMode])';
  const depsIdx = src.indexOf(depsMarker);
  if (depsIdx === -1) return '';

  // Walk backwards to find the matching `useEffect(() => {` open
  const openMarker = 'useEffect(() => {';
  const openIdx = src.lastIndexOf(openMarker, depsIdx);
  if (openIdx === -1) return '';

  return src.slice(openIdx, depsIdx + depsMarker.length);
}

/**
 * Extract the body of a named useCallback / arrow-function starting at `const <name>`.
 * Returns the text from the `const <name>` declaration up to its closing `}, [...])`
 * or `}` (whichever comes first at the top indentation level).
 * A lightweight heuristic — sufficient for the targeted assertions below.
 */
function extractFunctionBody(src: string, name: string): string {
  const startMarker = `const ${name}`;
  const startIdx = src.indexOf(startMarker);
  if (startIdx === -1) return '';
  // Find the next top-level `const ` or `useEffect` that isn't part of this function
  // by looking for `\n  const ` at the same indentation after a reasonable gap.
  const nextTopLevel = src.indexOf('\n  const ', startIdx + startMarker.length);
  if (nextTopLevel === -1) return src.slice(startIdx);
  return src.slice(startIdx, nextTopLevel);
}

test('the rageScore useEffect dep array [rageScore, driveMode] exists in map.tsx', () => {
  assert.ok(
    mapSrc.includes('}, [rageScore, driveMode])'),
    'Expected: useEffect with deps [rageScore, driveMode] in map.tsx — this is the mid-trip threshold effect',
  );
});

test('rageScore useEffect declares the exact milestone thresholds as one array literal', () => {
  const effectBody = extractRageScoreEffect(mapSrc);
  assert.ok(effectBody.length > 0, 'Could not locate the rageScore useEffect body in map.tsx');

  assert.match(
    effectBody,
    /\bconst\s+thresholds\s*=\s*\[\s*25\s*,\s*50\s*,\s*75\s*,\s*100\s*\]/,
    'rageScore useEffect must declare [25, 50, 75, 100] together as its threshold array — ' +
      'a changed milestone (such as 75 → 57) must fail this source-level guard',
  );
});

test('the rageScore useEffect checks thresholds in ascending order', () => {
  const effectBody = extractRageScoreEffect(mapSrc);
  assert.ok(effectBody.length > 0, 'Could not locate the rageScore useEffect body in map.tsx');
  assert.ok(
    effectBody.includes('const thresholds = [25, 50, 75, 100];'),
    'Expected the rageScore useEffect to define thresholds as [25, 50, 75, 100] in ascending order — ' +
      'the break fires only the first eligible threshold each render cycle',
  );
});

test('rageThresholdsFiredRef.current.has() guard is inside the rageScore useEffect body', () => {
  const effectBody = extractRageScoreEffect(mapSrc);
  assert.ok(effectBody.length > 0, 'Could not locate the rageScore useEffect body in map.tsx');
  assert.ok(
    effectBody.includes('rageThresholdsFiredRef.current.has('),
    'rageThresholdsFiredRef.current.has() must be inside the [rageScore, driveMode] useEffect — ' +
      'a guard placed elsewhere would skip the check on every GPS tick',
  );
});

test('rageThresholdsFiredRef.current.add() is inside the rageScore useEffect body', () => {
  const effectBody = extractRageScoreEffect(mapSrc);
  assert.ok(effectBody.length > 0, 'Could not locate the rageScore useEffect body in map.tsx');
  assert.ok(
    effectBody.includes('rageThresholdsFiredRef.current.add('),
    'rageThresholdsFiredRef.current.add() must be inside the [rageScore, driveMode] useEffect — ' +
      'recording a fired threshold elsewhere would leave the guard broken',
  );
});

test('rageScore useEffect dispatches the rage_threshold event after recording the milestone', () => {
  const effectBody = extractRageScoreEffect(mapSrc);
  assert.ok(effectBody.length > 0, 'Could not locate the rageScore useEffect body in map.tsx');

  const thresholdRecordedAt = effectBody.indexOf('rageThresholdsFiredRef.current.add(t)');
  const thresholdEventAt = effectBody.indexOf("fireEvent('rage_threshold'");

  assert.ok(
    thresholdEventAt !== -1,
    'rageScore useEffect must call fireEvent(\'rage_threshold\', ctx) so a recorded milestone also produces its rant',
  );
  assert.ok(
    thresholdEventAt > thresholdRecordedAt,
    'fireEvent(\'rage_threshold\', ctx) must run after rageThresholdsFiredRef records the milestone',
  );
});

test('startSimulatedDrive does not contain rageThresholdsFiredRef.current.has() — it only resets', () => {
  const fnBody = extractFunctionBody(mapSrc, 'startSimulatedDrive');
  assert.ok(fnBody.length > 0, 'startSimulatedDrive must be defined in map.tsx');
  assert.ok(
    !fnBody.includes('rageThresholdsFiredRef.current.has('),
    'startSimulatedDrive must NOT contain rageThresholdsFiredRef.current.has() — ' +
      'the threshold guard belongs only in the rageScore useEffect (mid-trip)',
  );
});

test('startSimulatedDrive does not contain rageThresholdsFiredRef.current.add() — it only resets', () => {
  const fnBody = extractFunctionBody(mapSrc, 'startSimulatedDrive');
  assert.ok(fnBody.length > 0, 'startSimulatedDrive must be defined in map.tsx');
  assert.ok(
    !fnBody.includes('rageThresholdsFiredRef.current.add('),
    'startSimulatedDrive must NOT contain rageThresholdsFiredRef.current.add() — ' +
      'recording milestones at trip start would prevent mid-drive shouts from ever firing',
  );
});

test('startGpsDrive does not contain rageThresholdsFiredRef.current.has() — it only resets', () => {
  const fnBody = extractFunctionBody(mapSrc, 'startGpsDrive');
  assert.ok(fnBody.length > 0, 'startGpsDrive must be defined in map.tsx');
  assert.ok(
    !fnBody.includes('rageThresholdsFiredRef.current.has('),
    'startGpsDrive must NOT contain rageThresholdsFiredRef.current.has() — ' +
      'the threshold guard belongs only in the rageScore useEffect (mid-trip)',
  );
});

test('startGpsDrive does not contain rageThresholdsFiredRef.current.add() — it only resets', () => {
  const fnBody = extractFunctionBody(mapSrc, 'startGpsDrive');
  assert.ok(fnBody.length > 0, 'startGpsDrive must be defined in map.tsx');
  assert.ok(
    !fnBody.includes('rageThresholdsFiredRef.current.add('),
    'startGpsDrive must NOT contain rageThresholdsFiredRef.current.add() — ' +
      'recording milestones at trip start would prevent mid-drive shouts from ever firing',
  );
});

// ── trip-start reset: prevent stale milestones on a second drive ───────────────

test('startSimulatedDrive clears rage threshold milestones before beginning a new drive', () => {
  const fnBody = extractFunctionBody(mapSrc, 'startSimulatedDrive');
  assert.ok(fnBody.length > 0, 'startSimulatedDrive must be defined in map.tsx');
  assert.ok(
    fnBody.includes('rageThresholdsFiredRef.current.clear()'),
    'startSimulatedDrive must call rageThresholdsFiredRef.current.clear() so trip-1 milestones cannot suppress simulated trip-2 quips',
  );
});

test('startGpsDrive clears rage threshold milestones before beginning a new drive', () => {
  const fnBody = extractFunctionBody(mapSrc, 'startGpsDrive');
  assert.ok(fnBody.length > 0, 'startGpsDrive must be defined in map.tsx');
  assert.ok(
    fnBody.includes('rageThresholdsFiredRef.current.clear()'),
    'startGpsDrive must call rageThresholdsFiredRef.current.clear() so trip-1 milestones cannot suppress GPS trip-2 quips',
  );
});

// ── one threshold per render cycle: break guard ───────────────────────────────

test('the rageScore useEffect breaks after recording a threshold — prevents two shouts stacking', () => {
  const effectBody = extractRageScoreEffect(mapSrc);
  assert.ok(effectBody.length > 0, 'Could not locate the rageScore useEffect body in map.tsx');

  const addIdx = effectBody.indexOf('rageThresholdsFiredRef.current.add(');
  const breakIdx = effectBody.indexOf('break;', addIdx);

  assert.ok(
    addIdx !== -1,
    'rageScore useEffect must record the fired threshold before ending its loop',
  );
  assert.ok(
    breakIdx > addIdx,
    'Expected a `break` statement after rageThresholdsFiredRef.current.add(...) inside the ' +
      '[rageScore, driveMode] useEffect — ' +
      'removing it allows two milestone shouts to stack in the same render cycle ' +
      '(e.g. score jumps from 20 to 60, crossing both 25 and 50 simultaneously)',
  );
});

/**
 * Mirror of the rageScore useEffect loop with break:
 *   for (const t of [25, 50, 75, 100]) {
 *     if (score >= t && !fired.has(t)) { fired.add(t); break; }
 *   }
 * Returns the threshold that fired (or null if none).
 */
function applyRageScoreEffect(fired: Set<number>, score: number): number | null {
  const thresholds = [25, 50, 75, 100];
  for (const t of thresholds) {
    if (score >= t && !fired.has(t)) {
      fired.add(t);
      return t; // break — only one per cycle
    }
  }
  return null;
}

test('score 26 fires threshold 25 before threshold 50', () => {
  const fired = new Set<number>();

  assert.strictEqual(
    applyRageScoreEffect(fired, 26),
    25,
    'score 26 must fire the first eligible threshold (25), never skip ahead to 50',
  );
  assert.ok(fired.has(25), 'threshold 25 must be recorded after the shout');
  assert.ok(!fired.has(50), 'threshold 50 must remain unfired when the score is 26');
});

test('applyRageScoreEffect fires at each exact milestone boundary', () => {
  for (const threshold of [25, 50, 75, 100]) {
    const fired = new Set<number>([...THRESHOLDS].filter((value) => value < threshold));

    assert.strictEqual(
      applyRageScoreEffect(fired, threshold),
      threshold,
      `score ${threshold} must fire its matching milestone`,
    );
  }
});

test('applyRageScoreEffect does not fire a milestone one point below its boundary', () => {
  for (const threshold of [25, 50, 75, 100]) {
    const fired = new Set<number>([...THRESHOLDS].filter((value) => value < threshold));

    assert.strictEqual(
      applyRageScoreEffect(fired, threshold - 1),
      null,
      `score ${threshold - 1} must not fire milestone ${threshold}`,
    );
  }
});

/**
 * Mirrors either production trip-start function's threshold-specific work:
 * `rageThresholdsFiredRef.current.clear()`.
 */
function startDrive(fired: Set<number>): void {
  fired.clear();
}

test('a second drive fires the 25-point quip after the first drive reaches 100', () => {
  const fired = new Set<number>();

  // First drive: each render cycle emits one pending milestone until all four
  // have fired at rage 100.
  startDrive(fired);
  assert.deepEqual(
    [applyRageScoreEffect(fired, 100), applyRageScoreEffect(fired, 100),
      applyRageScoreEffect(fired, 100), applyRageScoreEffect(fired, 100)],
    [25, 50, 75, 100],
    'pre-condition: the first drive must record every milestone through rage 100',
  );

  // Second drive: its start reset must discard the first drive's fired set.
  startDrive(fired);
  assert.strictEqual(
    applyRageScoreEffect(fired, 25),
    25,
    'the second drive must emit its 25-point quip instead of suppressing it as stale',
  );
});

test('score jump 0→60: only threshold 25 fires, threshold 50 stays unrecorded', () => {
  const fired = new Set<number>();

  const fired1 = applyRageScoreEffect(fired, 60);

  assert.strictEqual(fired1, 25, 'only threshold 25 should fire when score jumps to 60 in one tick');
  assert.ok(fired.has(25), 'threshold 25 must be recorded in the fired set');
  assert.ok(!fired.has(50), 'threshold 50 must NOT be recorded — the break stops at the first match');
});

test('score jump 0→100: a single effect call fires exactly one threshold', () => {
  const fired = new Set<number>();
  const shoutCountBefore = fired.size;

  const firedThreshold = applyRageScoreEffect(fired, 100);

  assert.strictEqual(firedThreshold, 25, 'the lowest unmet threshold should fire first');
  assert.strictEqual(
    fired.size - shoutCountBefore,
    1,
    'a 0→100 score jump must fire exactly one threshold shout in one render cycle',
  );
  assert.deepEqual([...fired], [25], 'higher thresholds must wait for later render cycles');
});

test('score jump 0→60: a second render cycle fires threshold 50, not 25 again', () => {
  const fired = new Set<number>();

  // Tick 1 — crosses 25 and 50 simultaneously, but break fires only 25
  applyRageScoreEffect(fired, 60);

  // Tick 2 — same score, now 25 is suppressed; 50 is next
  const fired2 = applyRageScoreEffect(fired, 60);

  assert.strictEqual(fired2, 50, 'second render cycle at score 60 must fire threshold 50');
  assert.ok(fired.has(25), 'threshold 25 remains recorded');
  assert.ok(fired.has(50), 'threshold 50 is now recorded after the second cycle');
  assert.ok(!fired.has(75), 'threshold 75 must still be unrecorded');
});

// ── driveMode guard: phantom-rant prevention (#668) ───────────────────────────
// Task 668: confirm the rageScore useEffect has an early return when
// driveMode === 'none', preventing a phantom milestone shout at score reset.

test('the rageScore useEffect early-returns when driveMode === "none" (source-level)', () => {
  const effectBody = extractRageScoreEffect(mapSrc);
  assert.ok(effectBody.length > 0, 'Could not locate the rageScore useEffect body in map.tsx');
  assert.ok(
    effectBody.includes("driveMode === 'none'") || effectBody.includes('driveMode === "none"'),
    'rageScore useEffect must contain a driveMode === "none" early-return guard — ' +
      'without it a score reset between trips can fire a phantom milestone shout',
  );
});

test('the driveMode guard appears before the threshold loop in the rageScore useEffect (source-level)', () => {
  const effectBody = extractRageScoreEffect(mapSrc);
  assert.ok(effectBody.length > 0, 'Could not locate the rageScore useEffect body in map.tsx');

  const guardIdx = effectBody.search(/driveMode === ['"]none['"]/);
  const hasIdx   = effectBody.indexOf('rageThresholdsFiredRef.current.has(');

  assert.ok(guardIdx !== -1, 'driveMode === "none" guard must be present in the rageScore useEffect');
  assert.ok(hasIdx   !== -1, 'rageThresholdsFiredRef.current.has() must be present in the rageScore useEffect');
  assert.ok(
    guardIdx < hasIdx,
    'driveMode === "none" guard must come BEFORE the threshold .has() check — ' +
      'reversing the order would allow a phantom shout before the guard runs',
  );
});

// ── pure-logic mirror: driveMode guard ────────────────────────────────────────

type DriveModeMirror = 'none' | 'simulated' | 'gps';

/**
 * Mirror of the full rageScore useEffect body including the driveMode guard:
 *   if (driveMode === 'none') return;
 *   for (const t of [25, 50, 75, 100]) {
 *     if (rageScore >= t && !fired.has(t)) { fired.add(t); break; }
 *   }
 * Returns the threshold that fired, or null if the guard blocked or no threshold crossed.
 * Separate from applyRageScoreEffect (which omits the mode guard) so both contracts
 * are independently verifiable without conflicting function signatures.
 */
function applyRageScoreEffectGuarded(
  fired: Set<number>,
  score: number,
  mode: DriveModeMirror,
): number | null {
  if (mode === 'none') return null;
  const thresholds = [25, 50, 75, 100];
  for (const t of thresholds) {
    if (score >= t && !fired.has(t)) {
      fired.add(t);
      return t; // break — only one per cycle
    }
  }
  return null;
}

test('driveMode="none" with score=30 does not fire threshold 25 (pure-logic)', () => {
  const fired = new Set<number>();
  const result = applyRageScoreEffectGuarded(fired, 30, 'none');
  assert.strictEqual(result, null, 'driveMode="none" must prevent any threshold from firing');
  assert.strictEqual(fired.size, 0, 'fired set must remain empty when driveMode is "none"');
});

test('driveMode="none" with score=100 fires no thresholds at all (pure-logic)', () => {
  const fired = new Set<number>();
  const result = applyRageScoreEffectGuarded(fired, 100, 'none');
  assert.strictEqual(result, null, 'even a score of 100 must not fire any threshold when driveMode is "none"');
  assert.strictEqual(fired.size, 0, 'fired set must remain empty');
});

test('driveMode="simulated" with score=30 fires threshold 25 (guard only blocks "none")', () => {
  const fired = new Set<number>();
  const result = applyRageScoreEffectGuarded(fired, 30, 'simulated');
  assert.strictEqual(result, 25, 'threshold 25 must fire when driveMode is "simulated" and score >= 25');
  assert.ok(fired.has(25), 'threshold 25 must be recorded in the fired set');
});

test('driveMode="gps" with score=30 fires threshold 25 (guard only blocks "none")', () => {
  const fired = new Set<number>();
  const result = applyRageScoreEffectGuarded(fired, 30, 'gps');
  assert.strictEqual(result, 25, 'threshold 25 must fire when driveMode is "gps" and score >= 25');
  assert.ok(fired.has(25), 'threshold 25 must be recorded in the fired set');
});

test('score reset to 0 with driveMode="none" never fires a phantom threshold (pure-logic)', () => {
  const fired = new Set<number>();

  // Simulate trip 1: score reaches 25 during drive, threshold fires
  applyRageScoreEffectGuarded(fired, 25, 'simulated');
  assert.ok(fired.has(25), 'pre-condition: threshold 25 fired during trip 1');

  // stopDrive resets the score to 0 and driveMode to "none"
  fired.clear();
  const phantomResult = applyRageScoreEffectGuarded(fired, 0, 'none');

  assert.strictEqual(phantomResult, null, 'resetting score to 0 with driveMode="none" must not fire any threshold');
  assert.strictEqual(fired.size, 0, 'fired set must remain empty after the phantom-rant scenario');
});
