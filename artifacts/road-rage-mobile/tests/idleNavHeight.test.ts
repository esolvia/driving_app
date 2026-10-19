/**
 * Unit tests for computeIdleNavBarHeight (lib/idleNavHeight.ts) — the pure
 * helper that positions floating map controls above the idle bottom-nav
 * wrapper (two nav rows + optional GrudgeBar).
 *
 * The key scenario: GrudgeBar appears mid-session (grudgeLevel 0 → >0).
 * The wrapper grows a frame before onLayout re-measures, so the helper must
 * bump the stale (bar-less) measurement by an estimate to keep the controls
 * from sitting behind the bar during that transient frame.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeIdleNavBarHeight,
  GRUDGE_BAR_ESTIMATE,
} from '../lib/idleNavHeight.js';

const FALLBACK = 150; // pre-measurement estimate (two rows + safe area)

test('measured height is used verbatim when no grudge bar is visible', () => {
  assert.equal(computeIdleNavBarHeight(120, false, false, FALLBACK), 120);
});

test('fallback is used before the first measurement', () => {
  assert.equal(computeIdleNavBarHeight(0, false, false, FALLBACK), FALLBACK);
});

test('bar appears mid-session: stale bar-less measurement gets the estimate added', () => {
  // Measured 120 while the bar was hidden; bar just became visible.
  assert.equal(
    computeIdleNavBarHeight(120, false, true, FALLBACK),
    120 + GRUDGE_BAR_ESTIMATE,
  );
});

test('once re-measured with the bar visible, no extra estimate is added', () => {
  assert.equal(computeIdleNavBarHeight(190, true, true, FALLBACK), 190);
});

test('bar visible before any measurement: fallback also gets the estimate', () => {
  assert.equal(
    computeIdleNavBarHeight(0, false, true, FALLBACK),
    FALLBACK + GRUDGE_BAR_ESTIMATE,
  );
});

test('bar hidden again with a stale bar-inclusive measurement overshoots (harmless), never undershoots', () => {
  // Controls float a bit high for one frame; must never drop below the
  // measured height (which would risk overlap).
  const h = computeIdleNavBarHeight(190, true, false, FALLBACK);
  assert.ok(h >= 190);
});

test('estimate is large enough to clear a rendered GrudgeBar (~69pt incl. margin)', () => {
  assert.ok(GRUDGE_BAR_ESTIMATE >= 69);
});
