/**
 * Tests confirming offRouteCountRef zeroes out between trips so that trip 2
 * never inherits trip 1's consecutive off-route tally and fires a spurious
 * reroute on the very first off-route tick.
 *
 * Two layers tested:
 *   1. Source-level wiring — reads map.tsx directly and asserts the production
 *      lines that accumulate and reset the counter are present:
 *        • offRouteCountRef.current = newCount   — accumulates during trip
 *        • offRouteCountRef.current = 0          — zeroed in stopDrive
 *      The zero-out line is also confirmed to live inside the stopDrive body.
 *
 *   2. Pure-logic mirror — documents the accumulate/reset/trip-2 contract using
 *      plain number variables; catches regressions if logic is ever extracted
 *      to a shared helper.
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
import { advanceOffRouteCounter } from '../lib/offRoute';

const __dir = dirname(fileURLToPath(import.meta.url));

// ── source-level wiring assertions ───────────────────────────────────────────

const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

test('map.tsx declares offRouteCountRef as a number ref initialised to 0', () => {
  assert.ok(
    mapSrc.includes('offRouteCountRef = useRef<number>(0)'),
    'Expected: offRouteCountRef = useRef<number>(0) in map.tsx',
  );
});

test('map.tsx updates offRouteCountRef.current during a trip', () => {
  assert.ok(
    mapSrc.includes('offRouteCountRef.current = newCount'),
    'Expected: offRouteCountRef.current = newCount in map.tsx — counter must accumulate during trip',
  );
});

test('map.tsx zeroes offRouteCountRef.current in stopDrive', () => {
  assert.ok(
    mapSrc.includes('offRouteCountRef.current = 0'),
    'Expected: offRouteCountRef.current = 0 inside stopDrive — removing this causes ghost reroutes on trip 2',
  );
});

test('offRouteCountRef.current = 0 appears inside the stopDrive body', () => {
  const stopDriveIdx = mapSrc.indexOf('const stopDrive = useCallback(');
  assert.ok(stopDriveIdx !== -1, 'stopDrive must be defined in map.tsx');

  const resetIdx = mapSrc.indexOf('offRouteCountRef.current = 0', stopDriveIdx);
  assert.ok(
    resetIdx !== -1,
    'offRouteCountRef.current = 0 must appear after stopDrive starts',
  );

  // Must come before the closing deps array of the useCallback
  const closingBracketIdx = mapSrc.indexOf('\n  }, [', stopDriveIdx + 1);
  assert.ok(
    resetIdx < closingBracketIdx,
    'offRouteCountRef.current = 0 must be inside the stopDrive useCallback body, not after it',
  );
});

// ── pure-logic mirror ─────────────────────────────────────────────────────────
// Mirror the accumulate/reset contract with plain numbers.

const OFF_ROUTE_CONSECUTIVE = 3;

/** Mirror of advanceOffRouteCounter — increments when off-route, resets when on-route. */
function advanceOffRoute(
  offNow: boolean,
  counters: { offRouteCount: number },
): { shouldReroute: boolean } {
  if (offNow) {
    counters.offRouteCount += 1;
  } else {
    counters.offRouteCount = 0;
  }
  return { shouldReroute: counters.offRouteCount >= OFF_ROUTE_CONSECUTIVE };
}

/** Mirror of stopDrive's offRouteCountRef.current = 0 */
function applyStopDriveReset(counters: { offRouteCount: number }): void {
  counters.offRouteCount = 0;
}

// ── initial state ─────────────────────────────────────────────────────────────

test('offRouteCount starts at 0 (clean slate before trip 1)', () => {
  const c = { offRouteCount: 0 };
  assert.strictEqual(c.offRouteCount, 0, 'offRouteCount must start at 0');
});

// ── accumulation during a trip ────────────────────────────────────────────────

test('offRouteCount increments on consecutive off-route ticks', () => {
  const c = { offRouteCount: 0 };
  advanceOffRoute(true, c);
  advanceOffRoute(true, c);
  assert.strictEqual(c.offRouteCount, 2);
});

test('shouldReroute fires once threshold is reached', () => {
  const c = { offRouteCount: 0 };
  const r1 = advanceOffRoute(true, c);
  const r2 = advanceOffRoute(true, c);
  const r3 = advanceOffRoute(true, c);
  assert.strictEqual(r1.shouldReroute, false, 'tick 1 must not trigger reroute');
  assert.strictEqual(r2.shouldReroute, false, 'tick 2 must not trigger reroute');
  assert.strictEqual(r3.shouldReroute, true, 'tick 3 must trigger reroute');
});

test('an on-route tick resets the counter before threshold', () => {
  const c = { offRouteCount: 0 };
  advanceOffRoute(true, c);
  advanceOffRoute(true, c);
  advanceOffRoute(false, c); // back on route
  assert.strictEqual(c.offRouteCount, 0, 'counter must reset on an on-route tick');
});

// ── stopDrive reset ───────────────────────────────────────────────────────────

test('applyStopDriveReset zeroes offRouteCount', () => {
  const c = { offRouteCount: 2 };
  applyStopDriveReset(c);
  assert.strictEqual(c.offRouteCount, 0, 'offRouteCount must be 0 after stopDrive');
});

test('applyStopDriveReset on already-zero counter does not throw', () => {
  const c = { offRouteCount: 0 };
  assert.doesNotThrow(() => applyStopDriveReset(c));
  assert.strictEqual(c.offRouteCount, 0);
});

// ── trip-2 ghost reroute scenario ─────────────────────────────────────────────

test('trip 2 does not inherit trip 1 off-route count — no ghost reroute on first tick', () => {
  const c = { offRouteCount: 0 };

  // Trip 1 — driver goes off-route twice but then arrives before threshold
  advanceOffRoute(true, c);
  advanceOffRoute(true, c);
  assert.strictEqual(c.offRouteCount, 2, 'pre-condition: 2 off-route ticks at trip-1 end');

  applyStopDriveReset(c);
  assert.strictEqual(c.offRouteCount, 0, 'must be 0 after stopDrive');

  // Trip 2 — single off-route tick; should NOT trigger reroute
  const { shouldReroute } = advanceOffRoute(true, c);
  assert.strictEqual(c.offRouteCount, 1, 'trip 2 offRouteCount must start from 0, not carry over trip 1');
  assert.strictEqual(shouldReroute, false, 'a single off-route tick on trip 2 must NOT trigger a reroute');
});

test('trip 2 correctly triggers reroute after OFF_ROUTE_CONSECUTIVE fresh ticks', () => {
  const c = { offRouteCount: 0 };

  // Trip 1 ends with 2 ticks accumulated
  advanceOffRoute(true, c);
  advanceOffRoute(true, c);
  applyStopDriveReset(c);

  // Trip 2 — needs 3 fresh off-route ticks to reroute
  const r1 = advanceOffRoute(true, c);
  const r2 = advanceOffRoute(true, c);
  const r3 = advanceOffRoute(true, c);
  assert.strictEqual(r1.shouldReroute, false);
  assert.strictEqual(r2.shouldReroute, false);
  assert.strictEqual(r3.shouldReroute, true, 'reroute must require 3 ticks in trip 2, not 1');
});

test('a perfect trip 2 reads 0 off-route count after a bad trip 1', () => {
  const c = { offRouteCount: 0 };

  advanceOffRoute(true, c);
  advanceOffRoute(true, c);
  applyStopDriveReset(c);

  // Trip 2 — driver stays on route the whole time
  assert.strictEqual(c.offRouteCount, 0, 'trip 2 must start with offRouteCount = 0');
});

// ── five-trip sequence ────────────────────────────────────────────────────────

test('five consecutive trips each start with offRouteCount = 0', () => {
  const c = { offRouteCount: 0 };

  for (let trip = 1; trip <= 5; trip++) {
    assert.strictEqual(c.offRouteCount, 0, `trip ${trip} offRouteCount must start at 0`);

    // Simulate 2 off-route ticks (below threshold) then trip ends
    advanceOffRoute(true, c);
    advanceOffRoute(true, c);
    assert.strictEqual(c.offRouteCount, 2, `trip ${trip} must accumulate off-route ticks`);

    applyStopDriveReset(c);
  }
});

// ---------------------------------------------------------------------------
// Divergence fast path (#slow-reroute): a driver clearly LEAVING the route
// confirms in 2 readings instead of 3 — the reroute fires earlier.
// ---------------------------------------------------------------------------
test('fast path: 2 readings with growing divergence trigger a reroute', () => {
  const r1 = advanceOffRouteCounter(true, 0, { offMeters: 70, prevOffMeters: null });
  assert.equal(r1.shouldReroute, false);
  const r2 = advanceOffRouteCounter(true, r1.newCount, { offMeters: 85, prevOffMeters: 70 });
  assert.equal(r2.shouldReroute, true, '+15 m between fixes = diverging, confirm at 2');
});

test('fast path: 2 readings already far outside the corridor trigger a reroute', () => {
  const r1 = advanceOffRouteCounter(true, 0, { offMeters: 130, prevOffMeters: null });
  assert.equal(r1.shouldReroute, false, 'never on the FIRST reading — drift guard stays');
  const r2 = advanceOffRouteCounter(true, r1.newCount, { offMeters: 135, prevOffMeters: 130 });
  assert.equal(r2.shouldReroute, true, '>= 120 m off is unambiguous at reading 2');
});

test('no fast path for jittering distance — still needs 3 readings', () => {
  const r1 = advanceOffRouteCounter(true, 0, { offMeters: 70, prevOffMeters: null });
  const r2 = advanceOffRouteCounter(true, r1.newCount, { offMeters: 68, prevOffMeters: 70 });
  assert.equal(r2.shouldReroute, false, 'not growing, not far — GPS drift keeps the 3-reading bar');
  const r3 = advanceOffRouteCounter(true, r2.newCount, { offMeters: 71, prevOffMeters: 68 });
  assert.equal(r3.shouldReroute, true, 'third consecutive off-route reading triggers as before');
});

test('legacy call without divergence context behaves exactly as before', () => {
  const r1 = advanceOffRouteCounter(true, 0);
  const r2 = advanceOffRouteCounter(true, r1.newCount);
  assert.equal(r2.shouldReroute, false);
  const r3 = advanceOffRouteCounter(true, r2.newCount);
  assert.equal(r3.shouldReroute, true);
});
