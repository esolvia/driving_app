/**
 * Unit tests for lane-ignore rage-point escalation.
 *
 * Verifies that laneIgnorePoints() returns the correct tiered score and that
 * buildLaneIgnoreLabel() embeds the ignore count — so a silent regression that
 * flattens all penalties to the same value is caught immediately.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  laneIgnorePoints,
  buildLaneIgnoreLabel,
} from '../lib/rageEventHelpers';

// ── tier correctness ──────────────────────────────────────────────────────────

test('laneIgnorePoints returns 8 for the 1st ignore', () => {
  assert.strictEqual(laneIgnorePoints(1), 8);
});

test('laneIgnorePoints returns 10 for the 2nd ignore', () => {
  assert.strictEqual(laneIgnorePoints(2), 10);
});

test('laneIgnorePoints returns 12 for the 3rd ignore', () => {
  assert.strictEqual(laneIgnorePoints(3), 12);
});

test('laneIgnorePoints returns 12 for the 10th ignore (3rd+ tier is sticky)', () => {
  assert.strictEqual(laneIgnorePoints(10), 12);
});

// ── escalation ordering ───────────────────────────────────────────────────────

test('each tier is strictly greater than the previous (1 < 2 < 3+)', () => {
  assert.ok(laneIgnorePoints(1) < laneIgnorePoints(2), '2nd ignore must score more than 1st');
  assert.ok(laneIgnorePoints(2) < laneIgnorePoints(3), '3rd ignore must score more than 2nd');
});

// ── safety: never zero or negative ───────────────────────────────────────────

test('laneIgnorePoints(1) is positive (never 0 or negative)', () => {
  assert.ok(laneIgnorePoints(1) > 0, 'tier-1 must add rage, not erase it');
});

test('laneIgnorePoints(2) is positive (never 0 or negative)', () => {
  assert.ok(laneIgnorePoints(2) > 0, 'tier-2 must add rage, not erase it');
});

test('laneIgnorePoints(3) is positive (never 0 or negative)', () => {
  assert.ok(laneIgnorePoints(3) > 0, 'tier-3 must add rage, not erase it');
});

test('laneIgnorePoints never returns 0 or a negative for any reasonable count (1-50)', () => {
  for (let count = 1; count <= 50; count++) {
    const pts = laneIgnorePoints(count);
    assert.ok(pts > 0, `laneIgnorePoints(${count}) returned ${pts} — must be > 0`);
  }
});

// ── buildLaneIgnoreLabel embeds the ignore count ──────────────────────────────

test('buildLaneIgnoreLabel embeds count 1 in the label text', () => {
  const label = buildLaneIgnoreLabel(1);
  assert.ok(
    label.includes('1'),
    `buildLaneIgnoreLabel(1) must embed "1" — got: "${label}"`,
  );
});

test('buildLaneIgnoreLabel embeds count 2 in the label text', () => {
  const label = buildLaneIgnoreLabel(2);
  assert.ok(
    label.includes('2'),
    `buildLaneIgnoreLabel(2) must embed "2" — got: "${label}"`,
  );
});

test('buildLaneIgnoreLabel embeds count 3 in the label text', () => {
  const label = buildLaneIgnoreLabel(3);
  assert.ok(
    label.includes('3'),
    `buildLaneIgnoreLabel(3) must embed "3" — got: "${label}"`,
  );
});

test('buildLaneIgnoreLabel returns the exact expected string for each tier', () => {
  assert.strictEqual(buildLaneIgnoreLabel(1), 'Ignored lane warning #1');
  assert.strictEqual(buildLaneIgnoreLabel(2), 'Ignored lane warning #2');
  assert.strictEqual(buildLaneIgnoreLabel(3), 'Ignored lane warning #3');
  assert.strictEqual(buildLaneIgnoreLabel(10), 'Ignored lane warning #10');
});
