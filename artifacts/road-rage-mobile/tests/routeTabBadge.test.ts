/**
 * Tests for the route-tab duration-delta badge — label, colour, rounding, visibility.
 *
 * These tests import the *production* helpers from lib/routeBadge.ts so a
 * regression in the real formulas will cause failures here.
 *
 * Covers:
 *  1. Fastest route → "fastest" label + green colour
 *  2. Route within 15% of fastest → green colour
 *  3. Route 20% slower → amber colour
 *  4. Route 45% slower → red colour
 *  5. Badge is NOT shown when fewer than 2 alternatives are loaded
 *  6. Delta rounds correctly (90 s over fastest → "+2 min", not "+1 min")
 *  7. Large delta rounds correctly (150 s → "+3 min")
 *  8. Edge: exactly at the 15% threshold → amber (ratio === 1.15 is NOT < 1.15)
 *  9. Edge: exactly at the 40% threshold → red (ratio === 1.4 is NOT < 1.4)
 * 10. Three alternatives: each tab gets the correct badge independently
 * 11. computeMinRouteDuration picks the true minimum regardless of array order
 * 12. Exact-duration ties designate one deterministic "fastest" route
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  beginRouteAlternativesReload,
  computeMinRouteDuration,
  showRouteBadge,
  routeBadgeText,
  routeBadgeColor,
  BADGE_COLOR_GREEN,
  BADGE_COLOR_AMBER,
  BADGE_COLOR_RED,
} from '../lib/routeBadge';

const testDir = dirname(fileURLToPath(import.meta.url));
const mapSource = readFileSync(join(testDir, '..', 'app', 'map.tsx'), 'utf8');

// ─── 1. Fastest route → "fastest" label + green ───────────────────────────────

test('fastest route badge label is "fastest"', () => {
  const alts = [{ durationSeconds: 600 }, { durationSeconds: 900 }];
  assert.strictEqual(routeBadgeText(0, alts), 'fastest');
});

test('fastest route badge colour is green', () => {
  const alts = [{ durationSeconds: 600 }, { durationSeconds: 900 }];
  assert.strictEqual(routeBadgeColor(0, alts), BADGE_COLOR_GREEN);
});

// ─── 2. Route within 15% → green ─────────────────────────────────────────────

test('route 10% slower than fastest gets green badge (within 15% band)', () => {
  // ratio = 660/600 = 1.10 → green (< 1.15)
  const alts = [{ durationSeconds: 600 }, { durationSeconds: 660 }];
  assert.strictEqual(routeBadgeColor(1, alts), BADGE_COLOR_GREEN);
});

test('route 14% slower than fastest gets green badge (just inside 15% band)', () => {
  // ratio = 684/600 = 1.14 → green
  const alts = [{ durationSeconds: 600 }, { durationSeconds: 684 }];
  assert.strictEqual(routeBadgeColor(1, alts), BADGE_COLOR_GREEN);
});

// ─── 3. Route 20% slower → amber ─────────────────────────────────────────────

test('route 20% slower than fastest gets amber badge', () => {
  // ratio = 720/600 = 1.20 → amber (>= 1.15, < 1.4)
  const alts = [{ durationSeconds: 600 }, { durationSeconds: 720 }];
  assert.strictEqual(routeBadgeColor(1, alts), BADGE_COLOR_AMBER);
});

test('route 20% slower badge label is "+2 min" (120 s delta)', () => {
  const alts = [{ durationSeconds: 600 }, { durationSeconds: 720 }];
  assert.strictEqual(routeBadgeText(1, alts), '+2 min');
});

// ─── 4. Route 45% slower → red ───────────────────────────────────────────────

test('route 45% slower than fastest gets red badge', () => {
  // ratio = 870/600 = 1.45 → red (>= 1.4)
  const alts = [{ durationSeconds: 600 }, { durationSeconds: 870 }];
  assert.strictEqual(routeBadgeColor(1, alts), BADGE_COLOR_RED);
});

test('route 45% slower badge label is "+5 min" (270 s delta)', () => {
  // 870 - 600 = 270 s; Math.round(270/60) = Math.round(4.5) = 5
  const alts = [{ durationSeconds: 600 }, { durationSeconds: 870 }];
  assert.strictEqual(routeBadgeText(1, alts), '+5 min');
});

// ─── 5. Badge hidden with fewer than 2 alternatives ──────────────────────────

test('showRouteBadge is false when only one alternative is loaded (tab 0)', () => {
  const alts = [{ durationSeconds: 600 }];
  assert.strictEqual(showRouteBadge(0, alts), false);
});

test('showRouteBadge is false when routeAlternatives is empty', () => {
  assert.strictEqual(showRouteBadge(0, []), false);
  assert.strictEqual(showRouteBadge(1, []), false);
});

test('route clear hides badges for every tab immediately after alternatives reset', () => {
  // Simulate clearing a destination: a populated alternatives array is replaced
  // before React has a chance to render the route-less sheet.
  let alts = [
    { durationSeconds: 600 },
    { durationSeconds: 720 },
    { durationSeconds: 870 },
  ];
  alts = [];

  for (let tabIdx = 0; tabIdx < 3; tabIdx++) {
    assert.strictEqual(
      showRouteBadge(tabIdx, alts),
      false,
      `route-clear must hide the badge for tab ${tabIdx}`,
    );
  }
});

test('showRouteBadge is true for tab 0 when two alternatives are loaded', () => {
  const alts = [{ durationSeconds: 600 }, { durationSeconds: 720 }];
  assert.strictEqual(showRouteBadge(0, alts), true);
});

test('showRouteBadge is true for tab 1 when two alternatives are loaded', () => {
  const alts = [{ durationSeconds: 600 }, { durationSeconds: 720 }];
  assert.strictEqual(showRouteBadge(1, alts), true);
});

test('showRouteBadge is false for tab 2 when only two alternatives are loaded', () => {
  const alts = [{ durationSeconds: 600 }, { durationSeconds: 720 }];
  assert.strictEqual(showRouteBadge(2, alts), false);
});

test('showRouteBadge is true for all three tabs when three alternatives are loaded', () => {
  const alts = [
    { durationSeconds: 600 },
    { durationSeconds: 720 },
    { durationSeconds: 870 },
  ];
  for (let i = 0; i < 3; i++) {
    assert.strictEqual(showRouteBadge(i, alts), true, `showRouteBadge should be true for tab ${i}`);
  }
});

// ─── 6. Delta rounding: 90 s → "+2 min" ──────────────────────────────────────

test('90-second delta rounds to "+2 min" (Math.round(1.5) = 2)', () => {
  // fastest=600, this route=690 → delta=90 s → Math.round(90/60)=Math.round(1.5)=2
  const alts = [{ durationSeconds: 600 }, { durationSeconds: 690 }];
  assert.strictEqual(routeBadgeText(1, alts), '+2 min');
});

test('89-second delta rounds to "+1 min" (not "+2 min")', () => {
  // Math.round(89/60) = Math.round(1.483) = 1
  const alts = [{ durationSeconds: 600 }, { durationSeconds: 689 }];
  assert.strictEqual(routeBadgeText(1, alts), '+1 min');
});

// ─── 7. Large delta rounding ──────────────────────────────────────────────────

test('150-second delta rounds to "+3 min" (not "+2 min")', () => {
  // Math.round(150/60) = Math.round(2.5) = 3
  const alts = [{ durationSeconds: 600 }, { durationSeconds: 750 }];
  assert.strictEqual(routeBadgeText(1, alts), '+3 min');
});

test('29-second delta produces "+0 min", not "fastest" (deltaSec !== 0)', () => {
  // "fastest" only when deltaSec === 0 (exact tie); 29 s rounds to 0 but label is "+0 min"
  const alts = [{ durationSeconds: 600 }, { durationSeconds: 629 }];
  assert.strictEqual(routeBadgeText(1, alts), '+0 min');
});

// ─── 8. Edge: exactly at the 15% threshold → amber ───────────────────────────

test('route exactly 15% slower (ratio === 1.15) gets amber, not green', () => {
  // ratio 1.15 is NOT < 1.15 → falls through to amber
  const fastest = 600;
  const slower  = Math.round(fastest * 1.15); // 690
  const alts = [{ durationSeconds: fastest }, { durationSeconds: slower }];
  assert.strictEqual(routeBadgeColor(1, alts), BADGE_COLOR_AMBER);
});

// ─── 9. Edge: exactly at the 40% threshold → red ─────────────────────────────

test('route exactly 40% slower (ratio === 1.4) gets red, not amber', () => {
  // ratio 1.4 is NOT < 1.4 → red
  const fastest = 600;
  const slower  = Math.round(fastest * 1.4); // 840
  const alts = [{ durationSeconds: fastest }, { durationSeconds: slower }];
  assert.strictEqual(routeBadgeColor(1, alts), BADGE_COLOR_RED);
});

// ─── 10. Three alternatives: each tab gets independent badge ──────────────────

test('three alternatives produce correct badge labels for each tab', () => {
  // fastest=600, middle=720 (+2 min), slowest=870 (+5 min)
  const alts = [
    { durationSeconds: 600 },
    { durationSeconds: 720 },
    { durationSeconds: 870 },
  ];
  assert.strictEqual(routeBadgeText(0, alts), 'fastest', 'tab 0 should be fastest');
  assert.strictEqual(routeBadgeText(1, alts), '+2 min',  'tab 1: 720-600=120 s → 2 min');
  assert.strictEqual(routeBadgeText(2, alts), '+5 min',  'tab 2: 870-600=270 s → Math.round(4.5)=5 min');
});

test('three alternatives produce correct badge colours for each tab', () => {
  // tab 0: ratio 1.0   → green
  // tab 1: ratio 1.20  → amber
  // tab 2: ratio 1.45  → red
  const alts = [
    { durationSeconds: 600 },
    { durationSeconds: 720 },
    { durationSeconds: 870 },
  ];
  assert.strictEqual(routeBadgeColor(0, alts), BADGE_COLOR_GREEN,  'fastest tab must be green');
  assert.strictEqual(routeBadgeColor(1, alts), BADGE_COLOR_AMBER, '20% slower tab must be amber');
  assert.strictEqual(routeBadgeColor(2, alts), BADGE_COLOR_RED,   '45% slower tab must be red');
});

// ─── 11. Tied routes: exactly one deterministic "fastest" badge ───────────────

test('three-way duration tie gives only the first tab the "fastest" badge', () => {
  // Product decision: preserve the alternatives order as the deterministic
  // tiebreaker. The selected first tab says "fastest"; equal alternatives say
  // "same time" so users never see several routes claiming to be fastest.
  const alts = [
    { durationSeconds: 600 },
    { durationSeconds: 600 },
    { durationSeconds: 600 },
  ];
  const labels = alts.map((_, tabIdx) => routeBadgeText(tabIdx, alts));

  assert.deepStrictEqual(labels, ['fastest', 'same time', 'same time']);
  assert.strictEqual(labels.filter((label) => label === 'fastest').length, 1);
});

// ─── 12. computeMinRouteDuration picks the true minimum ───────────────────────

test('computeMinRouteDuration returns the shortest duration regardless of array order', () => {
  const alts = [
    { durationSeconds: 900 },
    { durationSeconds: 600 }, // fastest is index 1
    { durationSeconds: 750 },
  ];
  assert.strictEqual(computeMinRouteDuration(alts), 600);
});

test('computeMinRouteDuration returns 0 when fewer than 2 alternatives', () => {
  assert.strictEqual(computeMinRouteDuration([{ durationSeconds: 600 }]), 0);
  assert.strictEqual(computeMinRouteDuration([]), 0);
});

test('badge colour falls back to amber when altRoute is undefined (tab out of range)', () => {
  // Tab 3 doesn't exist in a 3-element array → altRoute is undefined → amber fallback
  const alts = [
    { durationSeconds: 600 },
    { durationSeconds: 720 },
    { durationSeconds: 870 },
  ];
  assert.strictEqual(routeBadgeColor(3, alts), BADGE_COLOR_AMBER);
});

// ─── 12. Traffic update: tab 1 becomes fastest after duration refresh ──────────
//
// Simulates a routeAlternatives array update (e.g. from a live traffic poll)
// where tab 0 was fastest before but tab 1 is now genuinely faster.
// The badge helpers are pure functions of the current array, so they must
// immediately reflect the new order — no stale closure can hide the swap.

test('after traffic update tab 1 is fastest: badge label is "fastest"', () => {
  // Before: tab 0 = 600 s (fastest), tab 1 = 900 s
  // After traffic refresh the array is replaced with new durations:
  const updatedAlts = [
    { durationSeconds: 700 }, // tab 0 — now slower
    { durationSeconds: 500 }, // tab 1 — now genuinely fastest
  ];
  assert.strictEqual(routeBadgeText(1, updatedAlts), 'fastest');
});

test('after traffic update tab 1 is fastest: badge colour is green', () => {
  const updatedAlts = [
    { durationSeconds: 700 }, // tab 0 — slower
    { durationSeconds: 500 }, // tab 1 — fastest
  ];
  assert.strictEqual(routeBadgeColor(1, updatedAlts), BADGE_COLOR_GREEN);
});

test('after traffic update tab 0 loses fastest: badge label shows correct delta', () => {
  // tab 0 = 700 s, tab 1 = 500 s (fastest). Delta for tab 0 = 700 - 500 = 200 s → "+3 min"
  const updatedAlts = [
    { durationSeconds: 700 },
    { durationSeconds: 500 },
  ];
  assert.strictEqual(routeBadgeText(0, updatedAlts), '+3 min');
});

test('after traffic update tab 0 loses fastest: badge colour reflects penalty (amber/red)', () => {
  // ratio = 700/500 = 1.4 → exactly at red threshold → red
  const updatedAlts = [
    { durationSeconds: 700 },
    { durationSeconds: 500 },
  ];
  assert.strictEqual(routeBadgeColor(0, updatedAlts), BADGE_COLOR_RED);
});

test('after traffic update badge state is fully consistent across both tabs', () => {
  // Comprehensive check: only tab 1 should carry "fastest" + green;
  // tab 0 must have a "+N min" label and a non-green colour.
  const updatedAlts = [
    { durationSeconds: 660 }, // tab 0 — 10% slower than new fastest
    { durationSeconds: 600 }, // tab 1 — new fastest
  ];
  // tab 1 is fastest
  assert.strictEqual(routeBadgeText(1, updatedAlts), 'fastest', 'tab 1 label after traffic update');
  assert.strictEqual(routeBadgeColor(1, updatedAlts), BADGE_COLOR_GREEN, 'tab 1 colour after traffic update');
  // tab 0 is 10% slower → green band (< 1.15) but NOT fastest
  assert.strictEqual(routeBadgeText(0, updatedAlts), '+1 min', 'tab 0 label after traffic update');
  assert.strictEqual(routeBadgeColor(0, updatedAlts), BADGE_COLOR_GREEN, 'tab 0 colour: within 15% band');
  // Sanity: tab 0 badge text must NOT be "fastest"
  assert.notStrictEqual(routeBadgeText(0, updatedAlts), 'fastest', 'tab 0 must not claim fastest after update');
});

// ─── 13. Badge hidden while alternatives are still loading ────────────────────

test('showRouteBadge is false during a traffic refresh even when stale alternatives remain', () => {
  // A poll starts with the previous set still in state. The old green badge
  // must be hidden until the replacement traffic durations have arrived.
  const alts = [{ durationSeconds: 600 }, { durationSeconds: 900 }];
  assert.strictEqual(showRouteBadge(0, alts, true), false);
  assert.strictEqual(showRouteBadge(1, alts, true), false);
});

test('showRouteBadge remains false for tab 0 while loading with only one alternative present', () => {
  const alts = [{ durationSeconds: 600 }];
  assert.strictEqual(showRouteBadge(0, alts), false);
});

test('showRouteBadge is false for tab 1 when only one alternative is present', () => {
  // Tab 1 hasn't loaded yet; its slot in routeAlternatives is absent.
  // The badge must stay hidden for out-of-range indices too.
  const alts = [{ durationSeconds: 600 }]; // 1 entry — fetch still in-flight
  assert.strictEqual(showRouteBadge(1, alts), false);
});

test('all route-tab badges hide when a reroute reload shrinks three alternatives to one', () => {
  // Before the reroute, every visible tab legitimately has a badge.
  let routeAlternatives = [
    { durationSeconds: 600 },
    { durationSeconds: 720 },
    { durationSeconds: 870 },
  ];
  for (let tabIdx = 0; tabIdx < 3; tabIdx++) {
    assert.strictEqual(showRouteBadge(tabIdx, routeAlternatives), true);
  }

  // Exercise the production transition used by the successful reroute arm,
  // rather than inventing the one-route state only inside this test.
  routeAlternatives = beginRouteAlternativesReload({ durationSeconds: 640 });
  assert.strictEqual(routeAlternatives.length, 1);
  for (let tabIdx = 0; tabIdx < 3; tabIdx++) {
    assert.strictEqual(
      showRouteBadge(tabIdx, routeAlternatives),
      false,
      `showRouteBadge should hide tab ${tabIdx} while reroute alternatives reload`,
    );
  }
});

test('successful reroute installs the badge-hiding state before alternatives reload', () => {
  const rerouteStart = mapSource.indexOf('setIsRecalculating(true)');
  const transitionStart = mapSource.indexOf('beginRouteAlternativesReload(newRoute)', rerouteStart);
  const installRoute = mapSource.indexOf('setRoute(newRoute)', rerouteStart);
  const rerouteEnd = mapSource.indexOf('setRouteFoundFlash(true)', installRoute);
  const successArm = mapSource.slice(transitionStart, rerouteEnd);

  assert.ok(
    rerouteStart >= 0 &&
      transitionStart >= rerouteStart &&
      installRoute >= transitionStart &&
      rerouteEnd > installRoute,
  );
  assert.ok(
    successArm.includes('beginRouteAlternativesReload(newRoute)'),
    'reroute success must derive its one-route loading state from the tested production helper',
  );
  assert.ok(
    successArm.includes('setRouteAlternatives(reroutingAlternatives)'),
    'reroute success must replace the stale alternatives consumed by RouteBottomSheet',
  );
  assert.ok(
    successArm.includes('setSelectedRouteIdx(0)'),
    'reroute success must reset selection to its sole available route',
  );
  assert.ok(
    successArm.includes('setLoadingAlternatives(true)'),
    'reroute success must enter the alternatives-loading lifecycle',
  );
  assert.ok(
    successArm.includes('fetchRouteAlternatives('),
    'reroute success must repopulate alternatives after hiding stale badges',
  );
});
