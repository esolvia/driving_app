import test from 'node:test';
import assert from 'node:assert/strict';
import {
  walkBearing,
  arrowRotationDeg,
  metersBetween,
  pickWalkTarget,
  walkDistanceLabel,
  ARRIVE_AT_STEP_M,
} from '../lib/walkArrow';

const NYC = { latitude: 40.7128, longitude: -74.006 };

test('walkBearing cardinal directions', () => {
  assert.ok(Math.abs(walkBearing(NYC, { latitude: 40.72, longitude: -74.006 }) - 0) < 1, 'north');
  assert.ok(Math.abs(walkBearing(NYC, { latitude: 40.7128, longitude: -74.0 }) - 90) < 1, 'east');
  assert.ok(Math.abs(walkBearing(NYC, { latitude: 40.70, longitude: -74.006 }) - 180) < 1, 'south');
  assert.ok(Math.abs(walkBearing(NYC, { latitude: 40.7128, longitude: -74.02 }) - 270) < 1, 'west');
});

test('arrowRotationDeg: facing the target points straight up (0)', () => {
  assert.equal(arrowRotationDeg(90, 90), 0);
});

test('arrowRotationDeg: target to your right is positive, left negative', () => {
  assert.equal(arrowRotationDeg(0, 90), 90);   // facing N, target E → turn right
  assert.equal(arrowRotationDeg(0, 270), -90); // facing N, target W → turn left (short way)
});

test('arrowRotationDeg normalizes across the 0/360 seam the SHORT way', () => {
  assert.equal(arrowRotationDeg(350, 10), 20);  // NOT -340
  assert.equal(arrowRotationDeg(10, 350), -20); // NOT 340
});

test('pickWalkTarget skips steps you are standing on', () => {
  const dest = { latitude: 40.715, longitude: -74.006 };
  const steps = [
    { lat: NYC.latitude, lon: NYC.longitude, instruction: 'Start' }, // 0 m — skip
    { lat: 40.7138, lon: -74.006, instruction: 'Turn left' },        // ~110 m — target
  ];
  const t = pickWalkTarget(steps, NYC, dest, 0);
  assert.ok(t && Math.abs(t.point.latitude - 40.7138) < 1e-9);
  assert.equal(t!.instruction, 'Turn left');
  assert.ok(t!.distanceM > ARRIVE_AT_STEP_M);
});

test('pickWalkTarget falls back to the destination when steps run out', () => {
  const dest = { latitude: 40.715, longitude: -74.006 };
  const t = pickWalkTarget([{ lat: NYC.latitude, lon: NYC.longitude }], NYC, dest, 0);
  assert.ok(t && t.point.latitude === dest.latitude, 'aims at destination');
  assert.equal(t!.instruction, undefined);
  // standing AT the destination → null (you're there)
  assert.equal(pickWalkTarget([], NYC, NYC, 0), null);
});

test('pickWalkTarget respects the nextStepIdx cursor — steps behind you are ignored', () => {
  const dest = { latitude: 40.715, longitude: -74.006 };
  const steps = [
    { lat: 40.7138, lon: -74.006, instruction: 'Behind you' },
    { lat: 40.7148, lon: -74.006, instruction: 'Ahead' },
  ];
  const t = pickWalkTarget(steps, NYC, dest, 1);
  assert.equal(t!.instruction, 'Ahead');
});

// ── pre-announce lookback: cursor advances at 80m, but the arrow must keep
//    pointing at the imminent corner until it's underfoot (#walk-arrow) ──
test('pickWalkTarget aims at the imminent corner the cursor already skipped (8-80m out)', () => {
  // Walker heading north; corner ~55m north; next step beyond it further north.
  const corner = { lat: 40.7133, lon: -74.006, instruction: 'Turn right' };
  const after = { lat: 40.7143, lon: -74.006, instruction: 'Continue' };
  // cursor pre-advanced past the corner (within 80m)
  const t20 = pickWalkTarget([corner, after], { latitude: 40.71312, longitude: -74.006 }, { latitude: 40.72, longitude: -74.006 }, 1); // ~20m before corner
  assert.equal(t20!.instruction, 'Turn right', '20m out: still the corner');
  const t79 = pickWalkTarget([corner, after], { latitude: 40.71259, longitude: -74.006 }, { latitude: 40.72, longitude: -74.006 }, 1); // ~79m before corner
  assert.equal(t79!.instruction, 'Turn right', '79m out: still the corner');
  const t7 = pickWalkTarget([corner, after], { latitude: 40.71324, longitude: -74.006 }, { latitude: 40.72, longitude: -74.006 }, 1); // ~7m — underfoot
  assert.equal(t7!.instruction, 'Continue', '7m out: corner is underfoot, aim past it');
});

test('pickWalkTarget never points BACKWARDS at a corner already rounded', () => {
  // Corner at origin-ish; walker has turned east and walked ~30m past it;
  // next waypoint continues east. Corner is now roughly opposite → skip it.
  const corner = { lat: 40.7128, lon: -74.006, instruction: 'Turn left' };
  const next = { lat: 40.7128, lon: -74.004, instruction: 'Arrive' };
  const walker = { latitude: 40.7128, longitude: -74.00565 }; // ~30m east of corner
  const t = pickWalkTarget([corner, next], walker, { latitude: 40.7128, longitude: -74.004 }, 1);
  assert.equal(t!.instruction, 'Arrive', 'arrow points onward, not back at the corner');
});

test('metersBetween sanity: ~111m per 0.001° latitude', () => {
  const m = metersBetween(NYC, { latitude: NYC.latitude + 0.001, longitude: NYC.longitude });
  assert.ok(m > 100 && m < 122, `got ${m}`);
});

test('walkDistanceLabel: feet under ~900ft, miles above, floors at 10 ft', () => {
  assert.equal(walkDistanceLabel(30), '100 ft');
  assert.match(walkDistanceLabel(2000), /mi$/);
  assert.equal(walkDistanceLabel(1), '10 ft');
});
