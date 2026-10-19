/**
 * Tests confirming arriveCountRef zeroes out when a drive stops so that trip 2
 * never inherits trip 1's consecutive in-range GPS readings and falsely ends
 * on its first arrival-proximity fix.
 *
 * Two layers tested:
 *   1. Source-level wiring — reads map.tsx and asserts the counter is declared,
 *      accumulates against ARRIVE_CONSECUTIVE, and resets inside stopDrive.
 *   2. Pure-logic mirror — documents the accumulate/reset/trip-2 contract with
 *      plain number variables.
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
const debounceSrc = readFileSync(join(__dir, '../lib/arrivalDebounce.ts'), 'utf8');

// ── source-level wiring assertions ───────────────────────────────────────────

test('map.tsx declares arriveCountRef as a number ref initialised to 0', () => {
  assert.ok(
    mapSrc.includes('arriveCountRef = useRef<number>(0)'),
    'Expected: arriveCountRef = useRef<number>(0) in map.tsx',
  );
});

test('map.tsx delegates its live arrival counter to the production debounce', () => {
  assert.ok(
    /advanceArrivalDebounce\(\s*arriveCountRef,/.test(mapSrc),
    'Expected map.tsx to pass arriveCountRef to advanceArrivalDebounce',
  );
  assert.ok(
    debounceSrc.includes('arriveCountRef.current += 1')
      && debounceSrc.includes('arriveCountRef.current >= ARRIVE_CONSECUTIVE'),
    'Expected the production debounce to increment the counter and enforce ARRIVE_CONSECUTIVE',
  );
});

test('arriveCountRef.current = 0 appears inside the stopDrive body', () => {
  const stopDriveIdx = mapSrc.indexOf('const stopDrive = useCallback(');
  assert.ok(stopDriveIdx !== -1, 'stopDrive must be defined in map.tsx');

  const resetIdx = mapSrc.indexOf('arriveCountRef.current = 0', stopDriveIdx);
  assert.ok(
    resetIdx !== -1,
    'arriveCountRef.current = 0 must appear after stopDrive starts',
  );

  const closingBracketIdx = mapSrc.indexOf('\n  }, [', stopDriveIdx + 1);
  assert.ok(
    closingBracketIdx !== -1 && resetIdx < closingBracketIdx,
    'arriveCountRef.current = 0 must be inside the stopDrive useCallback body, not after it',
  );
});

// ── pure-logic mirror ────────────────────────────────────────────────────────

const ARRIVE_CONSECUTIVE = 3;

/** Mirror of the GPS arrival debounce in map.tsx. */
function advanceArrival(
  isWithinArrivalRange: boolean,
  counters: { arriveCount: number },
): { shouldStopDrive: boolean } {
  if (isWithinArrivalRange) {
    counters.arriveCount += 1;
  } else {
    counters.arriveCount = 0;
  }

  return { shouldStopDrive: counters.arriveCount >= ARRIVE_CONSECUTIVE };
}

/** Mirror of stopDrive's arriveCountRef.current = 0. */
function applyStopDriveReset(counters: { arriveCount: number }): void {
  counters.arriveCount = 0;
}

test('arrival debounce needs three consecutive in-range GPS fixes', () => {
  const c = { arriveCount: 0 };

  const first = advanceArrival(true, c);
  const second = advanceArrival(true, c);
  const third = advanceArrival(true, c);

  assert.equal(first.shouldStopDrive, false, 'first fix must not end the drive');
  assert.equal(second.shouldStopDrive, false, 'second fix must not end the drive');
  assert.equal(third.shouldStopDrive, true, 'third fix must confirm arrival');
});

test('an out-of-range GPS fix resets the arrival debounce', () => {
  const c = { arriveCount: 0 };
  advanceArrival(true, c);
  advanceArrival(true, c);
  advanceArrival(false, c);

  assert.equal(c.arriveCount, 0, 'leaving arrival range must clear the debounce');
});

test('stopDrive clears an incomplete arrival debounce', () => {
  const c = { arriveCount: 2 };
  applyStopDriveReset(c);

  assert.equal(c.arriveCount, 0, 'arrival count must be 0 after stopDrive');
});

test('trip 2 does not falsely arrive on its first in-range GPS fix', () => {
  const c = { arriveCount: 0 };

  // Trip 1 ends after two qualifying fixes, before auto-arrival is confirmed.
  advanceArrival(true, c);
  advanceArrival(true, c);
  assert.equal(c.arriveCount, 2, 'precondition: trip 1 ends with two arrival fixes');

  applyStopDriveReset(c);
  assert.equal(c.arriveCount, 0, 'stopDrive must clear trip 1 state');

  // Trip 2 must start from a clean count: one nearby fix is not enough.
  const result = advanceArrival(true, c);
  assert.equal(c.arriveCount, 1, 'trip 2 must count its own first fix from zero');
  assert.equal(result.shouldStopDrive, false, 'one trip-2 fix must not cause a ghost arrival');
});

test('trip 2 needs three fresh in-range fixes to auto-arrive', () => {
  const c = { arriveCount: 0 };

  advanceArrival(true, c);
  advanceArrival(true, c);
  applyStopDriveReset(c);

  const first = advanceArrival(true, c);
  const second = advanceArrival(true, c);
  const third = advanceArrival(true, c);

  assert.equal(first.shouldStopDrive, false);
  assert.equal(second.shouldStopDrive, false);
  assert.equal(third.shouldStopDrive, true, 'trip 2 must not inherit trip 1 debounce progress');
});