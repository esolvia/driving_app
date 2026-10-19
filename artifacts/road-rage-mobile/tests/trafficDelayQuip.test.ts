/**
 * Tests for the traffic-delay companion quip (#heavy-traffic).
 *
 * Covers:
 *  - Structural: prevEtaTrafficDelaySecondsRef is declared and seeded correctly
 *  - Structural: the quip check uses a per-tick delta (newDelay - prev), not
 *    an absolute threshold against the last quip level
 *  - Structural: the baseline is updated after every tick (quip or not)
 *  - Structural: the ref is reset in stopDrive, sim-trip start, and GPS-trip start
 *  - Logic: a ≥5-min increase fires a quip
 *  - Logic: a <5-min increase from an already-delayed route does NOT fire
 *  - Logic: consecutive small increases never accumulate into a quip
 *  - Logic: a second ≥5-min increase fires a second quip
 *  - Logic: a decrease (traffic clearing) does not fire a quip
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const mapSrc = readFileSync(join(ROOT, 'app/map.tsx'), 'utf8');

// ─── Structural tests (source-pattern) ───────────────────────────────────────

describe('traffic-delay quip — structural checks', () => {
  test('prevEtaTrafficDelaySecondsRef is declared as a useRef', () => {
    assert.ok(
      mapSrc.includes('prevEtaTrafficDelaySecondsRef = useRef<number>(0)'),
      'Expected prevEtaTrafficDelaySecondsRef to be declared as useRef<number>(0)',
    );
  });

  test('seed-HUD effect also seeds prevEtaTrafficDelaySecondsRef', () => {
    // The seed effect must assign the seeded value to the ref so the first
    // ETA refresh compares against the route's built-in delay, not zero.
    assert.ok(
      mapSrc.includes('prevEtaTrafficDelaySecondsRef.current = seeded'),
      'Expected the seed-HUD effect to write seeded to prevEtaTrafficDelaySecondsRef.current',
    );
  });

  test('quip fires on per-tick delta, not absolute level', () => {
    // The correct guard is newDelaySeconds - prevEtaTrafficDelaySecondsRef.current >= threshold.
    // An absolute check (newDelaySeconds >= threshold) would wrongly fire when
    // the route is already delayed by ≥5 min and traffic does not worsen.
    assert.ok(
      mapSrc.includes('newDelaySeconds - prevEtaTrafficDelaySecondsRef.current >= TRAFFIC_QUIP_THRESHOLD_S'),
      'Expected quip guard to compare newDelaySeconds - prevEtaTrafficDelaySecondsRef.current >= TRAFFIC_QUIP_THRESHOLD_S',
    );
  });

  test('baseline is updated after every tick regardless of whether a quip fired', () => {
    // prevEtaTrafficDelaySecondsRef.current = newDelaySeconds must appear AFTER
    // the quip block so consecutive <5-min increases never accumulate.
    const quipIdx = mapSrc.indexOf('newDelaySeconds - prevEtaTrafficDelaySecondsRef.current >= TRAFFIC_QUIP_THRESHOLD_S');
    const updateIdx = mapSrc.indexOf('prevEtaTrafficDelaySecondsRef.current = newDelaySeconds');
    assert.ok(quipIdx !== -1, 'Could not find quip check in map.tsx');
    assert.ok(updateIdx !== -1, 'Could not find baseline update in map.tsx');
    assert.ok(
      updateIdx > quipIdx,
      'Baseline update must appear after the quip check so it runs on every tick',
    );
  });

  test('prevEtaTrafficDelaySecondsRef is reset in stopDrive', () => {
    // stopDrive body — verified by looking for the reset alongside the other
    // per-trip counters (laneIgnoreCountRef, stepPreviewFiredRef etc.).
    const stopDriveBlock = (() => {
      // Locate the stopDrive function body (begins after its const declaration)
      const stopDriveIdx = mapSrc.indexOf('const stopDrive');
      assert.ok(stopDriveIdx !== -1, 'Could not find stopDrive in map.tsx');
      // The callback is large and grows as teardown duties are added. Bound it
      // by the ref declaration that follows instead of a brittle char count.
      const stopDriveEnd = mapSrc.indexOf('const stopDriveOnUnmountRef', stopDriveIdx);
      assert.ok(stopDriveEnd !== -1, 'Could not find the end of stopDrive in map.tsx');
      return mapSrc.slice(stopDriveIdx, stopDriveEnd);
    })();
    assert.ok(
      stopDriveBlock.includes('prevEtaTrafficDelaySecondsRef.current = 0'),
      'Expected prevEtaTrafficDelaySecondsRef.current = 0 inside the stopDrive body',
    );
  });

  test('prevEtaTrafficDelaySecondsRef is reset at both trip-start sites', () => {
    // Both the sim-trip start and the GPS-trip start must reset the ref so
    // that a new trip always begins comparing from zero (the seed effect then
    // immediately writes the route delay).
    const resets = [...mapSrc.matchAll(/prevEtaTrafficDelaySecondsRef\.current = 0/g)];
    // Expect at least 3 resets: ETA cleanup, stopDrive, sim-start, GPS-start
    assert.ok(
      resets.length >= 3,
      `Expected at least 3 resets of prevEtaTrafficDelaySecondsRef.current to 0, found ${resets.length}`,
    );
  });

  test('TRAFFIC_QUIP_THRESHOLD_S is set to 300 (5 minutes)', () => {
    assert.ok(
      mapSrc.includes('TRAFFIC_QUIP_THRESHOLD_S = 300'),
      'Expected TRAFFIC_QUIP_THRESHOLD_S = 300 in the ETA refresh block',
    );
  });

  test('quip event is road_rage_traffic', () => {
    assert.ok(
      mapSrc.includes("'road_rage_traffic'"),
      "Expected fireEventRef to use 'road_rage_traffic'",
    );
  });
});

// ─── Logic tests (pure arithmetic — no React needed) ─────────────────────────

/**
 * Simulates the quip-firing decision for one ETA refresh tick.
 * Returns true if a quip would fire for the given (prev, newDelay) pair.
 */
function wouldFireQuip(prevDelayS: number, newDelayS: number): boolean {
  const TRAFFIC_QUIP_THRESHOLD_S = 300;
  return newDelayS - prevDelayS >= TRAFFIC_QUIP_THRESHOLD_S;
}

/**
 * Simulates multiple refresh ticks and returns the indices of ticks that
 * fired a quip (0-based). The baseline advances after every tick.
 */
function simulateTicks(seedDelayS: number, tickDelaysS: number[]): number[] {
  let prev = seedDelayS;
  const fired: number[] = [];
  for (let i = 0; i < tickDelaysS.length; i++) {
    if (wouldFireQuip(prev, tickDelaysS[i]!)) fired.push(i);
    prev = tickDelaysS[i]!; // baseline always advances
  }
  return fired;
}

describe('traffic-delay quip — firing logic', () => {
  test('fires when delay increases by exactly 5 min from zero baseline', () => {
    assert.ok(wouldFireQuip(0, 300), 'Expected quip to fire when delay goes 0→300 s');
  });

  test('fires when delay increases by more than 5 min', () => {
    assert.ok(wouldFireQuip(0, 600), '0→600 s should fire');
    assert.ok(wouldFireQuip(120, 480), '120→480 s (increase=360) should fire');
  });

  test('does NOT fire when increase is less than 5 min', () => {
    assert.ok(!wouldFireQuip(0, 299), '0→299 s should not fire');
    assert.ok(!wouldFireQuip(240, 479), '240→479 s (increase=239) should not fire');
  });

  test('does NOT fire on a route already delayed ≥5 min when traffic stays flat', () => {
    // Seed = 360 s (6 min built-in delay). First refresh returns same delay.
    // The old (broken) absolute check would have fired here; the delta check must not.
    assert.ok(!wouldFireQuip(360, 360), 'No-change refresh must not fire even if delay ≥ threshold');
    assert.ok(!wouldFireQuip(600, 600), 'Flat refresh at 600 s must not fire');
  });

  test('does NOT fire when traffic clears (delay decreases)', () => {
    assert.ok(!wouldFireQuip(600, 300), 'A decrease must not fire a quip');
    assert.ok(!wouldFireQuip(300, 0), 'Traffic clearing to 0 must not fire');
  });

  test('consecutive <5-min increases never accumulate into a quip', () => {
    // Four +4-min ticks: 0→240→480→720→960.
    // Old broken logic: quip fires at 300 s absolute (first time past threshold).
    // Correct delta logic: no single tick exceeds 300 s increase, so no quip.
    const fired = simulateTicks(0, [240, 480, 720, 960]);
    assert.deepEqual(fired, [], `Expected no quips from four +240 s ticks, got ticks: ${fired}`);
  });

  test('a second ≥5-min increase fires a second quip', () => {
    // 0 → 360 s (fires) → 360 s flat → 660 s (fires again, increase=300)
    const fired = simulateTicks(0, [360, 360, 660]);
    assert.deepEqual(fired, [0, 2], `Expected quips on ticks 0 and 2, got: ${fired}`);
  });

  test('only one quip when a big jam hits all at once', () => {
    // Seed = 60 s. Single tick shoots to 600 s. Only one quip should fire.
    const fired = simulateTicks(60, [600]);
    assert.deepEqual(fired, [0], `Expected exactly one quip on tick 0, got: ${fired}`);
  });

  test('route already delayed 4 min — first refresh adding 5 min fires correctly', () => {
    // Seed = 240 s (4 min built-in). Refresh → 540 s (increase = 300 s). Should fire.
    const fired = simulateTicks(240, [540]);
    assert.deepEqual(fired, [0], 'Expected quip to fire when 4-min seeded route gains 5 more min');
  });

  test('route already delayed 6 min — first refresh adding 4 min does NOT fire', () => {
    // Seed = 360 s. Refresh → 600 s (increase = 240 s). Must not fire.
    const fired = simulateTicks(360, [600]);
    assert.deepEqual(fired, [], 'Expected no quip when already-delayed route gains only 4 min');
  });

  test('reset to 0 means new trip fires correctly at ≥5 min on first tick', () => {
    // After reset (prev=0), a tick with 300 s delay fires.
    const fired = simulateTicks(0, [300]);
    assert.deepEqual(fired, [0], 'Post-reset: first tick at 300 s must fire a quip');
  });
});
