/**
 * Unit tests for jerk-cluster badge tier classification.
 *
 * Verifies:
 *   1. totalReports 2, 3, 4 → tier 'small'
 *   2. totalReports 5, 7, 9 → tier 'medium'
 *   3. totalReports 10, 15, 50 → tier 'large'
 *   4. Boundary conditions (exactly 5, exactly 10)
 *   5. Per-tier paddingHorizontal / fontSize / borderColor style constants
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  getJerkClusterTier,
  JERK_CLUSTER_PIN_STYLES,
  JERK_CLUSTER_TEXT_STYLES,
} from '../lib/jerkClusterTier';

// ---------------------------------------------------------------------------
// 1. Small tier: 2–4 reports
// ---------------------------------------------------------------------------

test('totalReports 2 → tier small', () => {
  assert.strictEqual(getJerkClusterTier(2), 'small');
});

test('totalReports 3 → tier small', () => {
  assert.strictEqual(getJerkClusterTier(3), 'small');
});

test('totalReports 4 → tier small', () => {
  assert.strictEqual(getJerkClusterTier(4), 'small');
});

// ---------------------------------------------------------------------------
// 2. Medium tier: 5–9 reports
// ---------------------------------------------------------------------------

test('totalReports 5 → tier medium (lower boundary)', () => {
  assert.strictEqual(getJerkClusterTier(5), 'medium');
});

test('totalReports 7 → tier medium', () => {
  assert.strictEqual(getJerkClusterTier(7), 'medium');
});

test('totalReports 9 → tier medium (upper boundary)', () => {
  assert.strictEqual(getJerkClusterTier(9), 'medium');
});

// ---------------------------------------------------------------------------
// 3. Large tier: 10+ reports
// ---------------------------------------------------------------------------

test('totalReports 10 → tier large (lower boundary)', () => {
  assert.strictEqual(getJerkClusterTier(10), 'large');
});

test('totalReports 15 → tier large', () => {
  assert.strictEqual(getJerkClusterTier(15), 'large');
});

test('totalReports 50 → tier large', () => {
  assert.strictEqual(getJerkClusterTier(50), 'large');
});

// ---------------------------------------------------------------------------
// 4. Boundary: exactly 5 is medium, exactly 10 is large
// ---------------------------------------------------------------------------

test('boundary: 4 is small, 5 is medium — no overlap', () => {
  assert.strictEqual(getJerkClusterTier(4), 'small');
  assert.strictEqual(getJerkClusterTier(5), 'medium');
});

test('boundary: 9 is medium, 10 is large — no overlap', () => {
  assert.strictEqual(getJerkClusterTier(9), 'medium');
  assert.strictEqual(getJerkClusterTier(10), 'large');
});

// ---------------------------------------------------------------------------
// 5. Style constants — pin paddingHorizontal
// ---------------------------------------------------------------------------

test('small pin style has no paddingHorizontal override (inherits base)', () => {
  assert.strictEqual(JERK_CLUSTER_PIN_STYLES.small.paddingHorizontal, undefined);
});

test('medium pin style has paddingHorizontal 9', () => {
  assert.strictEqual(JERK_CLUSTER_PIN_STYLES.medium.paddingHorizontal, 9);
});

test('large pin style has paddingHorizontal 12', () => {
  assert.strictEqual(JERK_CLUSTER_PIN_STYLES.large.paddingHorizontal, 12);
});

// ---------------------------------------------------------------------------
// 6. Style constants — text fontSize
// ---------------------------------------------------------------------------

test('small text style has no fontSize override (inherits base 12)', () => {
  assert.strictEqual(JERK_CLUSTER_TEXT_STYLES.small.fontSize, undefined);
});

test('medium text style has fontSize 14', () => {
  assert.strictEqual(JERK_CLUSTER_TEXT_STYLES.medium.fontSize, 14);
});

test('large text style has fontSize 17', () => {
  assert.strictEqual(JERK_CLUSTER_TEXT_STYLES.large.fontSize, 17);
});

// ---------------------------------------------------------------------------
// 7. Style constants — pin borderColor
// ---------------------------------------------------------------------------

test('small pin style has no borderColor override (inherits base #fff)', () => {
  assert.strictEqual(JERK_CLUSTER_PIN_STYLES.small.borderColor, undefined);
});

test('medium pin borderColor is #fca5a5 (light pink-red)', () => {
  assert.strictEqual(JERK_CLUSTER_PIN_STYLES.medium.borderColor, '#fca5a5');
});

test('large pin borderColor is #ff0000 (bright red)', () => {
  assert.strictEqual(JERK_CLUSTER_PIN_STYLES.large.borderColor, '#ff0000');
});

// ---------------------------------------------------------------------------
// 8. Style constants — pin backgroundColor escalates across tiers
// ---------------------------------------------------------------------------

test('medium pin backgroundColor is darker than small (inherits #ef4444)', () => {
  // medium overrides to #dc2626 (darker)
  assert.strictEqual(JERK_CLUSTER_PIN_STYLES.medium.backgroundColor, '#dc2626');
});

test('large pin backgroundColor is darkest (#b91c1c)', () => {
  assert.strictEqual(JERK_CLUSTER_PIN_STYLES.large.backgroundColor, '#b91c1c');
});

// ---------------------------------------------------------------------------
// 9. Tier values are exactly the three expected string literals
// ---------------------------------------------------------------------------

test('all possible tier values are small | medium | large', () => {
  const allTiers = new Set([
    getJerkClusterTier(2),
    getJerkClusterTier(5),
    getJerkClusterTier(10),
  ]);
  assert.deepStrictEqual(allTiers, new Set(['small', 'medium', 'large']));
});
