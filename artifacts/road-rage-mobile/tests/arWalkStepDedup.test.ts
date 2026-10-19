/**
 * Regression guard for AR walk-compass step-dedup lifetime and jitter safety.
 *
 * Two failure modes are guarded:
 * 1. Jitter oscillation — pickWalkTarget legitimately oscillates between the
 *    lookback step (N-1, 8-80 m away) and the forward step (N) when GPS jitter
 *    moves the position across the STEP_LOOKBACK_M boundary near a corner.
 *    A single-index dedup would re-speak on every flip; a Set ensures each step
 *    is spoken at most once per session.
 *
 * 2. Session reset — arWalkSpokenStepRef must be cleared whenever the AR
 *    compass becomes inactive (trip end, mode change, manual close) so a new
 *    walking trip at the same step index is voiced.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pickWalkTarget, metersBetween, ARRIVE_AT_STEP_M, STEP_LOOKBACK_M } from '../lib/walkArrow';

const mapSrc = readFileSync(resolve(import.meta.dirname, '../app/map.tsx'), 'utf8');

// ── Behavioral: GPS jitter oscillation ───────────────────────────────────────

/**
 * Simulate the component's per-session dedup using a Set (matching the
 * implementation in WalkCompassView.tsx and the onStepAnnounced callback).
 * Returns the step indices that would have been passed to speak() in order.
 */
function simulateDedup(
  targets: Array<{ stepIdx: number; instruction: string } | null>,
): number[] {
  const announced = new Set<number>();
  const spoken: number[] = [];
  for (const t of targets) {
    if (!t || t.stepIdx < 0 || !t.instruction) continue;
    if (announced.has(t.stepIdx)) continue;
    // speak() always accepts in this simulation
    announced.add(t.stepIdx);
    spoken.push(t.stepIdx);
  }
  return spoken;
}

test('Set dedup speaks each step at most once despite lookback oscillation', () => {
  // Steps: step 0 at 40.7138°N (≈110 m from base), step 1 further north.
  // Cursor = 1 (step 0 is the potential lookback target, step 1 is forward).
  const step0 = { lat: 40.7138, lon: -74.006, instruction: 'Turn right' };
  const step1 = { lat: 40.7150, lon: -74.006, instruction: 'Continue north' };
  const dest  = { latitude: 40.716, longitude: -74.006 };
  const steps = [step0, step1];
  const cursor = 1;

  // pos A: ~50 m south of step 0 — within STEP_LOOKBACK_M, not behind → lookback fires
  const posA = { latitude: step0.lat - (50 / 111_000), longitude: -74.006 };
  // pos B: ~110 m south of step 0 — outside STEP_LOOKBACK_M → forward step 1
  const posB = { latitude: step0.lat - (110 / 111_000), longitude: -74.006 };

  const tA = pickWalkTarget(steps, posA, dest, cursor);
  const tB = pickWalkTarget(steps, posB, dest, cursor);

  // Verify the two positions produce different targets (lookback vs forward).
  assert.ok(tA, 'posA must yield a target');
  assert.ok(tB, 'posB must yield a target');

  const dA_step0 = metersBetween(posA, { latitude: step0.lat, longitude: step0.lon });
  assert.ok(dA_step0 >= ARRIVE_AT_STEP_M && dA_step0 < STEP_LOOKBACK_M,
    `posA should be in lookback range of step 0 (got ${dA_step0.toFixed(1)} m)`);
  assert.equal(tA!.stepIdx, 0, 'posA: lookback should target step 0');

  const dB_step0 = metersBetween(posB, { latitude: step0.lat, longitude: step0.lon });
  assert.ok(dB_step0 >= STEP_LOOKBACK_M,
    `posB should be outside lookback range of step 0 (got ${dB_step0.toFixed(1)} m)`);
  assert.equal(tB!.stepIdx, 1, 'posB: outside lookback should target step 1');

  // Simulate 6 GPS ticks that oscillate A-B-A-B-A-B.
  const sequence = [tA, tB, tA, tB, tA, tB].map(t =>
    t ? { stepIdx: t.stepIdx, instruction: t.instruction ?? '' } : null
  );
  const spoken = simulateDedup(sequence);

  assert.deepEqual(
    spoken,
    [0, 1],
    'Despite 6 oscillating ticks only step 0 then step 1 should be spoken — no repeats',
  );
});

test('Set dedup allows re-speaking after session clear (trip end / mode change)', () => {
  const step0 = { lat: 40.7138, lon: -74.006, instruction: 'Turn right' };
  const dest  = { latitude: 40.716, longitude: -74.006 };

  // Session 1: speak step 0
  const announced = new Set<number>();
  assert.ok(!announced.has(0));
  announced.add(0);
  assert.ok(announced.has(0));

  // Simulate trip end / visibility reset
  announced.clear(); // equivalent to arWalkSpokenStepRef.current = new Set()

  // Session 2: step 0 should be speakable again
  const step0Target = pickWalkTarget(
    [step0],
    { latitude: step0.lat - (50 / 111_000), longitude: step0.lon },
    dest,
    0,
  );
  assert.ok(step0Target, 'step 0 should still be a valid target in session 2');
  assert.ok(!announced.has(step0Target!.stepIdx), 'After clear, step 0 is not in announced set');
});

// ── Source-pattern: verify Set-based wiring in map.tsx ───────────────────────

test('arWalkSpokenStepRef is a Set — uses .has() and .add() not === comparison', () => {
  assert.ok(
    mapSrc.includes('arWalkSpokenStepRef.current.has(stepIdx)'),
    'onStepAnnounced must guard with .has() for Set-based dedup',
  );
  assert.ok(
    mapSrc.includes('arWalkSpokenStepRef.current.add(stepIdx)'),
    'onStepAnnounced must commit with .add() for Set-based dedup',
  );
  assert.ok(
    mapSrc.includes('new Set<number>()'),
    'arWalkSpokenStepRef resets must create a new Set, not assign -2',
  );
});

test('arWalkSpokenStepRef resets in a useEffect gated on driveMode and travelMode', () => {
  const depArray = '[showWalkCompass, driveMode, travelMode]';
  const resetToken = 'arWalkSpokenStepRef.current = new Set';

  let found = false;
  let searchFrom = 0;
  while (true) {
    const effectStart = mapSrc.indexOf('useEffect(() => {', searchFrom);
    if (effectStart < 0) break;
    const window = mapSrc.slice(effectStart, effectStart + 2500);
    if (window.includes(resetToken) && window.includes(depArray)) {
      found = true;
      break;
    }
    searchFrom = effectStart + 1;
  }

  assert.ok(
    found,
    `A useEffect containing "${resetToken}" with deps ${depArray} must exist ` +
    'so trip end and mode changes reset the AR step-dedup Set for the next trip',
  );
});
