/**
 * Tilt gate for the AR walking view (#1169) — hysteresis contract.
 *
 * The gate must: open only after TILT_SAMPLES consecutive raised samples,
 * close only after TILT_SAMPLES consecutive lowered samples, ignore the
 * dead band between thresholds, and honor the manual-close latch until a
 * full down-then-up cycle.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TILT_GATE_INITIAL,
  TILT_OPEN_DEG,
  TILT_CLOSE_DEG,
  TILT_SAMPLES,
  nextTiltState,
  pitchDegFromBeta,
  suppressTiltGate,
  type TiltGateState,
} from '../lib/tiltGate';

const feed = (s: TiltGateState, pitches: number[]): TiltGateState =>
  pitches.reduce((acc, p) => nextTiltState(acc, p), s);

const UP = TILT_OPEN_DEG + 15;
const DOWN = TILT_CLOSE_DEG - 15;
const MID = (TILT_OPEN_DEG + TILT_CLOSE_DEG) / 2;

test('stays closed for a single raised sample (needs TILT_SAMPLES)', () => {
  const s = feed(TILT_GATE_INITIAL, [UP]);
  assert.equal(s.open, false);
});

test('opens after TILT_SAMPLES consecutive raised samples', () => {
  const s = feed(TILT_GATE_INITIAL, Array(TILT_SAMPLES).fill(UP));
  assert.equal(s.open, true);
});

test('a dip below the open threshold resets the up-count', () => {
  // up, dip, up — still not TILT_SAMPLES consecutive, must stay closed
  const s = feed(TILT_GATE_INITIAL, [UP, MID, UP]);
  assert.equal(s.open, false);
});

test('dead band between thresholds never toggles the gate', () => {
  const closed = feed(TILT_GATE_INITIAL, Array(10).fill(MID));
  assert.equal(closed.open, false);
  const open = feed(TILT_GATE_INITIAL, Array(TILT_SAMPLES).fill(UP));
  const still = feed(open, Array(10).fill(MID));
  assert.equal(still.open, true);
});

test('closes only after TILT_SAMPLES consecutive lowered samples', () => {
  const open = feed(TILT_GATE_INITIAL, Array(TILT_SAMPLES).fill(UP));
  const oneDip = feed(open, [DOWN]);
  assert.equal(oneDip.open, true);
  const closed = feed(open, Array(TILT_SAMPLES).fill(DOWN));
  assert.equal(closed.open, false);
});

test('reopens after a close on a fresh raise', () => {
  const open = feed(TILT_GATE_INITIAL, Array(TILT_SAMPLES).fill(UP));
  const closed = feed(open, Array(TILT_SAMPLES).fill(DOWN));
  const reopened = feed(closed, Array(TILT_SAMPLES).fill(UP));
  assert.equal(reopened.open, true);
});

test('manual close latches shut while the phone stays raised', () => {
  const open = feed(TILT_GATE_INITIAL, Array(TILT_SAMPLES).fill(UP));
  const latched = suppressTiltGate(open);
  assert.equal(latched.open, false);
  // Phone still raised — must NOT reopen no matter how many samples arrive.
  const still = feed(latched, Array(10).fill(UP));
  assert.equal(still.open, false);
});

test('manual-close latch clears after a full down-then-up cycle', () => {
  const open = feed(TILT_GATE_INITIAL, Array(TILT_SAMPLES).fill(UP));
  const latched = suppressTiltGate(open);
  const down = feed(latched, [DOWN]);
  assert.equal(down.suppressed, false);
  const reopened = feed(down, Array(TILT_SAMPLES).fill(UP));
  assert.equal(reopened.open, true);
});

test('pitchDegFromBeta converts radians: flat ≈ 0°, upright ≈ 90°', () => {
  assert.equal(Math.round(pitchDegFromBeta(0)), 0);
  assert.equal(Math.round(pitchDegFromBeta(Math.PI / 2)), 90);
});

// ---------- proximity / call-state suppression (#1171) ----------
// Holding the phone to the ear raises pitch past TILT_OPEN_DEG, which without
// a guard would pop the AR view open mid-call.  The proximityBlocked flag
// must prevent any opening and must close the gate if it was already open.

test('proximity blocked: raised phone never opens the gate', () => {
  // Feed TILT_SAMPLES raised samples with proximityBlocked=true — must stay closed.
  let s = TILT_GATE_INITIAL;
  for (let i = 0; i < TILT_SAMPLES + 3; i++) {
    s = nextTiltState(s, UP, /* proximityBlocked */ true);
  }
  assert.equal(s.open, false, 'gate must stay closed while proximity is blocked');
});

test('proximity blocked: up-count is reset so lifting the block cannot open immediately', () => {
  // Accumulate upCount without proximity, then block mid-accumulation.
  let s = nextTiltState(TILT_GATE_INITIAL, UP); // upCount = 1 (TILT_SAMPLES > 1)
  s = nextTiltState(s, UP, /* proximityBlocked */ true); // blocked — upCount reset
  assert.equal(s.open, false);
  assert.equal(s.upCount, 0, 'upCount must be cleared so no stale credit carries over');
});

test('proximity blocked: gate forced closed when view was already open', () => {
  const open = feed(TILT_GATE_INITIAL, Array(TILT_SAMPLES).fill(UP));
  assert.equal(open.open, true, 'precondition: gate is open');
  const blocked = nextTiltState(open, UP, /* proximityBlocked */ true);
  assert.equal(blocked.open, false, 'gate must close immediately when proximity fires');
});

test('proximity unblocked: gate resumes normal hysteresis after clearing', () => {
  // Block for several samples, unblock, then verify normal open still works.
  let s = TILT_GATE_INITIAL;
  for (let i = 0; i < TILT_SAMPLES + 2; i++) {
    s = nextTiltState(s, UP, /* proximityBlocked */ true);
  }
  assert.equal(s.open, false, 'still closed while blocked');
  // Clear the block and feed TILT_SAMPLES raised samples — gate must open.
  s = feed(s, Array(TILT_SAMPLES).fill(UP));
  assert.equal(s.open, true, 'gate must open normally once proximity clears');
});
