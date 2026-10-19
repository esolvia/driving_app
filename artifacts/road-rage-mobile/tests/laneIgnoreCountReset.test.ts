/**
 * Tests confirming laneIgnoreCountRef zeroes out between trips so that
 * trip 2 never inherits trip 1's lane-ignore count and produces inflated
 * rage scores for an innocent driver.
 *
 * Two layers tested:
 *   1. Source-level wiring — reads map.tsx directly and asserts the production
 *      lines that accumulate and reset the counter are present:
 *        • laneIgnoreCountRef.current += 1   — accumulates during trip
 *        • laneIgnoreCountRef.current = 0    — zeroed in stopDrive
 *      The zero-out line is also confirmed to live inside the stopDrive body.
 *
 *   2. Pure-logic mirror — documents the accumulate/reset contract using plain
 *      number variables; catches regressions if logic is ever extracted to a
 *      shared helper.
 *
 * Follows the same pattern as wrongTurnsSpeedingReset.test.ts.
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

test('map.tsx declares laneIgnoreCountRef as a number ref initialised to 0', () => {
  assert.ok(
    mapSrc.includes('laneIgnoreCountRef = useRef<number>(0)'),
    'Expected: laneIgnoreCountRef = useRef<number>(0) in map.tsx',
  );
});

test('map.tsx increments laneIgnoreCountRef during a trip', () => {
  assert.ok(
    mapSrc.includes('laneIgnoreCountRef.current += 1'),
    'Expected: laneIgnoreCountRef.current += 1 in map.tsx — counter must accumulate during trip',
  );
});

test('map.tsx zeroes laneIgnoreCountRef.current in stopDrive', () => {
  assert.ok(
    mapSrc.includes('laneIgnoreCountRef.current = 0'),
    'Expected: laneIgnoreCountRef.current = 0 inside stopDrive — removing this causes trip scores to bleed',
  );
});

test('laneIgnoreCountRef.current = 0 appears inside the stopDrive body', () => {
  const stopDriveIdx = mapSrc.indexOf('const stopDrive = useCallback(');
  assert.ok(stopDriveIdx !== -1, 'stopDrive must be defined in map.tsx');

  const resetIdx = mapSrc.indexOf('laneIgnoreCountRef.current = 0', stopDriveIdx);
  assert.ok(
    resetIdx !== -1,
    'laneIgnoreCountRef.current = 0 must appear after stopDrive starts',
  );

  // Must come before the closing deps array of the useCallback
  const closingBracketIdx = mapSrc.indexOf('\n  }, [', stopDriveIdx + 1);
  assert.ok(
    resetIdx < closingBracketIdx,
    'laneIgnoreCountRef.current = 0 must be inside the stopDrive useCallback body, not after it',
  );
});

// ── pure-logic mirror ─────────────────────────────────────────────────────────
// Mirror the accumulate/reset contract with plain numbers.

/** Mirror of laneIgnoreCountRef.current += 1 */
function recordLaneIgnore(counters: { laneIgnoreCount: number }): void {
  counters.laneIgnoreCount += 1;
}

/** Mirror of stopDrive's laneIgnoreCountRef.current = 0 */
function applyStopDriveReset(counters: { laneIgnoreCount: number }): void {
  counters.laneIgnoreCount = 0;
}

// ── initial state ─────────────────────────────────────────────────────────────

test('laneIgnoreCount starts at 0 (clean slate before trip 1)', () => {
  const c = { laneIgnoreCount: 0 };
  assert.strictEqual(c.laneIgnoreCount, 0, 'laneIgnoreCount must start at 0');
});

// ── accumulation during a trip ────────────────────────────────────────────────

test('laneIgnoreCount accumulates correctly during a trip', () => {
  const c = { laneIgnoreCount: 0 };
  recordLaneIgnore(c);
  recordLaneIgnore(c);
  recordLaneIgnore(c);
  assert.strictEqual(c.laneIgnoreCount, 3, 'laneIgnoreCount must increment on each lane ignore');
});

test('single lane ignore increments counter to 1', () => {
  const c = { laneIgnoreCount: 0 };
  recordLaneIgnore(c);
  assert.strictEqual(c.laneIgnoreCount, 1);
});

// ── stopDrive reset ───────────────────────────────────────────────────────────

test('applyStopDriveReset zeroes laneIgnoreCount', () => {
  const c = { laneIgnoreCount: 5 };
  applyStopDriveReset(c);
  assert.strictEqual(c.laneIgnoreCount, 0, 'laneIgnoreCount must be 0 after stopDrive');
});

test('applyStopDriveReset on already-zero counter does not throw', () => {
  const c = { laneIgnoreCount: 0 };
  assert.doesNotThrow(() => applyStopDriveReset(c));
  assert.strictEqual(c.laneIgnoreCount, 0);
});

// ── trip 2 accumulates from a clean baseline ──────────────────────────────────

test('laneIgnoreCount accumulates correctly on trip 2 after reset', () => {
  const c = { laneIgnoreCount: 0 };

  // Trip 1 — driver ignores 4 lane warnings
  recordLaneIgnore(c);
  recordLaneIgnore(c);
  recordLaneIgnore(c);
  recordLaneIgnore(c);
  assert.strictEqual(c.laneIgnoreCount, 4, 'pre-condition: 4 lane ignores in trip 1');

  applyStopDriveReset(c);
  assert.strictEqual(c.laneIgnoreCount, 0, 'must be 0 after stopDrive');

  // Trip 2 — one lane ignore; should read 1, not 5
  recordLaneIgnore(c);
  assert.strictEqual(c.laneIgnoreCount, 1, 'trip 2 laneIgnoreCount must start from 0, not carry over trip 1');
});

test('a perfect trip 2 reads 0 lane ignores after a bad trip 1', () => {
  const c = { laneIgnoreCount: 0 };

  // Trip 1 — driver ignores 3 lane warnings
  recordLaneIgnore(c);
  recordLaneIgnore(c);
  recordLaneIgnore(c);

  applyStopDriveReset(c);

  // Trip 2 — perfect drive; no lane ignores
  assert.strictEqual(c.laneIgnoreCount, 0, 'perfect trip 2 must show 0 lane ignores');
});

// ── full two-trip sequence ────────────────────────────────────────────────────

/** Simulate a trip with N lane ignores and return the final counter value. */
function simulateTrip(
  counters: { laneIgnoreCount: number },
  laneIgnores: number,
): number {
  for (let i = 0; i < laneIgnores; i++) {
    recordLaneIgnore(counters);
  }
  return counters.laneIgnoreCount;
}

test('trip 2 totals reflect only trip 2 lane ignores — not the sum of both trips', () => {
  const c = { laneIgnoreCount: 0 };

  simulateTrip(c, 3);
  assert.strictEqual(c.laneIgnoreCount, 3);

  applyStopDriveReset(c);

  simulateTrip(c, 2);
  assert.strictEqual(c.laneIgnoreCount, 2, 'trip 2 must have exactly 2 lane ignores — not 5 from both trips');
});

test('five consecutive trips each start with a clean laneIgnoreCount', () => {
  const c = { laneIgnoreCount: 0 };

  for (let trip = 1; trip <= 5; trip++) {
    assert.strictEqual(c.laneIgnoreCount, 0, `trip ${trip} laneIgnoreCount must start at 0`);

    simulateTrip(c, trip); // each trip has trip-number ignores

    assert.ok(c.laneIgnoreCount > 0, `trip ${trip} must accumulate laneIgnoreCount`);

    applyStopDriveReset(c);
  }
});
