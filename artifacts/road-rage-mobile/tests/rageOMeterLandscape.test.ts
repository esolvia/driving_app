/**
 * Confirms the RageOMeter panel footer stays visible on a landscape iPhone SE
 * (667×375) viewport with 5+ events loaded.
 *
 * Strategy: the layout math lives in lib/rageOMeterLayout (no RN deps) so we
 * can verify it directly in a plain Node test runner.
 *
 * Invariant: eventListMaxHeight + PANEL_CHROME_HEIGHT ≤ panelMaxHeight
 * This guarantees the footer always has room beneath the scroll area.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computePanelMaxHeight,
  computePanelChromeHeight,
  computeEventListMaxHeight,
  PANEL_CHROME_HEIGHT,
  EVENT_LIST_DEFAULT_MAX_HEIGHT,
  EVENT_LIST_MIN_HEIGHT,
} from '../lib/rageOMeterLayout';

// ── landscape iPhone SE dimensions ───────────────────────────────────────────

const LANDSCAPE_WIDTH  = 667;
const LANDSCAPE_HEIGHT = 375;

// Typical NavigationHUD height in landscape (shorter than portrait).
const HUD_HEIGHT_LANDSCAPE = 56;
// topInset = safeTop (≈0 landscape) + HUD height
const TOP_INSET_LANDSCAPE  = 0 + HUD_HEIGHT_LANDSCAPE; // 56
const BOTTOM_INSET_LANDSCAPE = 0; // no home-indicator chin in landscape SE

// ── panelMaxHeight computation ────────────────────────────────────────────────

test('panelMaxHeight is computed for landscape iPhone SE', () => {
  const max = computePanelMaxHeight(
    LANDSCAPE_HEIGHT,
    TOP_INSET_LANDSCAPE,
    BOTTOM_INSET_LANDSCAPE,
  );
  // screenHeight(375) - topInset(56) - 8 - bottomInset(0) - 16 = 295
  assert.strictEqual(max, 295);
});

test('panelMaxHeight is at least 200 even on very short screens', () => {
  // Simulate an extreme case: 320 px total height, 100 px HUD
  const max = computePanelMaxHeight(320, 100, 0);
  // 320 - 100 - 8 - 0 - 16 = 196 → clamped to 200
  assert.strictEqual(max, 200);
});

test('panelMaxHeight reserves the visible software keyboard height', () => {
  const screenHeight = 844;
  const topInset = 120;
  const bottomInset = 34;
  const keyboardHeight = 336;

  const max = computePanelMaxHeight(
    screenHeight,
    topInset,
    bottomInset,
    keyboardHeight,
  );

  // 844 - 120 - 8 - 34 - 336 - 16 = 330
  assert.strictEqual(max, 330);
});

test('panelMaxHeight is undefined when topInset is undefined (centred modal)', () => {
  const max = computePanelMaxHeight(812, undefined, 34, 336);
  assert.strictEqual(max, undefined);
});

// ── eventListMaxHeight computation ────────────────────────────────────────────

test('eventListMaxHeight reserves footer space on landscape iPhone SE', () => {
  const panelMax = computePanelMaxHeight(
    LANDSCAPE_HEIGHT,
    TOP_INSET_LANDSCAPE,
    BOTTOM_INSET_LANDSCAPE,
  )!;
  const listMax = computeEventListMaxHeight(panelMax);

  // Footer must fit: list + chrome ≤ panel cap
  assert.ok(
    listMax + PANEL_CHROME_HEIGHT <= panelMax,
    `eventListMaxHeight(${listMax}) + chrome(${PANEL_CHROME_HEIGHT}) = ${listMax + PANEL_CHROME_HEIGHT} exceeds panelMaxHeight(${panelMax})`,
  );
});

test('eventListMaxHeight preserves the footer at Extra Large font scale', () => {
  const panelMax = computePanelMaxHeight(
    LANDSCAPE_HEIGHT,
    TOP_INSET_LANDSCAPE,
    BOTTOM_INSET_LANDSCAPE,
  )!;
  // Largest common iOS Dynamic Type scale (Extra Large).
  const extraLargeChrome = computePanelChromeHeight(1.4);
  const listMax = computeEventListMaxHeight(panelMax, extraLargeChrome);

  assert.ok(
    extraLargeChrome > PANEL_CHROME_HEIGHT,
    'Extra Large text must reserve more chrome space than the default scale',
  );
  assert.ok(
    listMax + extraLargeChrome <= panelMax,
    `Extra Large: listMax(${listMax}) + chrome(${extraLargeChrome}) exceeds panelMax(${panelMax}); footer would be cut off`,
  );
});

test('footer space is preserved: listMax + chrome ≤ panelMax', () => {
  // Range of realistic panel heights (200–400 px)
  for (let panelMax = 200; panelMax <= 400; panelMax += 10) {
    const listMax = computeEventListMaxHeight(panelMax);
    assert.ok(
      listMax + PANEL_CHROME_HEIGHT <= panelMax,
      `panelMax=${panelMax}: listMax(${listMax}) + chrome(${PANEL_CHROME_HEIGHT}) overflows`,
    );
  }
});

test('eventListMaxHeight never falls below EVENT_LIST_MIN_HEIGHT', () => {
  // Even at the minimum panel cap (200 px), the list must have some room
  const listMax = computeEventListMaxHeight(200);
  assert.ok(
    listMax >= EVENT_LIST_MIN_HEIGHT,
    `listMax(${listMax}) is below minimum(${EVENT_LIST_MIN_HEIGHT})`,
  );
});

test('eventListMaxHeight falls back to default when panel is unconstrained', () => {
  const listMax = computeEventListMaxHeight(undefined);
  assert.strictEqual(listMax, EVENT_LIST_DEFAULT_MAX_HEIGHT);
});

// ── portrait iPhone 14 Pro — footer still fits ───────────────────────────────

test('footer fits in portrait iPhone 14 Pro (390×844)', () => {
  const panelMax = computePanelMaxHeight(844, 120, 34)!;
  // 844 - 120 - 8 - 34 - 16 = 666
  assert.strictEqual(panelMax, 666);
  const listMax = computeEventListMaxHeight(panelMax);
  assert.ok(listMax + PANEL_CHROME_HEIGHT <= panelMax);
});

// ── 5-event scenario: list cannot overflow the panel ─────────────────────────

test('5 events at ~40px each do not push footer off-screen on landscape SE', () => {
  const panelMax = computePanelMaxHeight(
    LANDSCAPE_HEIGHT,
    TOP_INSET_LANDSCAPE,
    BOTTOM_INSET_LANDSCAPE,
  )!;
  const listMax = computeEventListMaxHeight(panelMax);

  // Simulate 5 events × 40 px/row = 200 px natural height.
  // The ScrollView is capped at listMax, so its rendered height is at most listMax.
  const EVENT_ROW_HEIGHT = 40; // paddingVertical 10*2 + icon ~20
  const EVENT_COUNT = 5;
  const renderedListHeight = Math.min(EVENT_COUNT * EVENT_ROW_HEIGHT, listMax);

  // The total panel content with these events must fit within panelMaxHeight.
  const totalContent = renderedListHeight + PANEL_CHROME_HEIGHT;
  assert.ok(
    totalContent <= panelMax,
    `5 events: total content(${totalContent}) exceeds panelMax(${panelMax}); footer would be cut off`,
  );
});

// ── constants sanity ─────────────────────────────────────────────────────────

test('PANEL_CHROME_HEIGHT is positive and reasonable', () => {
  assert.ok(PANEL_CHROME_HEIGHT > 0);
  assert.ok(PANEL_CHROME_HEIGHT < 200, 'chrome height seems too large');
});

test('EVENT_LIST_MIN_HEIGHT < EVENT_LIST_DEFAULT_MAX_HEIGHT', () => {
  assert.ok(EVENT_LIST_MIN_HEIGHT < EVENT_LIST_DEFAULT_MAX_HEIGHT);
});
