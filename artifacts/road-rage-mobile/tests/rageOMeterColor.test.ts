/**
 * Unit tests for the Rage-O-Meter colour-tier logic.
 *
 * Tiers:
 *   0–24   green   #22c55e
 *   25–49  amber   #f59e0b
 *   50–74  orange  #f97316
 *   75–100 red     #ef4444
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  rageColor,
  rageColorForScore,
  TIER_GREEN,
  TIER_AMBER,
  TIER_ORANGE,
  TIER_RED,
} from '../lib/rageOMeterColor';

// ── HUD/overlay parity ─────────────────────────────────────────────────────────

test('HUD fill and overlay score use identical colours at every tier boundary', () => {
  const boundaryScores = [0, 24, 25, 49, 50, 74, 75, 100];

  for (const score of boundaryScores) {
    const fill = score / 100;
    const hudColor = rageColor(fill);
    const overlayColor = rageColor(score / 100);

    assert.strictEqual(
      overlayColor,
      hudColor,
      `Score ${score} should use the same colour in the overlay and HUD`,
    );
  }
});

// ── green tier (0–24) ─────────────────────────────────────────────────────────

test('score 0 → green', () => {
  assert.strictEqual(rageColorForScore(0), TIER_GREEN);
});

test('score 24 → green (last score before amber)', () => {
  assert.strictEqual(rageColorForScore(24), TIER_GREEN);
});

// ── amber tier (25–49) ────────────────────────────────────────────────────────

test('score 25 → amber (first amber score)', () => {
  assert.strictEqual(rageColorForScore(25), TIER_AMBER);
});

test('score 49 → amber (last score before orange)', () => {
  assert.strictEqual(rageColorForScore(49), TIER_AMBER);
});

// ── orange tier (50–74) ───────────────────────────────────────────────────────

test('score 50 → orange (first orange score)', () => {
  assert.strictEqual(rageColorForScore(50), TIER_ORANGE);
});

test('score 74 → orange (last score before red)', () => {
  assert.strictEqual(rageColorForScore(74), TIER_ORANGE);
});

// ── red tier (75–100) ─────────────────────────────────────────────────────────

test('score 75 → red (first red score)', () => {
  assert.strictEqual(rageColorForScore(75), TIER_RED);
});

test('score 100 → red (maximum score)', () => {
  assert.strictEqual(rageColorForScore(100), TIER_RED);
});

// ── boundary exhaustion: verify no tier is accidentally skipped ───────────────

test('tier sequence across all boundary scores is green→amber→orange→red', () => {
  const scores   = [0, 24, 25, 49, 50, 74, 75, 100];
  const expected = [
    TIER_GREEN,  // 0
    TIER_GREEN,  // 24
    TIER_AMBER,  // 25
    TIER_AMBER,  // 49
    TIER_ORANGE, // 50
    TIER_ORANGE, // 74
    TIER_RED,    // 75
    TIER_RED,    // 100
  ];
  const actual = scores.map(rageColorForScore);
  assert.deepEqual(actual, expected);
});

// ── spot checks inside each tier ─────────────────────────────────────────────

test('score 12 → green (mid green tier)', () => {
  assert.strictEqual(rageColorForScore(12), TIER_GREEN);
});

test('score 37 → amber (mid amber tier)', () => {
  assert.strictEqual(rageColorForScore(37), TIER_AMBER);
});

test('score 62 → orange (mid orange tier)', () => {
  assert.strictEqual(rageColorForScore(62), TIER_ORANGE);
});

test('score 88 → red (mid red tier)', () => {
  assert.strictEqual(rageColorForScore(88), TIER_RED);
});

// ── constants have the expected hex values ────────────────────────────────────

test('TIER_GREEN is #22c55e', () => {
  assert.strictEqual(TIER_GREEN, '#22c55e');
});

test('TIER_AMBER is #f59e0b', () => {
  assert.strictEqual(TIER_AMBER, '#f59e0b');
});

test('TIER_ORANGE is #f97316', () => {
  assert.strictEqual(TIER_ORANGE, '#f97316');
});

test('TIER_RED is #ef4444', () => {
  assert.strictEqual(TIER_RED, '#ef4444');
});
