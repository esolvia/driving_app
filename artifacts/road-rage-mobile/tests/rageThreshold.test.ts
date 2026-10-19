/**
 * Unit tests for Rage-O-Meter threshold logic.
 * Verifies that each of the four thresholds (25/50/75/100) fires exactly
 * once per trip and never repeats or skips.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  RAGE_THRESHOLDS,
  crossedThresholds,
  resetThresholds,
} from '../lib/rageThreshold';

// ---------- helpers ----------

/** Simulate a series of score increments, returning every threshold crossed. */
function simulate(steps: number[], firedSet: Set<number>): number[] {
  const result: number[] = [];
  let prev = 0;
  for (const next of steps) {
    result.push(...crossedThresholds(prev, next, firedSet));
    prev = next;
  }
  return result;
}

// ---------- RAGE_THRESHOLDS constant ----------

test('RAGE_THRESHOLDS contains exactly 25, 50, 75, 100', () => {
  assert.deepEqual([...RAGE_THRESHOLDS], [25, 50, 75, 100]);
});

// ---------- crossedThresholds: basic crossing ----------

test('crosses 25 when score goes from 0 to 25', () => {
  const fired = new Set<number>();
  assert.deepEqual(crossedThresholds(0, 25, fired), [25]);
});

test('crosses 25 when score jumps over it (0 → 30)', () => {
  const fired = new Set<number>();
  assert.deepEqual(crossedThresholds(0, 30, fired), [25]);
});

test('does not cross 25 when score stays below it (0 → 24)', () => {
  const fired = new Set<number>();
  assert.deepEqual(crossedThresholds(0, 24, fired), []);
});

test('crosses multiple thresholds in one jump (0 → 100)', () => {
  const fired = new Set<number>();
  assert.deepEqual(crossedThresholds(0, 100, fired), [25, 50, 75, 100]);
});

test('crosses 50 and 75 in one jump from 30 to 80', () => {
  const fired = new Set<number>();
  // pre-populate 25 as already fired
  fired.add(25);
  assert.deepEqual(crossedThresholds(30, 80, fired), [50, 75]);
});

// ---------- crossedThresholds: deduplication ----------

test('same threshold does not fire twice', () => {
  const fired = new Set<number>();
  crossedThresholds(0, 25, fired); // first crossing
  const second = crossedThresholds(20, 30, fired); // score dips then rises again
  assert.deepEqual(second, [], 'threshold 25 must not fire again');
});

test('firedSet is mutated to include the crossed threshold', () => {
  const fired = new Set<number>();
  crossedThresholds(0, 25, fired);
  assert.ok(fired.has(25), 'firedSet should contain 25 after crossing');
});

test('thresholds already in firedSet are skipped even on re-cross', () => {
  const fired = new Set<number>([25, 50, 75, 100]);
  const result = crossedThresholds(0, 100, fired);
  assert.deepEqual(result, [], 'all thresholds already fired — nothing new');
});

// ---------- all four thresholds fire in order as score climbs ----------

test('all four thresholds fire in ascending order over incremental steps', () => {
  const fired = new Set<number>();
  const crossed = simulate([10, 25, 40, 50, 60, 75, 90, 100], fired);
  assert.deepEqual(crossed, [25, 50, 75, 100]);
});

test('all four thresholds fire when score rises in one big jump', () => {
  const fired = new Set<number>();
  const crossed = crossedThresholds(0, 100, fired);
  assert.deepEqual(crossed, [25, 50, 75, 100]);
});

test('thresholds fire only once each even if score oscillates (score never goes down)', () => {
  // In practice addRagePoints only ever adds — but test robustness anyway.
  const fired = new Set<number>();
  // Climb to 60
  const first = simulate([25, 50, 60], fired);
  assert.deepEqual(first, [25, 50]);
  // "Jump" from 60 past 75 again (score can't go down but firedSet should guard)
  const second = crossedThresholds(60, 80, fired);
  assert.deepEqual(second, [75]);
  // Trying to re-fire 75
  const third = crossedThresholds(70, 80, fired);
  assert.deepEqual(third, [], 'threshold 75 already fired');
});

// ---------- resetThresholds: trip reset ----------

test('resetThresholds clears the firedSet', () => {
  const fired = new Set<number>([25, 50]);
  resetThresholds(fired);
  assert.strictEqual(fired.size, 0);
});

test('after reset, thresholds fire again from scratch', () => {
  const fired = new Set<number>();
  // Fire all four on a first trip
  crossedThresholds(0, 100, fired);
  assert.strictEqual(fired.size, 4);

  // Reset (trip ends)
  resetThresholds(fired);
  assert.strictEqual(fired.size, 0);

  // Second trip — all four should fire again
  const second = crossedThresholds(0, 100, fired);
  assert.deepEqual(second, [25, 50, 75, 100]);
});

test('after reset, partial climb fires only the thresholds reached', () => {
  const fired = new Set<number>();
  crossedThresholds(0, 100, fired);
  resetThresholds(fired);

  const second = crossedThresholds(0, 60, fired);
  assert.deepEqual(second, [25, 50], 'only 25 and 50 reached after reset');
  assert.ok(!fired.has(75), '75 not yet fired');
  assert.ok(!fired.has(100), '100 not yet fired');
});

// ---------- edge cases ----------

test('score at exactly 0 crosses nothing', () => {
  const fired = new Set<number>();
  assert.deepEqual(crossedThresholds(0, 0, fired), []);
});

test('score clamped at 100 crosses threshold 100 exactly once', () => {
  const fired = new Set<number>();
  fired.add(25);
  fired.add(50);
  fired.add(75);
  const result = crossedThresholds(90, 100, fired);
  assert.deepEqual(result, [100]);
  // Second time (e.g. another +5 still clamped at 100)
  const second = crossedThresholds(100, 100, fired);
  assert.deepEqual(second, [], 'prevScore === newScore === 100: already in firedSet');
});

test('crossing from 99 to 100 fires exactly the 100 threshold', () => {
  const fired = new Set<number>([25, 50, 75]);
  assert.deepEqual(crossedThresholds(99, 100, fired), [100]);
});

// ---------- source-level wiring: stopDrive clears rageThresholdsFiredRef ----------

test('stopDrive body calls rageThresholdsFiredRef.current.clear()', () => {
  const mapSrc = fs.readFileSync(
    path.resolve(__dirname, '../app/map.tsx'),
    'utf8',
  );

  // Locate the stopDrive function body: starts at "const stopDrive = useCallback"
  // and ends at the matching closing ");" of useCallback.
  const stopDriveStart = mapSrc.indexOf('const stopDrive = useCallback(');
  assert.ok(stopDriveStart !== -1, 'stopDrive must be defined in map.tsx');

  // Walk forward tracking brace depth to find where stopDrive's useCallback ends.
  let depth = 0;
  let i = stopDriveStart;
  let bodyEnd = -1;
  while (i < mapSrc.length) {
    if (mapSrc[i] === '(') depth++;
    else if (mapSrc[i] === ')') {
      depth--;
      if (depth === 0) { bodyEnd = i; break; }
    }
    i++;
  }
  assert.ok(bodyEnd !== -1, 'Could not find end of stopDrive useCallback');

  const stopDriveBody = mapSrc.slice(stopDriveStart, bodyEnd + 1);
  assert.ok(
    stopDriveBody.includes('rageThresholdsFiredRef.current.clear()'),
    'stopDrive must call rageThresholdsFiredRef.current.clear() so milestones reset between trips',
  );
});

// ---------- multi-trip integration: carry-over thresholds can't silence quips ----------

test('trip-1 thresholds do not silence the same thresholds in trip 2 after reset', () => {
  const fired = new Set<number>();

  // Trip 1: driver rage-climbs all the way to 100
  const trip1 = crossedThresholds(0, 100, fired);
  assert.deepEqual(trip1, [25, 50, 75, 100], 'all four milestones fire on trip 1');
  assert.strictEqual(fired.size, 4, 'firedSet has four entries after trip 1');

  // Trip ends — stopDrive calls rageThresholdsFiredRef.current.clear()
  resetThresholds(fired);
  assert.strictEqual(fired.size, 0, 'firedSet must be empty after reset');

  // Trip 2: driver crosses 25 again — must fire, not be silenced by trip-1 carry-over
  const trip2 = crossedThresholds(0, 30, fired);
  assert.deepEqual(trip2, [25], '25-point quip must fire in trip 2 even though it fired in trip 1');
});

test('all four milestones re-fire independently on trip 2 after a full trip-1 run', () => {
  const fired = new Set<number>();

  // Trip 1: full run
  crossedThresholds(0, 100, fired);

  // Reset (stopDrive)
  resetThresholds(fired);

  // Trip 2: full run — every milestone fires again
  const trip2 = crossedThresholds(0, 100, fired);
  assert.deepEqual(trip2, [25, 50, 75, 100], 'all four milestones must re-fire on trip 2');
});
