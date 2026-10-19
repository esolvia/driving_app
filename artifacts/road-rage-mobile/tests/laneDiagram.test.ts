/**
 * Unit tests for the LaneDiagram / lane-guidance system.
 *
 * All constants and helpers are imported from the production module
 * `lib/laneGuidance.ts` so that a regression in the source is caught here
 * rather than being masked by duplicated test-side values.
 *
 * Three distinct concerns are covered:
 *
 *  1. Lane colour selection — laneColor() maps isRecommended to the correct
 *     brand token exported from lib/laneGuidance.
 *  2. shouldShowLaneDiagram — the boolean gate that decides whether the
 *     diagram strip is visible at all (mirrors NavigationHUD.tsx).
 *  3. tryFireLaneGuidance — the Set-based deduplication guard (mirrors
 *     map.tsx laneGuidanceFiredRef logic) that ensures the lane_guidance
 *     event fires exactly once per step, resets between trips, and stays
 *     silent when there is no lane data or the driver is out of range.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LANE_DIAGRAM_METERS,
  RAGE_ORANGE,
  DIMMED,
  laneColor,
  laneCountLabel,
  shouldShowLaneDiagram,
  tryFireLaneGuidance,
} from '../lib/laneGuidance';
import type { LaneInfo } from '../lib/nav';

// ─── 1. Constant sanity — the values below are the contract ──────────────────

test('LANE_DIAGRAM_METERS is exactly 482 (0.3 miles)', () => {
  assert.strictEqual(LANE_DIAGRAM_METERS, 482);
});

test('RAGE_ORANGE is #f59e0b', () => {
  assert.strictEqual(RAGE_ORANGE, '#f59e0b');
});

test('DIMMED is #4a4a4a', () => {
  assert.strictEqual(DIMMED, '#4a4a4a');
});

// ─── 2. laneColor — colour selection per lane ─────────────────────────────────

test('recommended lane returns RAGE_ORANGE', () => {
  assert.strictEqual(laneColor(true), RAGE_ORANGE);
});

test('non-recommended lane returns DIMMED', () => {
  assert.strictEqual(laneColor(false), DIMMED);
});

test('laneColor result differs for recommended vs non-recommended', () => {
  assert.notStrictEqual(laneColor(true), laneColor(false));
});

// ─── 3. Lane rendering shape (count + colour per lane) ───────────────────────

test('one colour entry per lane — 3-lane step', () => {
  const lanes: LaneInfo[] = [
    { indications: ['left'],     isRecommended: false },
    { indications: ['straight'], isRecommended: true  },
    { indications: ['right'],    isRecommended: false },
  ];
  const colors = lanes.map((l) => laneColor(l.isRecommended));
  assert.strictEqual(colors.length, 3);
  assert.strictEqual(colors[0], DIMMED,      'left lane → dimmed');
  assert.strictEqual(colors[1], RAGE_ORANGE, 'straight (recommended) → orange');
  assert.strictEqual(colors[2], DIMMED,      'right lane → dimmed');
});

test('one colour entry per lane — 5-lane step', () => {
  const lanes: LaneInfo[] = Array.from({ length: 5 }, (_, i) => ({
    indications: ['straight'],
    isRecommended: i === 2,
  }));
  const colors = lanes.map((l) => laneColor(l.isRecommended));
  assert.strictEqual(colors.length, 5);
  assert.ok(colors.every((c, i) => c === (i === 2 ? RAGE_ORANGE : DIMMED)));
});

test('all-recommended lanes are all RAGE_ORANGE', () => {
  const lanes: LaneInfo[] = [
    { indications: ['straight'], isRecommended: true },
    { indications: ['straight'], isRecommended: true },
  ];
  assert.ok(lanes.every((l) => laneColor(l.isRecommended) === RAGE_ORANGE));
});

test('all-non-recommended lanes are all DIMMED', () => {
  const lanes: LaneInfo[] = [
    { indications: ['left'],  isRecommended: false },
    { indications: ['right'], isRecommended: false },
  ];
  assert.ok(lanes.every((l) => laneColor(l.isRecommended) === DIMMED));
});

// ─── 4. shouldShowLaneDiagram — visibility gate ───────────────────────────────

test('visible when lanes present and distance = 482 m (at threshold)', () => {
  const lanes: LaneInfo[] = [{ indications: ['straight'], isRecommended: true }];
  assert.strictEqual(shouldShowLaneDiagram(lanes, LANE_DIAGRAM_METERS), true);
});

test('visible when distance is well within threshold', () => {
  const lanes: LaneInfo[] = [{ indications: ['straight'], isRecommended: true }];
  assert.strictEqual(shouldShowLaneDiagram(lanes, 100), true);
});

test('hidden when distance is 483 m (one metre past threshold)', () => {
  const lanes: LaneInfo[] = [{ indications: ['straight'], isRecommended: true }];
  assert.strictEqual(shouldShowLaneDiagram(lanes, LANE_DIAGRAM_METERS + 1), false);
});

test('hidden when distance is 1000 m (far away)', () => {
  const lanes: LaneInfo[] = [{ indications: ['straight'], isRecommended: true }];
  assert.strictEqual(shouldShowLaneDiagram(lanes, 1000), false);
});

test('hidden when lanes is undefined', () => {
  assert.strictEqual(shouldShowLaneDiagram(undefined, 0), false);
});

test('hidden when lanes array is empty even within range', () => {
  assert.strictEqual(shouldShowLaneDiagram([], 100), false);
});

test('visible at distance 0 m (driver right at the maneuver)', () => {
  const lanes: LaneInfo[] = [{ indications: ['left'], isRecommended: true }];
  assert.strictEqual(shouldShowLaneDiagram(lanes, 0), true);
});

// ─── 5. Fade-out / hide after turn completes ─────────────────────────────────
//
// After nextStepIdx advances, the lanes prop for the new step is typically
// undefined until route data is re-evaluated. shouldShowLaneDiagram returning
// false causes LaneDiagram to receive undefined/empty lanes and return null,
// triggering the FadeOut animation.

test('hidden when lanes becomes undefined after turn completes', () => {
  assert.strictEqual(
    shouldShowLaneDiagram(undefined, 50),
    false,
    'diagram must hide once lanes becomes undefined',
  );
});

test('hidden when lanes becomes empty after turn completes', () => {
  assert.strictEqual(
    shouldShowLaneDiagram([], 50),
    false,
    'diagram must hide once lanes becomes empty',
  );
});

test('transition: visible approaching → hidden once past the step', () => {
  const lanes: LaneInfo[] = [{ indications: ['right'], isRecommended: true }];
  assert.strictEqual(shouldShowLaneDiagram(lanes, 300),                    true,  'visible at 300 m');
  assert.strictEqual(shouldShowLaneDiagram(lanes, LANE_DIAGRAM_METERS),    true,  'visible at 482 m');
  assert.strictEqual(shouldShowLaneDiagram(lanes, LANE_DIAGRAM_METERS + 1),false, 'hidden at 483 m');
});

// ─── 6. tryFireLaneGuidance — event deduplication ────────────────────────────

test('fires on first approach to a step with lanes', () => {
  const fired = new Set<number>();
  assert.strictEqual(tryFireLaneGuidance(0, true, 200, fired), true);
  assert.ok(fired.has(0), 'step 0 must be recorded');
});

test('does NOT fire again on subsequent calls for the same step', () => {
  const fired = new Set<number>();
  tryFireLaneGuidance(0, true, 200, fired);           // first — fires
  assert.strictEqual(tryFireLaneGuidance(0, true, 180, fired), false, 'second call must be suppressed');
  assert.strictEqual(tryFireLaneGuidance(0, true,  50, fired), false, 'third call must be suppressed');
});

test('fires independently for each distinct step index', () => {
  const fired = new Set<number>();
  assert.strictEqual(tryFireLaneGuidance(0, true, 100, fired), true, 'step 0');
  assert.strictEqual(tryFireLaneGuidance(1, true, 100, fired), true, 'step 1');
  assert.strictEqual(tryFireLaneGuidance(2, true, 100, fired), true, 'step 2');
  assert.strictEqual(fired.size, 3);
});

test('does NOT fire when the step has no lanes', () => {
  const fired = new Set<number>();
  assert.strictEqual(tryFireLaneGuidance(0, false, 100, fired), false);
  assert.strictEqual(fired.size, 0);
});

test('does NOT fire at exactly LANE_DIAGRAM_METERS (map.tsx uses strict <)', () => {
  const fired = new Set<number>();
  assert.strictEqual(tryFireLaneGuidance(0, true, LANE_DIAGRAM_METERS, fired), false,
    'must not fire at exactly 482 m — boundary is strict less-than');
});

test('does NOT fire beyond LANE_DIAGRAM_METERS', () => {
  const fired = new Set<number>();
  assert.strictEqual(tryFireLaneGuidance(0, true, 600, fired), false);
  assert.strictEqual(fired.size, 0);
});

test('fires at 481 m — just inside the strict threshold', () => {
  const fired = new Set<number>();
  assert.strictEqual(tryFireLaneGuidance(0, true, LANE_DIAGRAM_METERS - 1, fired), true);
});

test('clearing firedSet between trips resets deduplication', () => {
  const fired = new Set<number>();
  tryFireLaneGuidance(0, true, 100, fired);   // trip 1
  assert.ok(fired.has(0));

  fired.clear();                               // new trip (mirrors .clear() in map.tsx)
  assert.strictEqual(fired.size, 0);

  assert.strictEqual(tryFireLaneGuidance(0, true, 100, fired), true,
    'step 0 must fire again on a fresh trip');
});

test('firedSet state is isolated — firing step N does not affect step M', () => {
  const fired = new Set<number>();
  tryFireLaneGuidance(3, true, 100, fired);
  // step 5 has not been visited yet
  assert.strictEqual(fired.has(5), false);
  assert.strictEqual(tryFireLaneGuidance(5, true, 100, fired), true);
});

// ─── 7. laneCountLabel — label reflects exact lane count ─────────────────────

test('1-lane step → singular "1 LANE"', () => {
  const lanes: LaneInfo[] = [{ indications: ['straight'], isRecommended: true }];
  assert.strictEqual(laneCountLabel(lanes), '1 LANE');
});

test('0-lane edge case → plural "0 LANES"', () => {
  const lanes: LaneInfo[] = [];
  assert.strictEqual(laneCountLabel(lanes), '0 LANES');
});

test('2-lane step → "2 LANES"', () => {
  const lanes: LaneInfo[] = [
    { indications: ['left'],     isRecommended: false },
    { indications: ['straight'], isRecommended: true  },
  ];
  assert.strictEqual(laneCountLabel(lanes), '2 LANES');
});

test('3-lane step → "3 LANES"', () => {
  const lanes: LaneInfo[] = Array.from({ length: 3 }, () => ({
    indications: ['straight'],
    isRecommended: true,
  }));
  assert.strictEqual(laneCountLabel(lanes), '3 LANES');
});

test('5-lane step → "5 LANES"', () => {
  const lanes: LaneInfo[] = Array.from({ length: 5 }, () => ({
    indications: ['straight'],
    isRecommended: false,
  }));
  assert.strictEqual(laneCountLabel(lanes), '5 LANES');
});

test('6-lane step (max realistic) → "6 LANES"', () => {
  const lanes: LaneInfo[] = Array.from({ length: 6 }, (_, i) => ({
    indications: ['straight'],
    isRecommended: i === 3,
  }));
  assert.strictEqual(laneCountLabel(lanes), '6 LANES');
});

test('label updates when lanes prop changes from 2 to 4 (simulates step change)', () => {
  const step1: LaneInfo[] = Array.from({ length: 2 }, () => ({
    indications: ['straight'],
    isRecommended: true,
  }));
  const step2: LaneInfo[] = Array.from({ length: 4 }, () => ({
    indications: ['straight'],
    isRecommended: false,
  }));
  assert.strictEqual(laneCountLabel(step1), '2 LANES', 'step 1: 2 lanes');
  assert.strictEqual(laneCountLabel(step2), '4 LANES', 'step 2: 4 lanes');
});

test('label updates when lanes prop changes from 3 to 1 (step with fewer lanes)', () => {
  const step1: LaneInfo[] = Array.from({ length: 3 }, () => ({
    indications: ['straight'],
    isRecommended: false,
  }));
  const step2: LaneInfo[] = [{ indications: ['right'], isRecommended: true }];
  assert.strictEqual(laneCountLabel(step1), '3 LANES', 'step 1: 3 lanes');
  assert.strictEqual(laneCountLabel(step2), '1 LANE',  'step 2: 1 lane');
});

test('count is derived from lanes.length, not a hard-coded value', () => {
  // Vary the array length and confirm the label always tracks it exactly.
  for (const n of [1, 2, 3, 4, 5, 6]) {
    const lanes: LaneInfo[] = Array.from({ length: n }, () => ({
      indications: ['straight'],
      isRecommended: n % 2 === 0,
    }));
    const label = laneCountLabel(lanes);
    const expectedWord = n === 1 ? 'LANE' : 'LANES';
    assert.strictEqual(
      label,
      `${n} ${expectedWord}`,
      `n=${n}: expected "${n} ${expectedWord}", got "${label}"`,
    );
  }
});
