/**
 * Task: Confirm the peek delta hides gracefully when only one route
 * alternative is loaded — catch a crash from a missing active route.
 *
 * RouteBottomSheet's delta block is the production function
 * computePeekDelta() in lib/routePeekLogic.ts; the component renders
 * <Text testID="peek-delta"> only when it returns non-null. A full RN
 * render is not possible under the node test runner, so these tests
 * drive the same function the component calls — a null return IS the
 * "peek-delta is absent" render outcome.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computePeekDelta,
  isPeekPanelVisible,
  type PeekDeltaRoute,
} from '../lib/routePeekLogic';

const ROUTE: PeekDeltaRoute = { durationSeconds: 600, distanceMeters: 5000 };

// ─── single alternative, peekIdx=0 ───────────────────────────────────────────

test('single alternative + stale selectedRouteIdx pointing past the end → delta hidden (no crash)', () => {
  // Timing race: only routeAlternatives[0] has loaded, but the selected
  // index still points at a second route that no longer exists.
  const alternatives = [ROUTE];
  const result = computePeekDelta(alternatives, 1, 0); // activeRoute undefined
  assert.strictEqual(result, null, 'delta must render nothing when the active route is missing');
});

test('single alternative + peekIdx pointing past the end → delta hidden (no crash)', () => {
  const alternatives = [ROUTE];
  const result = computePeekDelta(alternatives, 0, 1); // peekRoute undefined
  assert.strictEqual(result, null, 'delta must render nothing when the peeked route is missing');
});

test('empty alternatives array → delta hidden for any indices', () => {
  assert.strictEqual(computePeekDelta([], 0, 0), null);
  assert.strictEqual(computePeekDelta([], 1, 2), null);
});

test('does not throw when both indices are wildly out of range', () => {
  const alternatives = [ROUTE];
  assert.doesNotThrow(() => computePeekDelta(alternatives, 99, 42));
  assert.strictEqual(computePeekDelta(alternatives, 99, 42), null);
});

test('sparse slot (undefined entry) → delta hidden, no undefined.durationSeconds crash', () => {
  const alternatives: Array<PeekDeltaRoute | undefined> = [ROUTE, undefined];
  assert.strictEqual(computePeekDelta(alternatives, 0, 1), null);
  assert.strictEqual(computePeekDelta(alternatives, 1, 0), null);
});

// ─── the panel-level gate also hides the whole peek panel ────────────────────

test('peek panel itself is hidden when peekIdx points past a 1-entry list', () => {
  assert.strictEqual(isPeekPanelVisible(1, 1), false);
});

test('peek panel gate: peekIdx=0 with 1 alternative is visible, delta still guards independently', () => {
  // The panel may show (peekIdx=0 is in range), but the delta line has its
  // own guard against a missing active route.
  assert.strictEqual(isPeekPanelVisible(0, 1), true);
  assert.strictEqual(computePeekDelta([ROUTE], 1, 0), null);
});

// ─── sanity: valid two-route case still produces a delta ─────────────────────

test('two valid routes still produce a well-formed delta (guard is not over-broad)', () => {
  const faster: PeekDeltaRoute = { durationSeconds: 480, distanceMeters: 4500 };
  const result = computePeekDelta([ROUTE, faster], 0, 1);
  assert.ok(result, 'valid indices must still render the delta');
  assert.strictEqual(result!.minStr, '-2 min');
  assert.ok(result!.distStr.includes('mi'));
});
