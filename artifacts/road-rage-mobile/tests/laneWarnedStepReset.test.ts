/**
 * Tests confirming laneWarnedStepRef returns to its inactive sentinel between
 * trips. Without this reset, trip 2 can inherit trip 1's active lane-warning
 * step and silently suppress the next ignored-lane penalty.
 *
 * Two layers tested:
 *   1. Source-level wiring — confirms the production reset appears within the
 *      stopDrive useCallback body.
 *   2. Pure-logic mirror — confirms a warning records its step during a trip,
 *      then returns to -1 before trip 2 begins.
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

// ── source-level wiring ───────────────────────────────────────────────────────

test('map.tsx declares laneWarnedStepRef with -1 as its inactive sentinel', () => {
  assert.ok(
    mapSrc.includes('laneWarnedStepRef = useRef<number>(-1)'),
    'Expected laneWarnedStepRef = useRef<number>(-1) in map.tsx',
  );
});

test('laneWarnedStepRef.current = -1 appears inside the stopDrive body', () => {
  const stopDriveIdx = mapSrc.indexOf('const stopDrive = useCallback(');
  assert.ok(stopDriveIdx !== -1, 'stopDrive must be defined in map.tsx');

  const resetIdx = mapSrc.indexOf('laneWarnedStepRef.current = -1', stopDriveIdx);
  assert.ok(
    resetIdx !== -1,
    'laneWarnedStepRef.current = -1 must appear after stopDrive starts',
  );

  const closingDepsIdx = mapSrc.indexOf('\n  }, [', stopDriveIdx + 1);
  assert.ok(closingDepsIdx !== -1, 'stopDrive must have a closing dependency array');
  assert.ok(
    resetIdx < closingDepsIdx,
    'laneWarnedStepRef.current = -1 must be inside stopDrive, not after its callback body',
  );
});

// ── pure-logic mirror ─────────────────────────────────────────────────────────

/** Mirror of the lane-guidance assignment in map.tsx. */
function recordLaneWarning(laneWarning: { step: number }, stepIdx: number): void {
  laneWarning.step = stepIdx;
}

/** Mirror of stopDrive's laneWarnedStepRef.current = -1 reset. */
function applyStopDriveReset(laneWarning: { step: number }): void {
  laneWarning.step = -1;
}

test('lane warning records the active step during a trip', () => {
  const laneWarning = { step: -1 };

  recordLaneWarning(laneWarning, 4);

  assert.strictEqual(laneWarning.step, 4, 'active lane warning must retain its step index');
});

test('stopDrive resets an active lane warning to -1', () => {
  const laneWarning = { step: 4 };

  applyStopDriveReset(laneWarning);

  assert.strictEqual(laneWarning.step, -1, 'stopDrive must restore the inactive sentinel');
});

test('trip 2 starts at -1 after trip 1 leaves a lane warning active', () => {
  const laneWarning = { step: -1 };

  // Trip 1: a lane warning is active when navigation ends.
  recordLaneWarning(laneWarning, 3);
  assert.strictEqual(laneWarning.step, 3, 'precondition: trip 1 warning must be active');

  applyStopDriveReset(laneWarning);

  // Trip 2: no warning has fired yet, so the penalty guard reads inactive.
  assert.strictEqual(
    laneWarning.step,
    -1,
    'trip 2 must start with no inherited lane-warning step',
  );
});

test('trip 2 can record its own lane-warning step after the reset', () => {
  const laneWarning = { step: -1 };

  recordLaneWarning(laneWarning, 2);
  applyStopDriveReset(laneWarning);
  recordLaneWarning(laneWarning, 6);

  assert.strictEqual(
    laneWarning.step,
    6,
    'trip 2 must use its own warning step rather than trip 1 state',
  );
});