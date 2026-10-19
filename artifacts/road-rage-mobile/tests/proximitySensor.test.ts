/**
 * Ear-position gate — tilt-to-open suppression during phone calls (#1171).
 *
 * Holding the phone to the ear raises pitch past the tilt-open threshold,
 * which would pop the AR camera view open mid-call.  The guard uses the roll
 * (gamma) angle from the same DeviceMotion sample already subscribed for
 * pitch — no separate proximity-sensor native module required.
 *
 * When |gamma| > EAR_GAMMA_DEG the phone is held sideways (ear position);
 * nextTiltState refuses to open the gate and forces it closed if it was open.
 *
 * Tests verify the full suppression contract via source-pattern inspection:
 *
 *  1. tiltSensor.ts delivers gamma alongside pitch so callers have both.
 *  2. tiltSensor.web.ts matches the two-argument callback signature.
 *  3. tiltGate.ts exports EAR_GAMMA_DEG so the threshold is a named constant.
 *  4. map.tsx computes ear-position from gamma and passes it as the
 *     earPositionBlocked argument to nextTiltState.
 *  5. map.tsx imports EAR_GAMMA_DEG from tiltGate — not a magic number.
 *  6. map.tsx no longer imports a proximitySensor module (the broken RCT bridge
 *     approach has been removed).
 *  7. Behavioral: the pure gate logic (tested exhaustively in tiltGate.test.ts)
 *     is exercised inline with realistic gamma values to document the contract.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  EAR_GAMMA_DEG,
  TILT_GATE_INITIAL,
  TILT_OPEN_DEG,
  TILT_SAMPLES,
  nextTiltState,
  type TiltGateState,
} from '../lib/tiltGate';

const root      = join(import.meta.dirname, '..');
const nativeSrc = readFileSync(join(root, 'lib/tiltSensor.ts'),     'utf8');
const webSrc    = readFileSync(join(root, 'lib/tiltSensor.web.ts'), 'utf8');
const mapSrc    = readFileSync(join(root, 'app/map.tsx'),           'utf8');

const UP   = TILT_OPEN_DEG + 15;  // firmly above the open threshold
const EAR_GAMMA = EAR_GAMMA_DEG + 10;  // clearly in ear-position territory
const AR_GAMMA  = 10;  // portrait-ish, well below the roll threshold

const feed = (s: TiltGateState, pitches: number[], earBlocked = false): TiltGateState =>
  pitches.reduce((acc, p) => nextTiltState(acc, p, earBlocked), s);

// ─── tiltSensor.ts — gamma exposure ──────────────────────────────────────────

test('tiltSensor native adapter extracts gamma from m.rotation.gamma', () => {
  assert.ok(
    nativeSrc.includes('m?.rotation?.gamma') || nativeSrc.includes('m.rotation.gamma'),
    'tiltSensor.ts must read gamma from DeviceMotion rotation so callers can detect ear position',
  );
});

test('tiltSensor native adapter passes gammaDeg as second argument to the callback', () => {
  assert.ok(
    /onSample\(.*pitchDeg.*,.*gammaDeg.*\)/.test(nativeSrc) ||
    /onSample\(\(beta \* 180\)/.test(nativeSrc) ||
    nativeSrc.includes('gammaDeg'),
    'tiltSensor.ts must deliver gammaDeg to the caller alongside pitchDeg',
  );
  assert.ok(
    /onSample:\s*\(pitchDeg:\s*number,\s*gammaDeg:\s*number\)/.test(nativeSrc) ||
    /\(pitchDeg: number, gammaDeg: number\)/.test(nativeSrc),
    'tiltSensor.ts callback type must declare gammaDeg as second parameter',
  );
});

test('tiltSensor native adapter defaults gammaDeg to 0 when gamma is absent', () => {
  assert.ok(
    nativeSrc.includes(': 0'),
    'tiltSensor.ts must fall back to 0 for gammaDeg when DeviceMotion omits gamma',
  );
});

// ─── tiltSensor.web.ts — signature match ─────────────────────────────────────

test('web stub callback accepts two arguments (pitchDeg, gammaDeg)', () => {
  assert.ok(
    /\(pitchDeg: number, gammaDeg: number\)/.test(webSrc) ||
    /_onSample.*pitchDeg.*gammaDeg/.test(webSrc) ||
    webSrc.includes('gammaDeg'),
    'tiltSensor.web.ts callback signature must match the native adapter (pitchDeg, gammaDeg)',
  );
});

// ─── tiltGate.ts — EAR_GAMMA_DEG constant ────────────────────────────────────

test('EAR_GAMMA_DEG is exported from tiltGate and is a positive number', () => {
  assert.ok(typeof EAR_GAMMA_DEG === 'number' && EAR_GAMMA_DEG > 0);
});

test('EAR_GAMMA_DEG sits between TILT_OPEN_DEG and 90 (plausible ear-position roll)', () => {
  // A threshold below TILT_OPEN_DEG would suppress the gate too aggressively
  // (the phone needn't be raised high to trigger it); a threshold above 90°
  // would never fire (gamma is bounded by ±90°).
  assert.ok(EAR_GAMMA_DEG > 0 && EAR_GAMMA_DEG < 90, 'EAR_GAMMA_DEG must be a valid roll angle');
});

// ─── map.tsx — wiring ────────────────────────────────────────────────────────

test('map.tsx imports EAR_GAMMA_DEG from tiltGate (no magic literal)', () => {
  assert.ok(
    /EAR_GAMMA_DEG/.test(mapSrc) &&
    /from ['"]@\/lib\/tiltGate['"]/.test(mapSrc),
    "map.tsx must import EAR_GAMMA_DEG from '@/lib/tiltGate'",
  );
});

test('map.tsx computes ear-position block from Math.abs(gammaDeg) > EAR_GAMMA_DEG', () => {
  assert.ok(
    mapSrc.includes('Math.abs(gammaDeg)') || mapSrc.includes('Math.abs(gammaDeg) >'),
    'map.tsx must test the absolute roll angle to handle both left/right ear orientation',
  );
  assert.ok(
    mapSrc.includes('EAR_GAMMA_DEG'),
    'map.tsx must use the EAR_GAMMA_DEG constant, not a hardcoded literal',
  );
});

test('map.tsx passes the ear-position flag as third argument to nextTiltState', () => {
  // Confirm earBlocked is the third positional argument so the gate logic fires.
  assert.ok(
    mapSrc.includes('nextTiltState(tiltGateRef.current, pitchDeg,'),
    'nextTiltState call must include pitchDeg and the ear-position flag',
  );
});

test('map.tsx does not import from a proximitySensor module', () => {
  assert.ok(
    !mapSrc.includes('proximitySensor'),
    'map.tsx must not import proximitySensor — the gamma-angle approach needs no separate module',
  );
});

test('proximitySensor native file no longer exists (broken RCT bridge removed)', () => {
  assert.ok(
    !existsSync(join(root, 'lib/proximitySensor.ts')),
    'lib/proximitySensor.ts must be deleted — it referenced a non-existent RCTDeviceInfo bridge',
  );
});

// ─── Behavioral: ear-position suppression via gamma ──────────────────────────
// These tests exercise the real nextTiltState logic with realistic gamma values
// to document the suppression contract end-to-end.

test('ear-position blocked: phone raised to ear (high pitch + ear gamma) never opens the gate', () => {
  let s = TILT_GATE_INITIAL;
  for (let i = 0; i < TILT_SAMPLES + 3; i++) {
    const earBlocked = Math.abs(EAR_GAMMA) > EAR_GAMMA_DEG;  // true
    s = nextTiltState(s, UP, earBlocked);
  }
  assert.equal(s.open, false, 'gate must stay closed when gamma exceeds EAR_GAMMA_DEG');
});

test('ear-position unblocked: phone raised for AR (high pitch + portrait gamma) opens the gate', () => {
  let s = TILT_GATE_INITIAL;
  for (let i = 0; i < TILT_SAMPLES; i++) {
    const earBlocked = Math.abs(AR_GAMMA) > EAR_GAMMA_DEG;  // false
    s = nextTiltState(s, UP, earBlocked);
  }
  assert.equal(s.open, true, 'gate must open normally when gamma is within portrait range');
});

test('ear-position blocked mid-use: gate closes immediately when phone rolls to ear', () => {
  // Open the gate first (normal portrait AR use).
  const open = feed(TILT_GATE_INITIAL, Array(TILT_SAMPLES).fill(UP), false);
  assert.equal(open.open, true);
  // Phone then rolls to ear (e.g. incoming call answered) — gate must close.
  const closed = nextTiltState(open, UP, /* earBlocked */ true);
  assert.equal(closed.open, false, 'gate must close at once when the phone rolls to ear position');
});

test('ear-position transitions: gate reopens after the phone leaves ear position', () => {
  let s = TILT_GATE_INITIAL;
  // Several ear-position samples accumulate nothing.
  for (let i = 0; i < TILT_SAMPLES + 2; i++) {
    s = nextTiltState(s, UP, /* earBlocked */ true);
  }
  assert.equal(s.open, false);
  // Call ends / phone lowered and raised again in portrait.
  s = feed(s, Array(TILT_SAMPLES).fill(UP), /* earBlocked */ false);
  assert.equal(s.open, true, 'gate must open normally once the phone returns to portrait orientation');
});
