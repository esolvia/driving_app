/**
 * Tests for the avatar frame-rate adaptive quality controller (#36).
 * Verifies that the tier-stepping logic fires under CPU pressure and
 * recovers when frames are consistently fast — so it never silently
 * runs at full CPU speed under any load.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

// ---------- Pure re-implementation of the adaptive quality state machine ----------
// (mirrors the logic in artifacts/api-server/src/routes/avatar/liveavatar.ts)

const QUALITY = [
  { maxW: 360, frameMs: 1000 / 24 }, // tier 0 — 24 fps
  { maxW: 240, frameMs: 1000 / 15 }, // tier 1 — 15 fps
  { maxW: 180, frameMs: 1000 / 10 }, // tier 2 — 10 fps
] as const;

const SLOW_TRIGGER = 6;  // step down after N consecutive over-budget frames
const FAST_TRIGGER = 60; // recover after N consecutive fast frames

interface QualityState {
  qLevel: number;
  maxW: number;
  frameMs: number;
  slowStreak: number;
  fastStreak: number;
}

function makeState(): QualityState {
  return { qLevel: 0, maxW: QUALITY[0].maxW, frameMs: QUALITY[0].frameMs, slowStreak: 0, fastStreak: 0 };
}

/** Simulate one frame with the given elapsed processing time. */
function tick(s: QualityState, elapsed: number): void {
  if (elapsed > s.frameMs) {
    s.slowStreak++;
    s.fastStreak = 0;
    if (s.slowStreak >= SLOW_TRIGGER && s.qLevel < QUALITY.length - 1) {
      s.qLevel++;
      s.maxW = QUALITY[s.qLevel].maxW;
      s.frameMs = QUALITY[s.qLevel].frameMs;
      s.slowStreak = 0;
    }
  } else {
    s.fastStreak++;
    s.slowStreak = 0;
    if (s.fastStreak >= FAST_TRIGGER && s.qLevel > 0) {
      s.qLevel--;
      s.maxW = QUALITY[s.qLevel].maxW;
      s.frameMs = QUALITY[s.qLevel].frameMs;
      s.fastStreak = 0;
    }
  }
}

// ---------- tests ----------

test('starts at tier 0 (full quality, 24 fps)', () => {
  const s = makeState();
  assert.strictEqual(s.qLevel, 0);
  assert.strictEqual(s.maxW, 360);
  assert.ok(Math.abs(s.frameMs - 1000 / 24) < 0.1);
});

test('does NOT step down before SLOW_TRIGGER consecutive slow frames', () => {
  const s = makeState();
  for (let i = 0; i < SLOW_TRIGGER - 1; i++) tick(s, s.frameMs * 2);
  assert.strictEqual(s.qLevel, 0, `should still be tier 0 after ${SLOW_TRIGGER - 1} slow frames`);
});

test('steps down to tier 1 after SLOW_TRIGGER consecutive slow frames', () => {
  const s = makeState();
  for (let i = 0; i < SLOW_TRIGGER; i++) tick(s, s.frameMs * 2);
  assert.strictEqual(s.qLevel, 1, 'should step down to tier 1');
  assert.strictEqual(s.maxW, 240);
});

test('slow streak resets after step-down so next threshold is fresh', () => {
  const s = makeState();
  for (let i = 0; i < SLOW_TRIGGER; i++) tick(s, s.frameMs * 2); // drops to tier 1
  assert.strictEqual(s.slowStreak, 0, 'slow streak resets on step-down');
});

test('steps down to tier 2 (max degradation) after sustained load', () => {
  const s = makeState();
  // Need 2 × SLOW_TRIGGER slow frames (the streak resets on each step-down)
  for (let i = 0; i < SLOW_TRIGGER * 2; i++) tick(s, 9999);
  assert.strictEqual(s.qLevel, 2, 'should reach tier 2 under sustained load');
  assert.strictEqual(s.maxW, 180);
  assert.ok(Math.abs(s.frameMs - 1000 / 10) < 0.1);
});

test('does NOT step below tier 2 (never crashes at max degradation)', () => {
  const s = makeState();
  for (let i = 0; i < SLOW_TRIGGER * 10; i++) tick(s, 9999);
  assert.strictEqual(s.qLevel, 2, 'quality floor is tier 2');
});

test('a single fast frame after slow ones resets slow streak, preventing premature recovery', () => {
  const s = makeState();
  for (let i = 0; i < SLOW_TRIGGER - 1; i++) tick(s, s.frameMs * 2); // 5 slow
  tick(s, 0); // one fast — resets
  for (let i = 0; i < SLOW_TRIGGER - 1; i++) tick(s, s.frameMs * 2); // 5 more slow
  assert.strictEqual(s.qLevel, 0, 'not yet at SLOW_TRIGGER consecutive — still tier 0');
});

test('does NOT recover before FAST_TRIGGER consecutive fast frames', () => {
  const s = makeState();
  for (let i = 0; i < SLOW_TRIGGER; i++) tick(s, s.frameMs * 2); // drop to tier 1
  for (let i = 0; i < FAST_TRIGGER - 1; i++) tick(s, 0);
  assert.strictEqual(s.qLevel, 1, `should still be tier 1 after ${FAST_TRIGGER - 1} fast frames`);
});

test('recovers to tier 0 after FAST_TRIGGER consecutive fast frames', () => {
  const s = makeState();
  for (let i = 0; i < SLOW_TRIGGER; i++) tick(s, s.frameMs * 2); // drop to tier 1
  for (let i = 0; i < FAST_TRIGGER; i++) tick(s, 0);
  assert.strictEqual(s.qLevel, 0, 'should recover to tier 0 after sustained fast frames');
});

test('fast streak resets after recovery so it cannot bounce instantly', () => {
  const s = makeState();
  for (let i = 0; i < SLOW_TRIGGER; i++) tick(s, s.frameMs * 2);
  for (let i = 0; i < FAST_TRIGGER; i++) tick(s, 0);
  assert.strictEqual(s.fastStreak, 0, 'fast streak resets on recovery');
});

test('full pressure→recovery cycle: tier 0→2→0', () => {
  const s = makeState();
  // degrade to bottom
  for (let i = 0; i < SLOW_TRIGGER * 2; i++) tick(s, 9999);
  assert.strictEqual(s.qLevel, 2);
  // recover all the way up
  for (let i = 0; i < FAST_TRIGGER * 2; i++) tick(s, 0);
  assert.strictEqual(s.qLevel, 0, 'fully recovered to tier 0');
});

test('alternating slow/fast never steps down (streak must be consecutive)', () => {
  const s = makeState();
  for (let i = 0; i < 100; i++) {
    tick(s, i % 2 === 0 ? s.frameMs * 2 : 0);
  }
  assert.strictEqual(s.qLevel, 0, 'alternating never triggers a step-down');
});
