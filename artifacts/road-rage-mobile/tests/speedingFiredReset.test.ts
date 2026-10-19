/**
 * Regression coverage for the per-burst speeding-shame latch.
 *
 * `speedingFiredRef` suppresses duplicate shame quips during one speeding
 * burst. stopDrive must clear it so a new trip can warn the driver again.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

function stopDriveBounds(src: string): [number, number] {
  const startMarker = 'const stopDrive = useCallback(';
  const startIdx = src.indexOf(startMarker);
  assert.ok(startIdx !== -1, 'stopDrive must be defined in map.tsx');

  const closeIdx = src.indexOf('\n  }, [', startIdx + startMarker.length);
  assert.ok(closeIdx !== -1, 'stopDrive useCallback closing deps array not found');
  return [startIdx, closeIdx];
}

test('map.tsx declares speedingFiredRef as a false-initialized boolean ref', () => {
  assert.ok(
    mapSrc.includes('speedingFiredRef = useRef<boolean>(false)'),
    'Expected speedingFiredRef to start false in map.tsx',
  );
});

test('stopDrive resets speedingFiredRef to false', () => {
  assert.ok(
    mapSrc.includes('speedingFiredRef.current = false'),
    'Expected speedingFiredRef.current = false in map.tsx — without it, a later trip can lose its speeding shame',
  );
});

test('speedingFiredRef reset is inside the stopDrive body', () => {
  const [startIdx, closeIdx] = stopDriveBounds(mapSrc);
  const resetIdx = mapSrc.indexOf('speedingFiredRef.current = false', startIdx);

  assert.ok(
    resetIdx !== -1 && resetIdx < closeIdx,
    'speedingFiredRef.current = false must appear inside stopDrive, not merely elsewhere in map.tsx',
  );
});

type SpeedingLatch = { fired: boolean; shameCount: number };

/** Mirror of `if (!speedingFiredRef.current) { … speedingFiredRef.current = true }`. */
function fireSpeedingShameIfAvailable(latch: SpeedingLatch): boolean {
  if (latch.fired) return false;
  latch.fired = true;
  latch.shameCount += 1;
  return true;
}

/** Mirror of `speedingFiredRef.current = false` in stopDrive. */
function applyStopDriveReset(latch: SpeedingLatch): void {
  latch.fired = false;
}

test('speedingFiredRef: trip 1 shame latches and blocks duplicate shames', () => {
  const latch = { fired: false, shameCount: 0 };

  assert.ok(fireSpeedingShameIfAvailable(latch), 'first qualifying speeding event must fire');
  assert.strictEqual(latch.fired, true, 'trip 1 shame must latch after firing');
  assert.ok(!fireSpeedingShameIfAvailable(latch), 'same trip must not fire a duplicate shame');
  assert.strictEqual(latch.shameCount, 1);
});

test('speedingFiredRef: stopDrive reset lets trip 2 fire another speeding shame', () => {
  const latch = { fired: false, shameCount: 0 };

  // Trip 1
  assert.ok(fireSpeedingShameIfAvailable(latch), 'trip 1 must fire its speeding shame');
  assert.strictEqual(latch.fired, true, 'trip 1 must leave the latch set');

  // stopDrive
  applyStopDriveReset(latch);
  assert.strictEqual(latch.fired, false, 'stopDrive must clear the speeding latch');

  // Trip 2
  assert.ok(fireSpeedingShameIfAvailable(latch), 'trip 2 must fire again after the reset');
  assert.strictEqual(latch.shameCount, 2, 'each trip must be able to contribute its own speeding shame');
});

test('speedingFiredRef: repeated trip stops keep every new trip eligible to warn', () => {
  const latch = { fired: false, shameCount: 0 };

  for (let trip = 1; trip <= 5; trip += 1) {
    assert.strictEqual(latch.fired, false, `trip ${trip} must begin with a clear speeding latch`);
    assert.ok(fireSpeedingShameIfAvailable(latch), `trip ${trip} must be eligible for a speeding shame`);
    applyStopDriveReset(latch);
  }

  assert.strictEqual(latch.shameCount, 5, 'all five trips must independently fire their speeding shame');
});