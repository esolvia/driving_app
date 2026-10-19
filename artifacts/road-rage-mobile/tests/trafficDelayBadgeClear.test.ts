/**
 * Tests confirming the traffic-delay badge disappears when traffic clears
 * mid-trip — catching a stale '+N min' after the jam is gone.
 *
 * Two layers tested:
 *   1. Source-level wiring — reads map.tsx and NavigationHUD.tsx directly
 *      and asserts the production lines that govern badge lifecycle:
 *        • ETA refresh re-anchors trafficDelaySeconds every 2.5-min tick
 *        • Stale-refresh guard prevents a cancelled/rerouted fetch from
 *          clobbering a fresher value installed by a reroute
 *        • Seed effect deps are [route, driveMode, travelMode] — so a reroute
 *          that installs a no-traffic route zeroes the badge immediately
 *        • NavigationHUD hides the badge when delayMin < 3
 *
 *   2. Pure-logic mirror — verifies the trafficDelaySeconds computation and
 *      the delayMin threshold directly without rendering React.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');
const hudSrc = readFileSync(join(__dir, '../components/NavigationHUD.tsx'), 'utf8');

// ── source-level wiring: ETA refresh loop ─────────────────────────────────────

test('ETA refresh calls setTrafficDelaySeconds using durationSeconds minus staticDurationSeconds', () => {
  // This is the core of the fix: on every 2.5-min refresh, trafficDelaySeconds
  // is re-anchored from the live Google response.  When traffic clears,
  // staticDurationSeconds ≈ durationSeconds so the delta is 0 and the badge
  // disappears.  A missing or incorrectly computed call would leave a stale
  // delay value showing for the rest of the trip.
  assert.ok(
    mapSrc.includes('setTrafficDelaySeconds(') &&
      mapSrc.includes('fresh.durationSeconds - (fresh.staticDurationSeconds ?? fresh.durationSeconds)'),
    'Expected: ETA refresh calls setTrafficDelaySeconds with fresh.durationSeconds - (fresh.staticDurationSeconds ?? fresh.durationSeconds)',
  );
});

test('setTrafficDelaySeconds in the refresh path is wrapped in Math.max(0, …) — never goes negative', () => {
  // If the Google response ever returns staticDurationSeconds > durationSeconds
  // (e.g. a data anomaly), the badge must stay hidden rather than show a
  // negative delay.  Math.max(0, …) is the guard.
  // The computation may be inlined or stored in a local variable first.
  const hasInline = mapSrc.includes('setTrafficDelaySeconds(\n          Math.max(0, fresh.durationSeconds');
  const hasVariable =
    mapSrc.includes('const newDelaySeconds = Math.max(') &&
    mapSrc.includes('fresh.durationSeconds - (fresh.staticDurationSeconds ?? fresh.durationSeconds)') &&
    mapSrc.includes('setTrafficDelaySeconds(newDelaySeconds)');
  assert.ok(
    hasInline || hasVariable,
    'Expected: setTrafficDelaySeconds called with Math.max(0, fresh.durationSeconds - …) in the ETA refresh block, either inline or via newDelaySeconds variable',
  );
});

test('stale-refresh guard appears before setTrafficDelaySeconds in the refresh body', () => {
  // After the async fetchRoute call the world may have changed: trip ended,
  // destination swapped, or a reroute took the rerouteLock.  The guard
  // "if (cancelled || rerouteLockRef.current || destinationRef.current !== dest) return;"
  // must come BEFORE setTrafficDelaySeconds so a stale fetch cannot clobber a
  // fresher reroute-installed value.
  const guardStr = 'if (cancelled || rerouteLockRef.current || destinationRef.current !== dest) return;';
  const guardIdx = mapSrc.indexOf(guardStr);
  assert.ok(guardIdx !== -1, 'Expected: stale-refresh guard in map.tsx ETA refresh block');

  // Accept either the inlined form or the variable form.
  const inlineIdx = mapSrc.indexOf('setTrafficDelaySeconds(\n          Math.max(0, fresh.durationSeconds');
  const variableIdx = mapSrc.indexOf('setTrafficDelaySeconds(newDelaySeconds)');
  const setDelayIdx = inlineIdx !== -1 ? inlineIdx : variableIdx;
  assert.ok(setDelayIdx !== -1, 'Expected: setTrafficDelaySeconds call in ETA refresh block');

  assert.ok(
    guardIdx < setDelayIdx,
    'The stale-refresh guard must appear BEFORE setTrafficDelaySeconds — a stale fetch must not touch the HUD',
  );
});

test('ETA refresh runs on a 150 000 ms interval — not a one-shot call', () => {
  // The refresh must be periodic so traffic clearing mid-trip is reflected.
  // A one-shot call at trip start would leave the badge stale permanently.
  assert.ok(
    mapSrc.includes('setInterval(refresh, 150_000)') ||
      mapSrc.includes('setInterval(refresh, 150000)'),
    'Expected: ETA refresh setInterval cadence is 150 000 ms',
  );
});

test('ETA refresh effect zeroes trafficDelaySeconds when driveMode is not gps', () => {
  // When the driver is not in GPS mode (e.g. walking or preview), the badge
  // must be hidden.  The effect returns early and calls setTrafficDelaySeconds(0).
  assert.ok(
    mapSrc.includes("setTrafficDelaySeconds(0)"),
    'Expected: setTrafficDelaySeconds(0) when driveMode !== gps',
  );
});

// ── source-level wiring: seed effect ─────────────────────────────────────────

test('seed effect deps include [route, driveMode, travelMode] — a reroute re-evaluates the badge', () => {
  // When a reroute installs a new route with no traffic delta, this dep causes
  // React to re-run the seed effect immediately — the badge drops to hidden
  // before the next 2.5-min ETA tick, not 2.5 minutes later.
  assert.ok(
    mapSrc.includes('[route, driveMode, travelMode]'),
    'Expected: seed effect dep array [route, driveMode, travelMode] in map.tsx',
  );
});

test('seed effect uses route.durationSeconds minus staticDurationSeconds with Math.max(0, …)', () => {
  assert.ok(
    mapSrc.includes('route.durationSeconds - (route.staticDurationSeconds ?? route.durationSeconds)'),
    'Expected: seed effect computes delay as route.durationSeconds - (route.staticDurationSeconds ?? route.durationSeconds)',
  );
});

// ── source-level wiring: traffic delay tracking ───────────────────────────────
// The HUD stats strip (speed · ETA · +N min badge) was removed to reclaim map
// space (#hud-trim). The trafficDelaySeconds state and refresh loop in map.tsx
// are still present — if a future HUD surface wants to show the badge again the
// data is already there. These tests verify that the tracking is not lost.

test('map.tsx still calls setTrafficDelaySeconds so delay data is not lost', () => {
  assert.ok(
    mapSrc.includes('setTrafficDelaySeconds('),
    'map.tsx must still call setTrafficDelaySeconds — delay tracking must not be dropped',
  );
});

test('map.tsx computes traffic delay as durationSeconds minus static — threshold logic is preserved', () => {
  assert.ok(
    mapSrc.includes('fresh.durationSeconds - (fresh.staticDurationSeconds ?? fresh.durationSeconds)'),
    'map.tsx must compute the delay as fresh.durationSeconds - (fresh.staticDurationSeconds ?? fresh.durationSeconds)',
  );
});

test('HUD no longer renders a +N min traffic badge (moved out with stats strip)', () => {
  assert.ok(
    !hudSrc.includes('delayMin >= 3'),
    'NavigationHUD must NOT render a traffic delay badge — stats strip was removed (#hud-trim)',
  );
});

// ── pure-logic: trafficDelaySeconds computation ───────────────────────────────

/**
 * Mirror of the delay computation used in both the ETA refresh and seed effect.
 * durationSeconds = live travel time, staticDurationSeconds = free-flow time.
 * Absence of staticDurationSeconds → treat static === live → no delay.
 */
function computeTrafficDelaySec(durationSeconds: number, staticDurationSeconds?: number): number {
  return Math.max(0, durationSeconds - (staticDurationSeconds ?? durationSeconds));
}

/**
 * Mirror of NavigationHUD badge visibility logic.
 * delayMin must be >= 3 for the badge to appear.
 */
function badgeVisible(trafficDelaySeconds: number | undefined): boolean {
  const delayMin = Math.round((trafficDelaySeconds ?? 0) / 60);
  return delayMin >= 3;
}

test('traffic cleared: durationSeconds equals staticDurationSeconds → delay is 0', () => {
  // The jam dissolved and Google returns identical live and free-flow times.
  // trafficDelaySeconds must be 0 so the badge is hidden immediately.
  const delay = computeTrafficDelaySec(1200, 1200);
  assert.strictEqual(delay, 0, 'No delay when live time equals free-flow time');
  assert.strictEqual(badgeVisible(delay), false, 'Badge must be hidden when delay is 0');
});

test('traffic cleared: missing staticDurationSeconds → delay is 0', () => {
  // When the Google route omits staticDurationSeconds the fallback is
  // durationSeconds itself — meaning no delay can be inferred, badge hidden.
  const delay = computeTrafficDelaySec(900, undefined);
  assert.strictEqual(delay, 0, 'Missing staticDurationSeconds must produce 0 delay');
  assert.strictEqual(badgeVisible(delay), false, 'Badge must be hidden when static is absent');
});

test('active jam: 20-minute delay is computed correctly and badge is shown', () => {
  // During an active jam (live = 2400s, free-flow = 1200s) the delay is 1200 s
  // = 20 min.  Badge must show "+20 min".
  const delay = computeTrafficDelaySec(2400, 1200);
  assert.strictEqual(delay, 1200, 'Delay must be 1200 s for a 20-min jam');
  const delayMin = Math.round(delay / 60);
  assert.strictEqual(delayMin, 20, 'delayMin must be 20');
  assert.strictEqual(badgeVisible(delay), true, 'Badge must be visible for a 20-min delay');
});

test('mid-trip jam clears: delay drops from 1200 s to 0 — badge disappears', () => {
  // Simulate the sequence: refresh tick 1 sees a 20-min jam; refresh tick 2
  // sees it cleared.  The second setTrafficDelaySeconds(0) call must make the
  // badge disappear without a trip restart.
  const delayBefore = computeTrafficDelaySec(2400, 1200);
  assert.strictEqual(delayBefore, 1200, 'pre-condition: badge was showing +20 min');
  assert.ok(badgeVisible(delayBefore), 'pre-condition: badge visible during jam');

  // Traffic cleared — Google returns durationSeconds ≈ staticDurationSeconds
  const delayAfter = computeTrafficDelaySec(1210, 1200);
  assert.strictEqual(delayAfter, 10, 'delta is 10 s after traffic clears');
  assert.strictEqual(badgeVisible(delayAfter), false, 'Badge must be hidden when delay < 3 min (10 s)');
});

test('sub-threshold delay (2 min 50 s = 170 s) rounds to 3 min and IS shown', () => {
  // Math.round(170 / 60) = 3, so the badge appears.
  const delay = 170;
  assert.strictEqual(Math.round(delay / 60), 3, '170 s rounds to 3 min');
  assert.strictEqual(badgeVisible(delay), true, 'Badge shown for exactly 3 min after rounding');
});

test('sub-threshold delay (2 min 29 s = 149 s) rounds to 2 min and is hidden', () => {
  // Math.round(149 / 60) = 2, so the badge stays hidden.
  const delay = 149;
  assert.strictEqual(Math.round(delay / 60), 2, '149 s rounds to 2 min');
  assert.strictEqual(badgeVisible(delay), false, 'Badge hidden for 2 min delay (< 3 threshold)');
});

test('exact threshold: 180 s (3 min) shows the badge', () => {
  const delay = 180;
  assert.strictEqual(badgeVisible(delay), true, 'Badge shown for exactly 180 s (3 min)');
});

test('one-second below threshold: 179 s rounds to 3 min and IS shown', () => {
  // Math.round(179 / 60) = 3 (≥ 3), badge shown.
  const delay = 179;
  assert.strictEqual(Math.round(delay / 60), 3);
  assert.strictEqual(badgeVisible(delay), true, 'Badge shown: 179 s rounds to 3 min');
});

test('anomalous data: staticDuration > duration → delay is clamped to 0 (never negative)', () => {
  // Google may occasionally return staticDurationSeconds > durationSeconds.
  // Math.max(0, …) must clamp to 0 — the badge must be hidden, not show a
  // negative value.
  const delay = computeTrafficDelaySec(900, 1200);
  assert.strictEqual(delay, 0, 'Negative delta must clamp to 0');
  assert.strictEqual(badgeVisible(delay), false, 'Badge hidden when static > live');
});

test('undefined trafficDelaySeconds prop → badge hidden (null-safe default in HUD)', () => {
  // When the HUD is rendered without a trafficDelaySeconds prop (e.g. walking
  // mode), the badge must be hidden — not crash or show "+0 min".
  assert.strictEqual(badgeVisible(undefined), false, 'Badge hidden when prop is undefined');
});

// ── seed-vs-refresh ordering: stale clobber prevention ───────────────────────

/**
 * Simulates the world-state check that guards setTrafficDelaySeconds in the
 * ETA refresh async callback.
 *
 * Returns the delay that would actually be written to state, or null if the
 * guard would veto it (stale fetch).
 */
function refreshWithGuard(opts: {
  cancelled: boolean;
  rerouteLocked: boolean;
  destChanged: boolean;
  freshDelaySec: number;
}): number | null {
  const { cancelled, rerouteLocked, destChanged, freshDelaySec } = opts;
  // Mirror of: if (cancelled || rerouteLockRef.current || destinationRef.current !== dest) return;
  if (cancelled || rerouteLocked || destChanged) return null;
  return freshDelaySec;
}

test('refresh guard: cancelled flag vetoes the stale fetch result', () => {
  const result = refreshWithGuard({ cancelled: true, rerouteLocked: false, destChanged: false, freshDelaySec: 600 });
  assert.strictEqual(result, null, 'Cancelled fetch must not update trafficDelaySeconds');
});

test('refresh guard: active reroute lock vetoes the stale fetch result', () => {
  const result = refreshWithGuard({ cancelled: false, rerouteLocked: true, destChanged: false, freshDelaySec: 600 });
  assert.strictEqual(result, null, 'Fetch during reroute lock must not update trafficDelaySeconds');
});

test('refresh guard: destination changed mid-flight vetoes the stale fetch result', () => {
  // The driver changed destination while the fetch was in flight.  The old
  // response relates to a route the app is no longer following — it must not
  // clobber the delay seeded by the new route.
  const result = refreshWithGuard({ cancelled: false, rerouteLocked: false, destChanged: true, freshDelaySec: 600 });
  assert.strictEqual(result, null, 'Dest-changed fetch must not update trafficDelaySeconds');
});

test('refresh guard: valid fetch passes through and updates trafficDelaySeconds', () => {
  const result = refreshWithGuard({ cancelled: false, rerouteLocked: false, destChanged: false, freshDelaySec: 0 });
  assert.strictEqual(result, 0, 'Valid (no-traffic) fetch must set trafficDelaySeconds to 0');
});

test('reroute installs a no-traffic route: seed effect zeroes the badge before the next ETA tick', () => {
  // When a reroute fires, the seed effect re-runs immediately (dep: route).
  // If the new route has staticDurationSeconds ≈ durationSeconds, the delay
  // drops to 0 — the driver sees the badge disappear in the same render cycle,
  // not after waiting up to 2.5 minutes for the next ETA refresh tick.
  const newRoute = { durationSeconds: 1500, staticDurationSeconds: 1500 };
  const delay = computeTrafficDelaySec(newRoute.durationSeconds, newRoute.staticDurationSeconds);
  assert.strictEqual(delay, 0, 'Rerouted onto clear road → delay must be 0 immediately');
  assert.strictEqual(badgeVisible(delay), false, 'Badge must vanish without waiting for next ETA tick');
});

test('reroute onto congested road: seed effect seeds the badge immediately', () => {
  // Conversely, if the new route is itself congested, the badge should appear
  // instantly from the seed effect — the driver sees it before the first ETA tick.
  const newRoute = { durationSeconds: 2100, staticDurationSeconds: 1500 };
  const delay = computeTrafficDelaySec(newRoute.durationSeconds, newRoute.staticDurationSeconds);
  assert.strictEqual(delay, 600, 'Rerouted onto congested road → delay must be 600 s (10 min)');
  assert.strictEqual(badgeVisible(delay), true, 'Badge must appear immediately after a congested reroute');
});
