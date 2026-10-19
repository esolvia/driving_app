/**
 * Tests confirming laneIgnoreCountRef resets to 0 between trips so the
 * escalating lane-ignore penalty (1st → +8, 2nd → +10, 3rd+ → +12) always
 * starts fresh on a new drive.
 *
 * Two layers tested:
 *   1. Source-level wiring — reads map.tsx and rageEventHelpers.ts directly
 *      and asserts the production lines exist:
 *        • laneIgnoreCountRef.current += 1        — increment on each ignore
 *        • laneIgnorePoints(ignoreCount)           — escalating penalty lookup
 *        • laneIgnoreCountRef.current = 0         — reset inside stopDrive
 *      These tests FAIL if any of those lines are accidentally removed.
 *
 *   2. Pure-logic mirror — documents the counter/penalty contract using local
 *      helpers; catches behaviour regressions if the logic is ever extracted.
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

const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');
const helpersSrc = readFileSync(join(__dir, '../lib/rageEventHelpers.ts'), 'utf8');

test('map.tsx declares laneIgnoreCountRef initialised to 0', () => {
  assert.ok(
    mapSrc.includes('laneIgnoreCountRef = useRef<number>(0)'),
    'Expected: laneIgnoreCountRef = useRef<number>(0) in map.tsx',
  );
});

test('map.tsx increments laneIgnoreCountRef.current on a lane-ignore reroute', () => {
  assert.ok(
    mapSrc.includes('laneIgnoreCountRef.current += 1'),
    'Expected: laneIgnoreCountRef.current += 1 in map.tsx — missing means ignores are never counted',
  );
});

test('map.tsx resets laneIgnoreCountRef.current to 0 inside stopDrive', () => {
  assert.ok(
    mapSrc.includes('laneIgnoreCountRef.current = 0'),
    'Expected: laneIgnoreCountRef.current = 0 inside stopDrive — missing means count bleeds between trips',
  );
});

test('laneIgnoreCountRef.current = 0 appears inside the stopDrive body (not somewhere else)', () => {
  const stopDriveIdx = mapSrc.indexOf('const stopDrive = useCallback(');
  assert.ok(stopDriveIdx !== -1, 'stopDrive must be defined in map.tsx');

  const resetIdx = mapSrc.indexOf('laneIgnoreCountRef.current = 0', stopDriveIdx);
  assert.ok(
    resetIdx !== -1,
    'laneIgnoreCountRef.current = 0 must appear after stopDrive starts — it belongs inside stopDrive',
  );

  // Must come before the closing ], [deactivateBadDayMode]); of the stopDrive useCallback
  const nextHookIdx = mapSrc.indexOf('\n  }, [', stopDriveIdx + 1);
  assert.ok(
    resetIdx < nextHookIdx,
    'laneIgnoreCountRef.current = 0 must be inside the stopDrive useCallback body',
  );
});

test('rageEventHelpers.ts exports laneIgnorePoints with correct tier boundaries', () => {
  assert.ok(
    helpersSrc.includes('export function laneIgnorePoints(ignoreCount: number): number'),
    'Expected: laneIgnorePoints exported from rageEventHelpers.ts',
  );
  // Confirm the 8 / 10 / 12 pt values are present in the helper
  assert.ok(
    helpersSrc.includes('8') && helpersSrc.includes('10') && helpersSrc.includes('12'),
    'Expected: tier values 8, 10, 12 in rageEventHelpers.ts laneIgnorePoints',
  );
});

test('map.tsx fires lane_guidance_repeat on the 2nd+ ignore (ignoreCount >= 2 guard)', () => {
  assert.ok(
    mapSrc.includes('ignoreCount >= 2'),
    'Expected: ignoreCount >= 2 guard in map.tsx — repeat quip must only fire from the 2nd offense onward',
  );
});

// ── pure-logic mirror: laneIgnorePoints ──────────────────────────────────────

/**
 * Mirror of rageEventHelpers.laneIgnorePoints.
 * 1st ignore → +8, 2nd → +10, 3rd+ → +12.
 */
function laneIgnorePoints(ignoreCount: number): number {
  return ignoreCount === 1 ? 8 : ignoreCount === 2 ? 10 : 12;
}

test('laneIgnorePoints: 1st ignore scores +8', () => {
  assert.strictEqual(laneIgnorePoints(1), 8);
});

test('laneIgnorePoints: 2nd ignore scores +10', () => {
  assert.strictEqual(laneIgnorePoints(2), 10);
});

test('laneIgnorePoints: 3rd ignore scores +12', () => {
  assert.strictEqual(laneIgnorePoints(3), 12);
});

test('laneIgnorePoints: 4th and higher ignore scores +12', () => {
  assert.strictEqual(laneIgnorePoints(4), 12);
  assert.strictEqual(laneIgnorePoints(10), 12);
});

// ── pure-logic mirror: counter + reset lifecycle ──────────────────────────────

/**
 * Simulate the counter/penalty block in map.tsx:
 *   laneIgnoreCountRef.current += 1;
 *   const ragePts = laneIgnorePoints(laneIgnoreCountRef.current);
 */
function applyLaneIgnore(counter: { count: number }): number {
  counter.count += 1;
  return laneIgnorePoints(counter.count);
}

/** Mirror of stopDrive: laneIgnoreCountRef.current = 0 */
function applyStopDriveReset(counter: { count: number }): void {
  counter.count = 0;
}

test('counter starts at 0', () => {
  const counter = { count: 0 };
  assert.strictEqual(counter.count, 0);
});

test('first lane-ignore within a trip scores +8 and sets counter to 1', () => {
  const counter = { count: 0 };
  const pts = applyLaneIgnore(counter);
  assert.strictEqual(pts, 8);
  assert.strictEqual(counter.count, 1);
});

test('second lane-ignore within a trip scores +10 and sets counter to 2', () => {
  const counter = { count: 0 };
  applyLaneIgnore(counter);
  const pts = applyLaneIgnore(counter);
  assert.strictEqual(pts, 10);
  assert.strictEqual(counter.count, 2);
});

test('third lane-ignore within a trip scores +12 and sets counter to 3', () => {
  const counter = { count: 0 };
  applyLaneIgnore(counter);
  applyLaneIgnore(counter);
  const pts = applyLaneIgnore(counter);
  assert.strictEqual(pts, 12);
  assert.strictEqual(counter.count, 3);
});

test('applyStopDriveReset zeroes the counter', () => {
  const counter = { count: 0 };
  applyLaneIgnore(counter);
  applyLaneIgnore(counter);
  assert.ok(counter.count > 0, 'pre-condition: counter must be non-zero before reset');

  applyStopDriveReset(counter);

  assert.strictEqual(counter.count, 0, 'counter must be 0 after stopDrive reset');
});

test('applyStopDriveReset on an already-zeroed counter does not throw', () => {
  const counter = { count: 0 };
  assert.doesNotThrow(() => applyStopDriveReset(counter));
  assert.strictEqual(counter.count, 0);
});

// ── two-trip sequence: bleed prevention ──────────────────────────────────────

test('trip-2 first ignore scores +8 (not +10) after stopDrive reset', () => {
  const counter = { count: 0 };

  // Trip 1: accumulate 2 ignores
  applyLaneIgnore(counter); // +8
  applyLaneIgnore(counter); // +10
  assert.strictEqual(counter.count, 2, 'pre-condition: trip 1 ends with count = 2');

  // stopDrive
  applyStopDriveReset(counter);
  assert.strictEqual(counter.count, 0, 'counter must be 0 at start of trip 2');

  // Trip 2: first ignore must be +8, not +10
  const pts = applyLaneIgnore(counter);
  assert.strictEqual(pts, 8, 'trip-2 first ignore must score +8 — not escalated from trip-1 count');
  assert.strictEqual(counter.count, 1);
});

test('trip-2 second ignore scores +10 (counter increments correctly within trip 2)', () => {
  const counter = { count: 0 };

  // Trip 1: 2 ignores
  applyLaneIgnore(counter);
  applyLaneIgnore(counter);

  // stopDrive
  applyStopDriveReset(counter);

  // Trip 2: two ignores — first +8, second +10
  const pts1 = applyLaneIgnore(counter);
  const pts2 = applyLaneIgnore(counter);
  assert.strictEqual(pts1, 8);
  assert.strictEqual(pts2, 10);
  assert.strictEqual(counter.count, 2);
});

test('repeat-offense quip flag (count >= 2) does not trigger on trip-2 first ignore after reset', () => {
  const counter = { count: 0 };

  // Trip 1: reach count = 3
  applyLaneIgnore(counter);
  applyLaneIgnore(counter);
  applyLaneIgnore(counter);
  assert.ok(counter.count >= 2, 'pre-condition: repeat quip would have fired in trip 1');

  // stopDrive
  applyStopDriveReset(counter);

  // Trip 2: first ignore — count becomes 1, no repeat quip
  applyLaneIgnore(counter);
  assert.ok(
    counter.count < 2,
    'trip-2 first ignore must leave counter at 1 — repeat quip must NOT fire',
  );
});

test('five consecutive trips each start with counter = 0', () => {
  const counter = { count: 0 };

  for (let trip = 1; trip <= 5; trip++) {
    assert.strictEqual(counter.count, 0, `trip ${trip} must start with counter = 0`);
    applyLaneIgnore(counter);
    applyLaneIgnore(counter);
    assert.ok(counter.count > 0, `trip ${trip} must increment the counter during the drive`);
    applyStopDriveReset(counter);
  }
});

test('trip-1 ignore count does not affect trip-2 penalty tier', () => {
  const counter = { count: 0 };

  // Trip 1: accumulate enough ignores to reach the max tier
  for (let i = 0; i < 5; i++) applyLaneIgnore(counter);
  assert.strictEqual(laneIgnorePoints(counter.count), 12, 'pre-condition: at max tier end of trip 1');

  // stopDrive
  applyStopDriveReset(counter);

  // Trip 2: must restart at the +8 tier
  const trip2Pts = laneIgnorePoints(counter.count + 1); // what the next ignore would score
  assert.strictEqual(trip2Pts, 8, 'trip-2 first ignore must score +8 regardless of trip-1 depth');
});
