/**
 * Tests confirming wrongTurnsRef and speedingEventsRef zero out between trips
 * so that trip 2's report card never inherits trip 1's mistakes.
 *
 * Two layers tested:
 *   1. Source-level wiring — reads map.tsx directly and asserts the production
 *      lines that accumulate and reset both counters are present:
 *        • wrongTurnsRef.current += 1        — accumulates during trip
 *        • speedingEventsRef.current += 1     — accumulates during trip
 *        • wrongTurnsRef.current = 0          — zeroed in stopDrive
 *        • speedingEventsRef.current = 0      — zeroed in stopDrive
 *      Both zero-out lines are also confirmed to live inside the stopDrive body.
 *
 *   2. Pure-logic mirror — documents the accumulate/reset contract using plain
 *      number variables; catches regressions if logic is ever extracted to a
 *      shared helper.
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

test('map.tsx declares wrongTurnsRef as a number ref initialised to 0', () => {
  assert.ok(
    mapSrc.includes('wrongTurnsRef = useRef<number>(0)'),
    'Expected: wrongTurnsRef = useRef<number>(0) in map.tsx',
  );
});

test('map.tsx declares speedingEventsRef as a number ref initialised to 0', () => {
  assert.ok(
    mapSrc.includes('speedingEventsRef = useRef<number>(0)'),
    'Expected: speedingEventsRef = useRef<number>(0) in map.tsx',
  );
});

test('map.tsx increments wrongTurnsRef during a trip', () => {
  assert.ok(
    mapSrc.includes('wrongTurnsRef.current += 1'),
    'Expected: wrongTurnsRef.current += 1 in map.tsx — counter must accumulate during trip',
  );
});

test('map.tsx increments speedingEventsRef during a trip', () => {
  assert.ok(
    mapSrc.includes('speedingEventsRef.current += 1'),
    'Expected: speedingEventsRef.current += 1 in map.tsx — counter must accumulate during trip',
  );
});

test('map.tsx zeroes wrongTurnsRef.current in stopDrive', () => {
  assert.ok(
    mapSrc.includes('wrongTurnsRef.current = 0'),
    'Expected: wrongTurnsRef.current = 0 inside stopDrive — removing this causes trip scores to bleed',
  );
});

test('map.tsx zeroes speedingEventsRef.current in stopDrive', () => {
  assert.ok(
    mapSrc.includes('speedingEventsRef.current = 0'),
    'Expected: speedingEventsRef.current = 0 inside stopDrive — removing this causes trip scores to bleed',
  );
});

test('wrongTurnsRef.current = 0 appears inside the stopDrive body', () => {
  const stopDriveIdx = mapSrc.indexOf('const stopDrive = useCallback(');
  assert.ok(stopDriveIdx !== -1, 'stopDrive must be defined in map.tsx');

  const resetIdx = mapSrc.indexOf('wrongTurnsRef.current = 0', stopDriveIdx);
  assert.ok(
    resetIdx !== -1,
    'wrongTurnsRef.current = 0 must appear after stopDrive starts',
  );

  // Must come before the closing deps array of the useCallback
  const closingBracketIdx = mapSrc.indexOf('\n  }, [', stopDriveIdx + 1);
  assert.ok(
    resetIdx < closingBracketIdx,
    'wrongTurnsRef.current = 0 must be inside the stopDrive useCallback body, not after it',
  );
});

test('speedingEventsRef.current = 0 appears inside the stopDrive body', () => {
  const stopDriveIdx = mapSrc.indexOf('const stopDrive = useCallback(');
  assert.ok(stopDriveIdx !== -1, 'stopDrive must be defined in map.tsx');

  const resetIdx = mapSrc.indexOf('speedingEventsRef.current = 0', stopDriveIdx);
  assert.ok(
    resetIdx !== -1,
    'speedingEventsRef.current = 0 must appear after stopDrive starts',
  );

  const closingBracketIdx = mapSrc.indexOf('\n  }, [', stopDriveIdx + 1);
  assert.ok(
    resetIdx < closingBracketIdx,
    'speedingEventsRef.current = 0 must be inside the stopDrive useCallback body, not after it',
  );
});

// ── pure-logic mirror ─────────────────────────────────────────────────────────
// Mirror the accumulate/reset contract with plain numbers.

/** Mirror of wrongTurnsRef.current += 1 / speedingEventsRef.current += 1 */
function recordWrongTurn(counters: { wrongTurns: number }): void {
  counters.wrongTurns += 1;
}

function recordSpeedingEvent(counters: { speedingEvents: number }): void {
  counters.speedingEvents += 1;
}

/** Mirror of stopDrive's wrongTurnsRef.current = 0 / speedingEventsRef.current = 0 */
function applyStopDriveReset(counters: { wrongTurns: number; speedingEvents: number }): void {
  counters.wrongTurns = 0;
  counters.speedingEvents = 0;
}

// ── initial state ─────────────────────────────────────────────────────────────

test('both counters start at 0 (clean slate before trip 1)', () => {
  const c = { wrongTurns: 0, speedingEvents: 0 };
  assert.strictEqual(c.wrongTurns, 0, 'wrongTurns must start at 0');
  assert.strictEqual(c.speedingEvents, 0, 'speedingEvents must start at 0');
});

// ── accumulation during a trip ────────────────────────────────────────────────

test('wrongTurns accumulates correctly during a trip', () => {
  const c = { wrongTurns: 0, speedingEvents: 0 };
  recordWrongTurn(c);
  recordWrongTurn(c);
  recordWrongTurn(c);
  assert.strictEqual(c.wrongTurns, 3, 'wrongTurns must increment on each wrong turn');
});

test('speedingEvents accumulates correctly during a trip', () => {
  const c = { wrongTurns: 0, speedingEvents: 0 };
  recordSpeedingEvent(c);
  recordSpeedingEvent(c);
  assert.strictEqual(c.speedingEvents, 2, 'speedingEvents must increment on each speeding event');
});

test('both counters accumulate independently during the same trip', () => {
  const c = { wrongTurns: 0, speedingEvents: 0 };
  recordWrongTurn(c);
  recordSpeedingEvent(c);
  recordSpeedingEvent(c);
  recordWrongTurn(c);
  assert.strictEqual(c.wrongTurns, 2);
  assert.strictEqual(c.speedingEvents, 2);
});

// ── stopDrive reset ───────────────────────────────────────────────────────────

test('applyStopDriveReset zeroes wrongTurns', () => {
  const c = { wrongTurns: 5, speedingEvents: 0 };
  applyStopDriveReset(c);
  assert.strictEqual(c.wrongTurns, 0, 'wrongTurns must be 0 after stopDrive');
});

test('applyStopDriveReset zeroes speedingEvents', () => {
  const c = { wrongTurns: 0, speedingEvents: 4 };
  applyStopDriveReset(c);
  assert.strictEqual(c.speedingEvents, 0, 'speedingEvents must be 0 after stopDrive');
});

test('applyStopDriveReset zeroes both counters together', () => {
  const c = { wrongTurns: 7, speedingEvents: 3 };
  applyStopDriveReset(c);
  assert.strictEqual(c.wrongTurns, 0, 'wrongTurns must be 0 after stopDrive');
  assert.strictEqual(c.speedingEvents, 0, 'speedingEvents must be 0 after stopDrive');
});

test('applyStopDriveReset on already-zero counters does not throw', () => {
  const c = { wrongTurns: 0, speedingEvents: 0 };
  assert.doesNotThrow(() => applyStopDriveReset(c));
  assert.strictEqual(c.wrongTurns, 0);
  assert.strictEqual(c.speedingEvents, 0);
});

// ── trip 2 accumulates from a clean baseline ──────────────────────────────────

test('wrongTurns accumulates correctly on trip 2 after reset', () => {
  const c = { wrongTurns: 0, speedingEvents: 0 };

  // Trip 1
  recordWrongTurn(c);
  recordWrongTurn(c);
  assert.strictEqual(c.wrongTurns, 2, 'pre-condition: 2 wrong turns in trip 1');

  applyStopDriveReset(c);
  assert.strictEqual(c.wrongTurns, 0, 'must be 0 after stopDrive');

  // Trip 2 — one wrong turn; should read 1, not 3
  recordWrongTurn(c);
  assert.strictEqual(c.wrongTurns, 1, 'trip 2 wrongTurns must start from 0, not carry over trip 1');
});

test('speedingEvents accumulates correctly on trip 2 after reset', () => {
  const c = { wrongTurns: 0, speedingEvents: 0 };

  // Trip 1
  recordSpeedingEvent(c);
  recordSpeedingEvent(c);
  recordSpeedingEvent(c);
  assert.strictEqual(c.speedingEvents, 3, 'pre-condition: 3 speeding events in trip 1');

  applyStopDriveReset(c);
  assert.strictEqual(c.speedingEvents, 0, 'must be 0 after stopDrive');

  // Trip 2 — one speeding event; should read 1, not 4
  recordSpeedingEvent(c);
  assert.strictEqual(c.speedingEvents, 1, 'trip 2 speedingEvents must start from 0, not carry over trip 1');
});

test('a perfect trip 2 reads 0 wrong turns and 0 speeding events after a bad trip 1', () => {
  const c = { wrongTurns: 0, speedingEvents: 0 };

  // Trip 1 — lots of mistakes
  recordWrongTurn(c);
  recordWrongTurn(c);
  recordSpeedingEvent(c);
  recordSpeedingEvent(c);
  recordSpeedingEvent(c);

  applyStopDriveReset(c);

  // Trip 2 — perfect drive; no events fired
  assert.strictEqual(c.wrongTurns, 0, 'perfect trip 2 must show 0 wrong turns');
  assert.strictEqual(c.speedingEvents, 0, 'perfect trip 2 must show 0 speeding events');
});

// ── full two-trip sequence ────────────────────────────────────────────────────

/** Simulate a trip with the given event sequence and return the final counters. */
function simulateTrip(
  counters: { wrongTurns: number; speedingEvents: number },
  events: Array<'wrong-turn' | 'speeding'>,
): { wrongTurns: number; speedingEvents: number } {
  for (const ev of events) {
    if (ev === 'wrong-turn') recordWrongTurn(counters);
    else recordSpeedingEvent(counters);
  }
  return { wrongTurns: counters.wrongTurns, speedingEvents: counters.speedingEvents };
}

test('trip 2 totals reflect only trip 2 events — not the sum of both trips', () => {
  const c = { wrongTurns: 0, speedingEvents: 0 };

  simulateTrip(c, ['wrong-turn', 'wrong-turn', 'speeding']);
  assert.strictEqual(c.wrongTurns, 2);
  assert.strictEqual(c.speedingEvents, 1);

  applyStopDriveReset(c);

  simulateTrip(c, ['speeding', 'speeding']);
  assert.strictEqual(c.wrongTurns, 0, 'trip 2 must have 0 wrong turns — not 2 from trip 1');
  assert.strictEqual(c.speedingEvents, 2, 'trip 2 must have exactly 2 speeding events');
});

test('five consecutive trips each start with clean counters', () => {
  const c = { wrongTurns: 0, speedingEvents: 0 };

  for (let trip = 1; trip <= 5; trip++) {
    assert.strictEqual(c.wrongTurns, 0, `trip ${trip} wrongTurns must start at 0`);
    assert.strictEqual(c.speedingEvents, 0, `trip ${trip} speedingEvents must start at 0`);

    simulateTrip(c, ['wrong-turn', 'speeding', 'speeding']);

    assert.ok(c.wrongTurns > 0, `trip ${trip} must accumulate wrongTurns`);
    assert.ok(c.speedingEvents > 0, `trip ${trip} must accumulate speedingEvents`);

    applyStopDriveReset(c);
  }
});
