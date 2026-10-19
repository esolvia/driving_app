/**
 * Confirms onRouteCountRef zeroes out between trips so a trip that ends while
 * waiting to release its reroute lock cannot let trip 2 release that lock too
 * early.
 *
 * Two layers tested:
 *   1. Source-level wiring — verifies map.tsx declares, accumulates, and resets
 *      onRouteCountRef inside stopDrive.
 *   2. Pure-logic mirror — verifies a new trip needs a fresh on-route streak.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { advanceOnRouteCounter, ON_ROUTE_CONSECUTIVE } from '../lib/offRoute';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

test('map.tsx declares onRouteCountRef as a number ref initialized to 0', () => {
  assert.ok(
    mapSrc.includes('onRouteCountRef = useRef<number>(0)'),
    'Expected: onRouteCountRef = useRef<number>(0) in map.tsx',
  );
});

test('map.tsx accumulates onRouteCountRef while a reroute lock is active', () => {
  assert.ok(
    mapSrc.includes('onRouteCountRef.current = newCount'),
    'Expected: onRouteCountRef.current = newCount in map.tsx',
  );
});

test('map.tsx zeroes onRouteCountRef inside stopDrive', () => {
  const stopDriveIdx = mapSrc.indexOf('const stopDrive = useCallback(');
  assert.ok(stopDriveIdx !== -1, 'stopDrive must be defined in map.tsx');

  const resetIdx = mapSrc.indexOf('onRouteCountRef.current = 0', stopDriveIdx);
  assert.ok(resetIdx !== -1, 'onRouteCountRef.current = 0 must appear after stopDrive starts');

  const callbackEndIdx = mapSrc.indexOf('\n  }, [', stopDriveIdx + 1);
  assert.ok(callbackEndIdx !== -1, 'stopDrive useCallback must have a dependency array');
  assert.ok(
    resetIdx < callbackEndIdx,
    'onRouteCountRef.current = 0 must be inside stopDrive, not after the callback',
  );
});

test('on-route readings accumulate until the lock-release threshold', () => {
  const first = advanceOnRouteCounter(true, 0);
  const second = advanceOnRouteCounter(true, first.newCount);

  assert.equal(first.newCount, 1);
  assert.equal(first.shouldRelease, false, 'first on-route reading must not release the lock');
  assert.equal(second.newCount, 0, 'counter resets after releasing the lock');
  assert.equal(second.shouldRelease, true, `must release after ${ON_ROUTE_CONSECUTIVE} readings`);
});

test('an off-route reading clears a partial on-route streak', () => {
  const partial = advanceOnRouteCounter(true, 0);
  const interrupted = advanceOnRouteCounter(false, partial.newCount);

  assert.equal(interrupted.newCount, 0);
  assert.equal(interrupted.shouldRelease, false);
});

test('trip 2 starts with a clean on-route count after trip 1 ends mid-lock', () => {
  let onRouteCount = 0;

  // Trip 1: one good GPS reading arrives, but the trip ends before release.
  const tripOneTick = advanceOnRouteCounter(true, onRouteCount);
  onRouteCount = tripOneTick.newCount;
  assert.equal(onRouteCount, 1, 'pre-condition: trip 1 ends with a partial release streak');

  // Mirror stopDrive's onRouteCountRef.current = 0.
  onRouteCount = 0;
  assert.equal(onRouteCount, 0, 'stopDrive must leave trip 2 with a clean counter');

  // Trip 2: one reading must not inherit trip 1 and release a new reroute lock.
  const firstTripTwoTick = advanceOnRouteCounter(true, onRouteCount);
  assert.equal(firstTripTwoTick.newCount, 1);
  assert.equal(firstTripTwoTick.shouldRelease, false, 'first trip-2 reading must not release the lock');

  const secondTripTwoTick = advanceOnRouteCounter(true, firstTripTwoTick.newCount);
  assert.equal(secondTripTwoTick.shouldRelease, true, 'trip 2 must release only after a fresh full streak');
});