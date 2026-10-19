/**
 * Confirms the SIMULATE button is also blocked while GPS is fetching.
 *
 * The startLoading prop is raised by map.tsx while getCurrentPosition is
 * in-flight.  Before this fix only the START NAVIGATION button respected it;
 * the SIMULATE button (testID="simulate-drive") was completely unguarded,
 * letting startSimulatedDrive race against an in-progress GPS fetch.
 *
 * These tests verify the source-level contract:
 *   1. When startLoading is true the simulate button carries `disabled={true}`
 *      and its onPress is cleared to `undefined`.
 *   2. When startLoading is false (the normal idle state) the simulate button
 *      is enabled and its onPress is wired to the provided callback.
 *   3. The start-nav button continues to carry the same pair of guards.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// ── load the component source ─────────────────────────────────────────────────

const src = fs.readFileSync(
  path.resolve(import.meta.dirname, '../components/RouteBottomSheet.tsx'),
  'utf8',
);

// ── helpers ───────────────────────────────────────────────────────────────────

/**
 * Return the character window around a testID string in the source, wide
 * enough to include the nearby disabled/onPress props.
 */
function windowAround(testId: string, radius = 400): string {
  const idx = src.indexOf(`testID="${testId}"`);
  assert.ok(idx !== -1, `testID="${testId}" not found in RouteBottomSheet.tsx`);
  return src.slice(Math.max(0, idx - radius), idx + radius);
}

// ═════════════════════════════════════════════════════════════════════════════
// 1. SIMULATE button — disabled guard
// ═════════════════════════════════════════════════════════════════════════════

test('simulate-drive: disabled prop is gated on startLoading', () => {
  const window = windowAround('simulate-drive');
  assert.ok(
    window.includes('disabled={startLoading}'),
    'simulate-drive Pressable must carry disabled={startLoading}',
  );
});

test('simulate-drive: onPress is cleared to undefined while startLoading is true', () => {
  const window = windowAround('simulate-drive');
  assert.ok(
    window.includes('startLoading ? undefined :'),
    'simulate-drive onPress must be guarded with startLoading ? undefined : <handler>',
  );
});

// ═════════════════════════════════════════════════════════════════════════════
// 2. SIMULATE button — enabled path
// ═════════════════════════════════════════════════════════════════════════════

test('simulate-drive: onSimulate is wired when startLoading is false', () => {
  const window = windowAround('simulate-drive');
  // The ternary should resolve to onSimulate on the false branch
  assert.ok(
    /startLoading\s*\?\s*undefined\s*:\s*onSimulate/.test(window),
    'simulate-drive onPress must resolve to onSimulate when startLoading is false',
  );
});

// ═════════════════════════════════════════════════════════════════════════════
// 3. START NAVIGATION button — guards are still present (regression)
// ═════════════════════════════════════════════════════════════════════════════

test('start-drive: disabled prop is still gated on startLoading', () => {
  const window = windowAround('start-drive');
  assert.ok(
    window.includes('disabled={startLoading}'),
    'start-drive Pressable must still carry disabled={startLoading}',
  );
});

test('start-drive: onPress is still cleared to undefined while startLoading is true', () => {
  const window = windowAround('start-drive');
  assert.ok(
    window.includes('startLoading ? undefined :'),
    'start-drive onPress must still be guarded with startLoading ? undefined : <handler>',
  );
});

// ═════════════════════════════════════════════════════════════════════════════
// 4. Symmetry — both buttons carry exactly the same guard shape
// ═════════════════════════════════════════════════════════════════════════════

test('simulate-drive and start-drive carry identical disabled/onPress guard shapes', () => {
  const simWindow = windowAround('simulate-drive');
  const startWindow = windowAround('start-drive');

  const hasDisabled = (w: string) => w.includes('disabled={startLoading}');
  const hasOnPressGuard = (w: string) => /startLoading\s*\?\s*undefined\s*:/.test(w);

  assert.ok(hasDisabled(simWindow), 'simulate-drive must have disabled={startLoading}');
  assert.ok(hasDisabled(startWindow), 'start-drive must have disabled={startLoading}');
  assert.ok(hasOnPressGuard(simWindow), 'simulate-drive must have onPress ternary guard');
  assert.ok(hasOnPressGuard(startWindow), 'start-drive must have onPress ternary guard');
});
