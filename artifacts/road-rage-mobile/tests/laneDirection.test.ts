/**
 * Unit tests for the recommendedDirection helper in laneGuidance.ts.
 *
 * The helper decides which short hint to show in the LaneDiagram lane-count
 * label: 'STAY STRAIGHT', 'STAY RIGHT', 'STAY LEFT', or 'CHOOSE YOUR LANE'.
 *
 * Critical regression: the old ordering (right > left > straight) would fire
 * 'STAY RIGHT' when a recommended lane carried ['straight', 'right'], which is
 * wrong — a lane valid for going straight should always produce 'STAY STRAIGHT'.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recommendedDirection } from '../lib/laneGuidance';
import type { LaneInfo } from '../lib/nav';

// ── helpers ──────────────────────────────────────────────────────────────────

function lane(indications: string[], isRecommended: boolean): LaneInfo {
  return { indications, isRecommended };
}

// ── no recommended lanes ─────────────────────────────────────────────────────

test('no lanes at all → CHOOSE YOUR LANE', () => {
  assert.strictEqual(recommendedDirection([]), 'CHOOSE YOUR LANE');
});

test('all lanes not recommended → CHOOSE YOUR LANE', () => {
  const lanes = [
    lane(['straight'], false),
    lane(['right'], false),
  ];
  assert.strictEqual(recommendedDirection(lanes), 'CHOOSE YOUR LANE');
});

test('mix of recommended and non-recommended, only non-recommended have indications → CHOOSE YOUR LANE', () => {
  const lanes = [
    lane(['right'], false),
    lane([], true),        // recommended but no indications
  ];
  assert.strictEqual(recommendedDirection(lanes), 'CHOOSE YOUR LANE');
});

// ── all-straight recommended lanes ───────────────────────────────────────────

test('single recommended lane with straight → STAY STRAIGHT', () => {
  const lanes = [
    lane(['straight'], true),
    lane(['right'], false),
  ];
  assert.strictEqual(recommendedDirection(lanes), 'STAY STRAIGHT');
});

test('two recommended lanes both straight → STAY STRAIGHT', () => {
  const lanes = [
    lane(['straight'], true),
    lane(['straight'], true),
  ];
  assert.strictEqual(recommendedDirection(lanes), 'STAY STRAIGHT');
});

// ── right-bearing recommended (no straight) ───────────────────────────────────

test('single recommended lane with right only → STAY RIGHT', () => {
  const lanes = [
    lane(['right'], true),
    lane(['straight'], false),
  ];
  assert.strictEqual(recommendedDirection(lanes), 'STAY RIGHT');
});

test('single recommended lane with slight right → BEAR RIGHT', () => {
  const lanes = [
    lane(['slight right'], true),
  ];
  assert.strictEqual(recommendedDirection(lanes), 'BEAR RIGHT');
});

test('single recommended lane with sharp right → SHARP RIGHT', () => {
  const lanes = [
    lane(['sharp right'], true),
  ];
  assert.strictEqual(recommendedDirection(lanes), 'SHARP RIGHT');
});

// ── left-bearing recommended (no straight) ────────────────────────────────────

test('single recommended lane with left only → STAY LEFT', () => {
  const lanes = [
    lane(['straight'], false),
    lane(['left'], true),
  ];
  assert.strictEqual(recommendedDirection(lanes), 'STAY LEFT');
});

test('single recommended lane with slight left → BEAR LEFT', () => {
  const lanes = [
    lane(['slight left'], true),
  ];
  assert.strictEqual(recommendedDirection(lanes), 'BEAR LEFT');
});

test('single recommended lane with sharp left → SHARP LEFT', () => {
  const lanes = [
    lane(['sharp left'], true),
  ];
  assert.strictEqual(recommendedDirection(lanes), 'SHARP LEFT');
});

// ── mixed straight+right: the regression case ─────────────────────────────────

test('recommended lane with [straight, right] → STAY STRAIGHT (not STAY RIGHT)', () => {
  // This is the bug the fix addresses. The old code checked for 'right' first
  // and returned 'STAY RIGHT', even though the lane supports going straight.
  const lanes = [
    lane(['straight', 'right'], true),
  ];
  assert.strictEqual(recommendedDirection(lanes), 'STAY STRAIGHT');
});

test('recommended lane with [right, straight] (reversed order) → STAY STRAIGHT', () => {
  const lanes = [
    lane(['right', 'straight'], true),
  ];
  assert.strictEqual(recommendedDirection(lanes), 'STAY STRAIGHT');
});

test('recommended lane with [straight, left] → STAY STRAIGHT (not STAY LEFT)', () => {
  const lanes = [
    lane(['straight', 'left'], true),
  ];
  assert.strictEqual(recommendedDirection(lanes), 'STAY STRAIGHT');
});

// ── multiple recommended lanes with mixed indications ────────────────────────

test('two recommended lanes: straight and right → STAY STRAIGHT', () => {
  // Both are valid but straight is present, so hint is STAY STRAIGHT.
  const lanes = [
    lane(['straight'], true),
    lane(['right'], true),
  ];
  assert.strictEqual(recommendedDirection(lanes), 'STAY STRAIGHT');
});

test('two recommended lanes: left and right (no straight) → STAY RIGHT', () => {
  // No straight present; right takes priority over left.
  const lanes = [
    lane(['right'], true),
    lane(['left'], true),
  ];
  assert.strictEqual(recommendedDirection(lanes), 'STAY RIGHT');
});

test('two recommended lanes: straight and left → STAY STRAIGHT', () => {
  const lanes = [
    lane(['straight'], true),
    lane(['left'], true),
  ];
  assert.strictEqual(recommendedDirection(lanes), 'STAY STRAIGHT');
});

// ── indications are case-insensitive ─────────────────────────────────────────

test('indications with mixed case are handled correctly → STAY STRAIGHT', () => {
  const lanes = [
    lane(['Straight'], true),
  ];
  assert.strictEqual(recommendedDirection(lanes), 'STAY STRAIGHT');
});

test('indications with mixed case RIGHT → STAY RIGHT', () => {
  const lanes = [
    lane(['RIGHT'], true),
  ];
  assert.strictEqual(recommendedDirection(lanes), 'STAY RIGHT');
});
