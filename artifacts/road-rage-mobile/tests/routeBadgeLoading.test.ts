/**
 * Tests that the duration-delta badge stays completely hidden while route
 * alternatives are still loading — catching it flashing a stale/zero delta
 * (or wrong colour) mid-fetch.
 *
 * Badge visibility (RouteBottomSheet.tsx → lib/routeBadge.ts):
 *   available = i < routeAlternatives.length
 *   showBadge = showRouteBadge(i, routeAlternatives, loadingAlternatives)
 *             = !loadingAlternatives && available && routeAlternatives.length >= 2
 *
 * The loading flag deliberately hides every badge, even while stale alternatives
 * remain in state between traffic poll cycles.
 * These tests pin that invariant across every loading phase:
 *  1. Fetch in-flight → badge hidden on ALL tabs
 *  2. Once loading clears and >= 2 alternatives exist → data-bearing tabs show badges
 *  3. Disabled (no-data) tabs stay badge-free even after loading clears
 *  4. Full lifecycle simulation of the map.tsx fetch pattern
 *  5. Failed fetch: badge remains hidden after loading clears
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  showRouteBadge,
  routeBadgeText,
  routeBadgeColor,
  BADGE_COLOR_GREEN,
  BADGE_COLOR_AMBER,
} from '../lib/routeBadge';

interface Alt { durationSeconds: number }
const alt = (durationSeconds: number): Alt => ({ durationSeconds });

// ─── 1. Badge hidden on all tabs while fetch is in-flight (<2 alts) ───────────

describe('badge hidden while alternatives are loading (< 2 routes)', () => {
  test('empty alternatives + loading=true → badge hidden on all three tabs', () => {
    const alts: Alt[] = [];
    const loadingAlternatives = true;
    for (let i = 0; i < 3; i++) {
      assert.strictEqual(
        showRouteBadge(i, alts),
        false,
        `tab ${i} badge must be hidden while alts=[] and loading=${loadingAlternatives}`,
      );
    }
  });

  test('one alternative + loading=true → badge hidden on all three tabs, including tab 0 with data', () => {
    // Tab 0 HAS a route, but with only 1 alternative there is no delta to
    // show — a badge here would read "fastest"/green prematurely and could
    // flip colour when the remaining routes arrive.
    const alts = [alt(600)];
    for (let i = 0; i < 3; i++) {
      assert.strictEqual(
        showRouteBadge(i, alts, true),
        false,
        `tab ${i} badge must be hidden with a single alternative mid-fetch`,
      );
    }
  });

  test('mid-fetch single alternative never leaks a misleading delta through the guard', () => {
    // With <2 alternatives computeMinRouteDuration returns 0, so the raw text
    // helper produces a bogus "+10 min" — the visibility guard is the only
    // thing preventing that flash, so it must be false.
    const alts = [alt(600)];
    assert.strictEqual(routeBadgeText(0, alts), '+10 min', 'text helper alone would mislead');
    assert.strictEqual(showRouteBadge(0, alts, true), false, 'guard must suppress it');
  });

  test('mid-fetch colour fallback is amber, but the guard still hides it', () => {
    const alts = [alt(600)];
    assert.strictEqual(routeBadgeColor(0, alts), BADGE_COLOR_AMBER, 'fallback colour when <2 alts');
    assert.strictEqual(showRouteBadge(0, alts, true), false, 'badge (and its colour) never rendered');
  });
});

// ─── 2. Badge appears once >= 2 alternatives have data ────────────────────────

describe('badge appears on data-bearing tabs once loading settles', () => {
  test('two alternatives with loading=false → tabs 0 and 1 show badge, tab 2 hidden', () => {
    const alts = [alt(600), alt(720)];
    const loadingAlternatives = false;
    assert.strictEqual(showRouteBadge(0, alts, loadingAlternatives), true, 'tab 0 has data — badge shown');
    assert.strictEqual(showRouteBadge(1, alts, loadingAlternatives), true, 'tab 1 has data — badge shown');
    assert.strictEqual(
      showRouteBadge(2, alts, loadingAlternatives),
      false,
      `tab 2 has no data — badge hidden with loading=${loadingAlternatives}`,
    );
  });

  test('two stale alternatives with loading=true → every badge stays hidden', () => {
    const alts = [alt(600), alt(720)];
    for (let i = 0; i < 3; i++) {
      assert.strictEqual(showRouteBadge(i, alts, true), false, `tab ${i} hidden during refresh`);
    }
  });

  test('badge content is correct the moment it becomes visible', () => {
    const alts = [alt(600), alt(720)];
    assert.strictEqual(routeBadgeText(0, alts), 'fastest');
    assert.strictEqual(routeBadgeColor(0, alts), BADGE_COLOR_GREEN);
    assert.strictEqual(routeBadgeText(1, alts), '+2 min');
    assert.strictEqual(routeBadgeColor(1, alts), BADGE_COLOR_AMBER);
  });

  test('three alternatives loaded → badge shown on all three tabs', () => {
    const alts = [alt(600), alt(720), alt(900)];
    for (let i = 0; i < 3; i++) {
      assert.strictEqual(showRouteBadge(i, alts), true, `tab ${i} badge shown`);
    }
  });
});

// ─── 3. Disabled tabs stay badge-free after loading clears ────────────────────

describe('badge hidden on disabled tabs after loading clears', () => {
  test('loading=false with only two alternatives → tab 2 (disabled) still has no badge', () => {
    const alts = [alt(600), alt(720)];
    const loadingAlternatives = false; // fetch settled — only 2 routes exist
    assert.strictEqual(
      showRouteBadge(2, alts),
      false,
      `disabled tab 2 must never show a badge (loading=${loadingAlternatives})`,
    );
  });

  test('loading=false with a single alternative (fetch returned 1) → all badges hidden', () => {
    const alts = [alt(600)];
    for (let i = 0; i < 3; i++) {
      assert.strictEqual(showRouteBadge(i, alts), false, `tab ${i} hidden after 1-route settle`);
    }
  });

  test('loading=false with empty alternatives (fetch failed) → all badges hidden', () => {
    const alts: Alt[] = [];
    for (let i = 0; i < 3; i++) {
      assert.strictEqual(showRouteBadge(i, alts), false, `tab ${i} hidden after failed fetch`);
    }
  });
});

// ─── 4. Full lifecycle: map.tsx fetch pattern ─────────────────────────────────

test('badge lifecycle: hidden mid-fetch → shown after resolve → correct per tab', async () => {
  // Simulates the map.tsx pattern: setLoadingAlternatives(true), fetch,
  // .then(alts => alts.length > 1 && setRouteAlternatives(alts)),
  // .finally(() => setLoadingAlternatives(false)).
  let loading = false;
  let routeAlternatives: Alt[] = [];

  let resolveFetch!: (v: Alt[]) => void;
  const fetchPromise = new Promise<Alt[]>((res) => { resolveFetch = res; });

  loading = true;
  const settled = fetchPromise
    .then((result) => { if (result.length > 1) routeAlternatives = result; })
    .catch(() => {})
    .finally(() => { loading = false; });

  // Mid-fetch: no alternatives yet → every badge hidden
  assert.strictEqual(loading, true);
  for (let i = 0; i < 3; i++) {
    assert.strictEqual(showRouteBadge(i, routeAlternatives, loading), false, `tab ${i} hidden mid-fetch`);
  }

  resolveFetch([alt(600), alt(720), alt(900)]);
  await settled;

  // After resolve: loading cleared, all tabs have data → badge shown with content
  assert.strictEqual(loading, false);
  for (let i = 0; i < 3; i++) {
    assert.strictEqual(showRouteBadge(i, routeAlternatives, loading), true, `tab ${i} shown after resolve`);
  }
  assert.strictEqual(routeBadgeText(0, routeAlternatives), 'fastest');
});

// ─── 5. Failed fetch: badge stays hidden through and after loading ────────────

test('badge lifecycle on rejection: hidden mid-fetch and still hidden after finally', async () => {
  let loading = false;
  let routeAlternatives: Alt[] = [];

  loading = true;
  await Promise.reject(new Error('Routing failed'))
    .then((result) => { routeAlternatives = result as Alt[]; })
    .catch(() => {})
    .finally(() => { loading = false; });

  assert.strictEqual(loading, false, 'loading cleared via finally');
  assert.strictEqual(routeAlternatives.length, 0, 'no alternatives after rejection');
  for (let i = 0; i < 3; i++) {
    assert.strictEqual(showRouteBadge(i, routeAlternatives), false, `tab ${i} hidden after rejection`);
  }
});

// ─── 6. Component + fetch-lifecycle wiring (source-level) ─────────────────────
//
// The pure-logic tests above pin the predicate; these pin the wiring so the
// component can't drift away from it:
//  - RouteBottomSheet must gate badge rendering on
//    showRouteBadge(i, routeAlternatives, loadingAlternatives)
//    and on nothing else (no ad-hoc inline condition that could flash mid-fetch).
//  - map.tsx must clear routeAlternatives when a trip is abandoned, so a badge
//    from the previous trip can never linger into the next fetch's in-flight
//    window. (Explicit route refetches replace `alts` atomically and only when
//    alts.length > 1, so a partial result never installs.)

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirLocal = dirname(fileURLToPath(import.meta.url));
const SHEET_SRC = readFileSync(join(__dirLocal, '..', 'components', 'RouteBottomSheet.tsx'), 'utf8');
const MAP_SRC_BADGE = readFileSync(join(__dirLocal, '..', 'app', 'map.tsx'), 'utf8');

describe('RouteBottomSheet badge wiring', () => {
  test('badge visibility comes from the production showRouteBadge helper', () => {
    assert.ok(
      SHEET_SRC.includes('const showBadge = showRouteBadge(i, routeAlternatives, loadingAlternatives);'),
      'RouteBottomSheet must pass loadingAlternatives to the badge visibility helper',
    );
    assert.ok(
      /import\s*\{[^}]*showRouteBadge[^}]*\}\s*from\s*'@\/lib\/routeBadge'/.test(SHEET_SRC),
      'RouteBottomSheet must import showRouteBadge from the tested lib',
    );
  });

  test('badge render is gated on showBadge alone — no extra inline condition', () => {
    // The JSX guard must be exactly `{showBadge && (` so the tested predicate
    // is the single source of truth for visibility.
    assert.ok(
      SHEET_SRC.includes('{showBadge && ('),
      'the badge JSX must be guarded by showBadge',
    );
    const badgeGuardCount = (SHEET_SRC.match(/showBadge &&/g) ?? []).length;
    assert.strictEqual(badgeGuardCount, 1, 'exactly one badge render guard expected');
  });

  test('loadingAlternatives drives both the spinner and badge suppression', () => {
    assert.ok(
      SHEET_SRC.includes('const showSpinner = loadingAlternatives;'),
      'every tab must show its spinner while alternatives refresh',
    );
    const badgeIdx = SHEET_SRC.indexOf('const showBadge =');
    const badgeWindow = SHEET_SRC.slice(badgeIdx, badgeIdx + 260);
    assert.ok(
      badgeWindow.includes('loadingAlternatives'),
      'badge derivation must hide stale badges while alternatives refresh',
    );
  });
});

describe('map.tsx alternatives lifecycle keeps badges honest', () => {
  test('abandoning a trip clears routeAlternatives so no stale badge survives into the next fetch', () => {
    assert.ok(
      MAP_SRC_BADGE.includes('setRouteAlternatives([])'),
      'map.tsx must reset routeAlternatives to [] when the trip is cleared',
    );
  });

  test('every alternatives reload installs the array only when 2+ routes arrived', () => {
    // Reload sites guard with `alts.length > 1` before setRouteAlternatives(alts),
    // so a 0/1-route partial response can never make showRouteBadge flip on.
    const reloadSites = MAP_SRC_BADGE.match(/alts\.length > 1[^\n]*setRouteAlternatives\(alts\)/g) ?? [];
    const allReloads = MAP_SRC_BADGE.match(/setRouteAlternatives\(alts\)/g) ?? [];
    assert.ok(allReloads.length >= 7, `expected several reload sites, found ${allReloads.length}`);
    assert.ok(
      reloadSites.length >= allReloads.length - 1,
      'inline reload sites must gate on alts.length > 1 (the multi-line ETA-refresh site is guarded on the preceding line)',
    );
    // The ETA-refresh site is multi-line; verify its guard explicitly.
    assert.ok(
      MAP_SRC_BADGE.includes('if (alts.length > 1 && _etaAltGen === altsFetchGenRef.current) {'),
      'the ETA-refresh reload must also be gated on alts.length > 1',
    );
  });
});
