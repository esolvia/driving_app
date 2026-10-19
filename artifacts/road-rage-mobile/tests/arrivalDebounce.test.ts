/**
 * Tests confirming the GPS arrival gate requires ARRIVE_CONSECUTIVE consecutive
 * within-range readings before calling stopDrive() (#538).
 *
 * A single stray GPS reading inside ARRIVE_METERS must NOT end the trip.
 * Only after ARRIVE_CONSECUTIVE readings in a row should arrival be declared.
 * A reading outside the threshold resets the counter so the gate restarts.
 *
 * Two layers tested:
 *   1. Source-level wiring confirms map.tsx passes its live counter and GPS
 *      quality gates to the production arrival helper.
 *   2. Behavioral tests import that production helper directly and verify the
 *      exact 40 m / three-reading contract plus reset behavior.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ARRIVE_CONSECUTIVE,
  ARRIVE_METERS,
  advanceArrivalDebounce,
} from '../lib/arrivalDebounce';

const __dir = dirname(fileURLToPath(import.meta.url));

// ── source-level wiring assertions ───────────────────────────────────────────

const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

test('production arrival debounce requires exactly three qualifying readings', () => {
  assert.equal(ARRIVE_CONSECUTIVE, 3);
});

test('production arrival radius is exactly 40 metres', () => {
  assert.equal(ARRIVE_METERS, 40);
});

test('map.tsx imports the production arrival debounce', () => {
  assert.ok(
    mapSrc.includes("import { advanceArrivalDebounce } from '@/lib/arrivalDebounce';"),
    'Expected map.tsx to import advanceArrivalDebounce',
  );
});

test('map.tsx declares arriveCountRef as a number ref initialised to 0', () => {
  assert.ok(
    mapSrc.includes('arriveCountRef = useRef<number>(0)'),
    'Expected: arriveCountRef = useRef<number>(0) in map.tsx',
  );
});

test('map.tsx passes the live arrival ref and GPS gates to the production debounce', () => {
  assert.ok(
    /advanceArrivalDebounce\(\s*arriveCountRef,\s*distToDest,\s*arrivalFixOk,\s*arrivalSpeedOk,\s*\)/.test(mapSrc),
    'Expected map.tsx to use the production debounce with the live GPS arrival inputs',
  );
});

test('arriveCountRef.current = 0 also appears inside the stopDrive body', () => {
  const stopDriveIdx = mapSrc.indexOf('const stopDrive = useCallback(');
  assert.ok(stopDriveIdx !== -1, 'stopDrive must be defined in map.tsx');

  const resetIdx = mapSrc.indexOf('arriveCountRef.current = 0', stopDriveIdx);
  assert.ok(
    resetIdx !== -1,
    'arriveCountRef.current = 0 must appear after stopDrive starts — new trip must start with a clean counter',
  );

  const closingBracketIdx = mapSrc.indexOf('\n  }, [', stopDriveIdx + 1);
  assert.ok(
    resetIdx < closingBracketIdx,
    'arriveCountRef.current = 0 must be inside the stopDrive useCallback body, not after it',
  );
});

// ── pure-logic mirror ─────────────────────────────────────────────────────────
// Mirror the arrival gate contract with plain number variables.

/**
 * Boolean convenience wrapper around the production debounce for legacy
 * sequence cases in this test file.
 */
function processTick(
  state: { arriveCount: number; arrived: boolean },
  withinRange: boolean,
): void {
  const arriveCountRef = { current: state.arriveCount };
  state.arrived = advanceArrivalDebounce(
    arriveCountRef,
    withinRange ? ARRIVE_METERS - 1 : ARRIVE_METERS,
    true,
    true,
  ) === 'arrived';
  state.arriveCount = arriveCountRef.current;
}

/**
 * A distance-based simulation of the GPS arrival block. Keeping the callback
 * observable proves the counter calls stopDrive exactly on the qualifying fix,
 * rather than merely flipping a local "arrived" flag.
 */
function processGpsReading(
  arriveCountRef: { current: number },
  distanceMeters: number,
  stopDrive: () => void,
): void {
  if (advanceArrivalDebounce(arriveCountRef, distanceMeters, true, true) === 'arrived') {
    stopDrive();
  }
}

/** Mirror of stopDrive's counter reset. */
function applyStopDriveReset(state: { arriveCount: number; arrived: boolean }): void {
  state.arriveCount = 0;
  state.arrived = false;
}

// ── single reading must NOT trigger arrival ───────────────────────────────────

test('one in-range reading does not trigger arrival', () => {
  const s = { arriveCount: 0, arrived: false };
  processTick(s, true);
  assert.strictEqual(s.arrived, false, 'arrival must not fire on a single in-range reading');
  assert.strictEqual(s.arriveCount, 1);
});

test('two consecutive in-range readings do not trigger arrival when ARRIVE_CONSECUTIVE is 3', () => {
  const s = { arriveCount: 0, arrived: false };
  processTick(s, true);
  processTick(s, true);
  assert.strictEqual(s.arrived, false, 'arrival must not fire after only 2 in-range readings');
  assert.strictEqual(s.arriveCount, 2);
});

// ── three consecutive readings MUST trigger arrival ───────────────────────────

test('three consecutive in-range readings trigger arrival', () => {
  const s = { arriveCount: 0, arrived: false };
  processTick(s, true);
  processTick(s, true);
  processTick(s, true);
  assert.strictEqual(s.arrived, true, 'arrival must fire after ARRIVE_CONSECUTIVE in-range readings');
});

test('GPS readings inside 40 m call stopDrive only on the third consecutive reading', () => {
  const arriveCountRef = { current: 0 };
  let stopDriveCalls = 0;
  const stopDrive = () => { stopDriveCalls += 1; };

  processGpsReading(arriveCountRef, 39, stopDrive);
  assert.equal(stopDriveCalls, 0, 'the first in-range GPS reading must not end the trip');
  assert.equal(arriveCountRef.current, 1);

  processGpsReading(arriveCountRef, 12, stopDrive);
  assert.equal(stopDriveCalls, 0, 'the second in-range GPS reading must not end the trip');
  assert.equal(arriveCountRef.current, 2);

  processGpsReading(arriveCountRef, 1, stopDrive);
  assert.equal(stopDriveCalls, 1, 'the third in-range GPS reading must end the trip');
  assert.equal(arriveCountRef.current, ARRIVE_CONSECUTIVE);
});

// ── out-of-range reading resets the counter ───────────────────────────────────

test('an out-of-range reading resets the counter to 0', () => {
  const s = { arriveCount: 0, arrived: false };
  processTick(s, true);
  processTick(s, true);
  processTick(s, false); // stray reading — driver briefly exits zone
  assert.strictEqual(s.arriveCount, 0, 'counter must reset to 0 on an out-of-range reading');
  assert.strictEqual(s.arrived, false, 'arrival must not have fired');
});

test('a GPS reading at or outside 40 m resets a partial arrival streak', () => {
  const arriveCountRef = { current: 0 };
  let stopDriveCalls = 0;
  const stopDrive = () => { stopDriveCalls += 1; };

  processGpsReading(arriveCountRef, 20, stopDrive);
  processGpsReading(arriveCountRef, 30, stopDrive);
  assert.equal(arriveCountRef.current, 2, 'precondition: two in-range readings build a partial streak');

  processGpsReading(arriveCountRef, 40, stopDrive);
  assert.equal(arriveCountRef.current, 0, 'a reading outside the strict <40 m arrival zone must reset the streak');
  assert.equal(stopDriveCalls, 0, 'a reset reading must not end the trip');

  processGpsReading(arriveCountRef, 20, stopDrive);
  processGpsReading(arriveCountRef, 20, stopDrive);
  assert.equal(stopDriveCalls, 0, 'two fresh readings after the reset are still insufficient');
  processGpsReading(arriveCountRef, 20, stopDrive);
  assert.equal(stopDriveCalls, 1, 'a new three-reading streak must end the trip');
});

test('arrival requires the full consecutive count to restart after a reset', () => {
  const s = { arriveCount: 0, arrived: false };
  processTick(s, true);
  processTick(s, true);
  processTick(s, false); // breaks the streak
  processTick(s, true); // restart — only 1 consecutive so far
  processTick(s, true); // 2 consecutive — still not enough
  assert.strictEqual(s.arrived, false, 'arrival must not fire on a restarted but incomplete streak');
  processTick(s, true); // 3rd consecutive — now triggers
  assert.strictEqual(s.arrived, true, 'arrival must fire after a fresh ARRIVE_CONSECUTIVE streak');
});

test('alternating in/out readings never trigger arrival', () => {
  const s = { arriveCount: 0, arrived: false };
  for (let i = 0; i < 10; i++) {
    processTick(s, true);
    processTick(s, false);
  }
  assert.strictEqual(s.arrived, false, 'alternating readings must never declare arrival');
});

// ── stopDrive reset ───────────────────────────────────────────────────────────

test('applyStopDriveReset zeroes arriveCount', () => {
  const s = { arriveCount: 2, arrived: false };
  applyStopDriveReset(s);
  assert.strictEqual(s.arriveCount, 0, 'arriveCount must be 0 after stopDrive reset');
});

test('trip 2 starts with a clean arrival counter after trip 1 ends', () => {
  const s = { arriveCount: 0, arrived: false };

  // Trip 1 — reaches destination
  processTick(s, true);
  processTick(s, true);
  processTick(s, true);
  assert.strictEqual(s.arrived, true, 'trip 1 must arrive');

  applyStopDriveReset(s);
  assert.strictEqual(s.arriveCount, 0, 'arriveCount must be 0 at the start of trip 2');
  assert.strictEqual(s.arrived, false);

  // Trip 2 — must require a fresh ARRIVE_CONSECUTIVE streak
  processTick(s, true);
  processTick(s, true);
  assert.strictEqual(s.arrived, false, 'trip 2 must not arrive after only 2 readings');
  processTick(s, true);
  assert.strictEqual(s.arrived, true, 'trip 2 must arrive after a full consecutive streak');
});

test('a manually ended trip with a partial arrival streak cannot cause phantom early arrival on trip 2', () => {
  const s = { arriveCount: 0, arrived: false };

  // Trip 1 — the driver gets two qualifying fixes, then ends the trip manually
  // before the third fix would declare arrival.
  processTick(s, true);
  processTick(s, true);
  assert.strictEqual(s.arriveCount, 2, 'pre-condition: trip 1 leaves a partial arrival streak');
  assert.strictEqual(s.arrived, false, 'pre-condition: trip 1 has not arrived');

  applyStopDriveReset(s);
  assert.strictEqual(s.arriveCount, 0, 'stopDrive must discard the partial trip-1 streak');

  // Trip 2 — two new fixes must still be insufficient. Without the reset,
  // its first fix would inherit count 2 and immediately declare arrival.
  processTick(s, true);
  assert.strictEqual(s.arriveCount, 1, 'trip 2 first fix must begin at count 1');
  processTick(s, true);
  assert.strictEqual(s.arrived, false, 'trip 2 must not arrive after only two fresh fixes');
  processTick(s, true);
  assert.strictEqual(s.arrived, true, 'trip 2 must require a full fresh three-fix streak');
});
